import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TakeBackend, TakeLocks } from '../../src/application/ports.ts'
import { Session, UnsavedFileError } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import { recoverTakes, TakeSaver } from '../../src/application/take-recovery.ts'
import type { Audio, Channels, SampleFormat } from '../../src/domain/audio.ts'
import { memoryBackend, memoryTakeBackend } from '../../src/infrastructure/store.ts'
import { memoryTakeLocks } from '../../src/infrastructure/take-locks.ts'

const fmt: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format: fmt, data: [new Float32Array(samples)] })
const block = (...samples: number[]): Channels => [new Float32Array(samples)]

/** A session with file `A` open and an edit waiting, whose saves fail while `state.full` is set. */
async function unsavedSession() {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const state = { full: false }
  const save = store.save.bind(store)
  store.save = async (rec) => {
    if (state.full) throw new DOMException('full', 'QuotaExceededError')
    return save(rec)
  }
  const session = new Session({
    store,
    files: { decode: async () => mono(), download: () => {} },
    runChain: async (data) => [...data],
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  const { id } = await session.create('A', mono(1, 2, 3))
  const edit = () => {
    session.editor.select(0, 1)
    session.editor.delete()
  }
  return { session, store, state, id, edit }
}

function takeSaver(takes: TakeBackend, locks: TakeLocks) {
  let n = 0
  return new TakeSaver({
    takes,
    locks,
    newId: () => `take-${++n}`,
    now: () => 1000,
    onError: () => {},
  })
}

test('a finished take resolves as stored while the open file cannot be saved', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true

  const result = await s.session.finishRecording([block(1, 2)], 'new')
  const take = s.session.files.find((f) => f.name === 'Take 1')
  assert.ok(take)
  assert.deepEqual(result, {
    kind: 'stored',
    name: 'Take 1',
    id: take.id,
    audio: mono(1, 2),
    reason: '“A” isn’t saved.',
  })
  assert.deepEqual(s.session.files.map((f) => f.name).toSorted(), ['A', 'Take 1'])
  assert.equal(s.session.openId, s.id)
  assert.equal(s.session.openFile?.name, 'A')
  assert.deepEqual(Array.from(s.session.editor.data[0]), [2, 3])
})

test('two takes finished while the open file cannot be saved get different names', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true

  const first = await s.session.finishRecording([block(1)], 'new')
  const second = await s.session.finishRecording([block(2)], 'new')
  assert.partialDeepStrictEqual(first, { kind: 'stored', name: 'Take 1', reason: '“A” isn’t saved.' })
  assert.partialDeepStrictEqual(second, { kind: 'stored', name: 'Take 2', reason: '“A” isn’t saved.' })
  assert.deepEqual(s.session.files.map((f) => f.name).toSorted(), ['A', 'Take 1', 'Take 2'])
})

test('a stored take removes its recovery copy and is held once in the store', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const saver = takeSaver(takes, locks)
  saver.begin(fmt)
  const chunk = block(1, 2)
  saver.push(chunk)

  const result = await saver.settle(() => s.session.storeTake(() => s.session.finishRecording([chunk], 'new')))
  const take = s.session.files.find((f) => f.name === 'Take 1')
  assert.ok(take)
  assert.deepEqual(result, {
    kind: 'stored',
    name: 'Take 1',
    id: take.id,
    audio: mono(1, 2),
    reason: '“A” isn’t saved.',
  })
  assert.deepEqual(await takes.list(), [])
  assert.deepEqual(await takes.chunks('take-1'), [])
  assert.deepEqual(await recoverTakes({ takes, locks, save: (audio) => s.session.addTake(audio) }), {
    names: [],
    failed: 0,
  })
  assert.deepEqual((await s.store.list()).map((f) => f.name).toSorted(), ['A', 'Take 1'])
  assert.deepEqual((await s.store.get(take.id))?.audio, mono(1, 2))
})

test('a take whose own write fails stays in recovery', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true
  const error = new Error('The take could not be stored.')
  s.store.create = async () => {
    throw error
  }
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const saver = takeSaver(takes, locks)
  saver.begin(fmt)
  const chunk = block(1)
  saver.push(chunk)

  await assert.rejects(
    saver.settle(() => s.session.storeTake(() => s.session.finishRecording([chunk], 'new'))),
    (e) => e === error,
  )
  assert.equal((await takes.list()).length, 1)
  assert.deepEqual(await takes.chunks('take-1'), [chunk])
})

test('a take deleted from the store before storeTake finishes stays in recovery', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const saver = takeSaver(takes, locks)
  saver.begin(fmt)
  const chunk = block(1, 2)
  saver.push(chunk)
  let deleted = false

  const settled = saver.settle(() =>
    s.session.storeTake(async () => {
      const result = await s.session.finishRecording([chunk], 'new')
      const take = (await s.store.list()).find((f) => f.name === 'Take 1')
      assert.ok(take)
      await s.store.remove(take.id)
      deleted = true
      return result
    }),
  )
  await assert.rejects(settled, (e: unknown) => {
    if (e instanceof UnsavedFileError) throw e
    assert.equal(deleted, true)
    return true
  })
  assert.equal((await takes.list()).length, 1)
  assert.deepEqual(await takes.chunks('take-1'), [chunk])
})
