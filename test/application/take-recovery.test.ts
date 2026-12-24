import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enabledActions } from '../../src/application/actions.ts'
import type { TakeBackend, TakeLocks } from '../../src/application/ports.ts'
import { Session } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import {
  notOpenedMessage,
  recoverTakes,
  recoveryMessage,
  recoveryStatus,
  takeErrorMessage,
  TakeSaver,
} from '../../src/application/take-recovery.ts'
import type { Audio, Channels, SampleFormat } from '../../src/domain/audio.ts'
import { memoryBackend, memoryTakeBackend } from '../../src/infrastructure/store.ts'
import { memoryTakeLocks } from '../../src/infrastructure/take-locks.ts'

// 4 Hz makes a chunk 8 frames, so tests can write samples out.
const fmt: SampleFormat = { sampleRate: 4, bits: 32, channels: 1 }
const block = (...n: number[]): Channels => [new Float32Array(n)]
const chunk = (from: number) => block(...Array.from({ length: 8 }, (_, i) => from + i))

function saver(takes: TakeBackend, locks: TakeLocks = memoryTakeLocks()) {
  let n = 0
  const errors: unknown[] = []
  const s = new TakeSaver({
    takes,
    locks,
    newId: () => `take-${++n}`,
    now: () => n,
    onError: (e) => errors.push(e),
  })
  return { s, errors }
}

const broken = () => Promise.reject(new Error('broken'))
const unused = () => Promise.reject(new Error('unused'))

test('a take holds its lock before its row is written', async () => {
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const free: boolean[] = []
  const { s } = saver(
    {
      ...takes,
      start: async (take) => {
        free.push((await locks.hold(take.id)) !== null)
        await takes.start(take)
      },
    },
    locks,
  )
  s.begin(fmt)
  await s.finish(false)
  assert.deepEqual(free, [false])
})

test('a take begun before the last one finishes does not mix with it', async () => {
  const takes = memoryTakeBackend()
  const { s, errors } = saver(takes)
  s.begin(fmt)
  s.push(chunk(0))
  const first = s.finish(true)
  s.begin(fmt)
  s.push(chunk(100))
  await first
  await s.finish(false)
  assert.deepEqual(
    (await takes.list()).map((t) => t.id),
    ['take-2'],
  )
  assert.deepEqual(await takes.chunks('take-1'), [])
  assert.deepEqual(await takes.chunks('take-2'), [chunk(100)])
  assert.deepEqual(errors, [])
})

test('a take that is not saved elsewhere keeps the partial tail and frees its lock', async () => {
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const { s } = saver(takes, locks)
  s.begin(fmt)
  s.push(chunk(0))
  s.push(block(8, 9))
  s.push(block(10))
  await s.finish(false)
  assert.deepEqual(await takes.chunks('take-1'), [chunk(0), block(8, 9, 10)])
  assert.ok(await locks.hold('take-1'))
})

test('push and finish with no take do nothing', async () => {
  const takes = memoryTakeBackend()
  const { s, errors } = saver(takes)
  s.push(chunk(0))
  await s.finish(true)
  await s.finish(false)
  assert.deepEqual(await takes.list(), [])
  assert.deepEqual(errors, [])
})

test('nothing is written after a failed append, so a take has no gap', async () => {
  const takes = memoryTakeBackend()
  const { s, errors } = saver({
    ...takes,
    append: (id, index, c) => (index === 1 ? broken() : takes.append(id, index, c)),
  })
  s.begin(fmt)
  for (const from of [0, 8, 16]) s.push(chunk(from))
  s.push(block(24))
  await s.finish(false)
  assert.deepEqual(await takes.chunks('take-1'), [chunk(0)])
  assert.equal(errors.length, 1)
})

test('a take whose lock is not free writes nothing and reports once', async () => {
  const takes = memoryTakeBackend()
  const { s, errors } = saver(takes, { hold: async () => null })
  s.begin(fmt)
  s.push(chunk(0))
  await s.finish(false)
  assert.deepEqual(await takes.list(), [])
  assert.deepEqual(await takes.chunks('take-1'), [])
  assert.equal(errors.length, 1)
})

test('a failed remove is reported, does not reject, and frees the lock', async () => {
  const locks = memoryTakeLocks()
  const { s, errors } = saver({ ...memoryTakeBackend(), remove: broken }, locks)
  s.begin(fmt)
  await s.finish(true)
  assert.equal(errors.length, 1)
  assert.ok(await locks.hold('take-1'))
})

test('a take removed by another tab after it was listed is left alone', async () => {
  const takes = memoryTakeBackend()
  await takes.start({ id: 'a', format: fmt, startedAt: 1 })
  await takes.append('a', 0, chunk(0))
  const locks: TakeLocks = {
    hold: async (id) => {
      await takes.remove(id)
      return () => {}
    },
  }
  assert.deepEqual(await recoverTakes({ takes, locks, save: unused }), { names: [], failed: 0 })
})

test('a recovered file counts even when its take cannot be removed, and the lock is freed', async () => {
  const takes = memoryTakeBackend()
  await takes.start({ id: 'a', format: fmt, startedAt: 1 })
  await takes.append('a', 0, chunk(0))
  const locks = memoryTakeLocks()
  const result = await recoverTakes({ takes: { ...takes, remove: broken }, locks, save: async () => 'Take 1' })
  assert.deepEqual(result, { names: ['Take 1'], failed: 0 })
  assert.ok(await locks.hold('a'))
})

test('a take whose chunks cannot be read counts as failed and frees its lock', async () => {
  const takes = memoryTakeBackend()
  await takes.start({ id: 'a', format: fmt, startedAt: 1 })
  const locks = memoryTakeLocks()
  const result = await recoverTakes({ takes: { ...takes, chunks: broken }, locks, save: unused })
  assert.deepEqual(result, { names: [], failed: 1 })
  assert.ok(await locks.hold('a'))
})

test('a recovered file has as many channels as its chunks', async () => {
  const takes = memoryTakeBackend()
  await takes.start({ id: 'a', format: { ...fmt, channels: 2 }, startedAt: 1 })
  await takes.append('a', 0, chunk(0))
  const saved: Audio[] = []
  await recoverTakes({
    takes,
    locks: memoryTakeLocks(),
    save: async (audio) => {
      saved.push(audio)
      return 'Take 1'
    },
  })
  assert.deepEqual(saved, [{ format: fmt, data: chunk(0) }])
})

test('settle keeps the take current while it is stored, then removes it and passes the result on', async () => {
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const { s } = saver(takes, locks)
  s.begin(fmt)
  s.push(chunk(0))
  const result = await s.settle(async () => {
    s.push(chunk(8))
    return 'stored'
  })
  assert.equal(result, 'stored')
  assert.deepEqual(await takes.list(), [])
  assert.deepEqual(await takes.chunks('take-1'), [])
  assert.ok(await locks.hold('take-1'))
})

test('settle keeps the whole take when storing it fails, and passes the error on', async () => {
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const { s } = saver(takes, locks)
  s.begin(fmt)
  s.push(chunk(0))
  s.push(block(8, 9))
  await assert.rejects(s.settle(broken), /broken/)
  assert.deepEqual(await takes.chunks('take-1'), [chunk(0), block(8, 9)])
  assert.ok(await locks.hold('take-1'))
})

test('the recovery message names the recovered files and counts the failures', () => {
  assert.equal(recoveryMessage({ names: [], failed: 0 }), '')
  assert.equal(recoveryMessage({ names: ['Take 3'], failed: 0 }), 'Recovered “Take 3” from an interrupted recording.')
  assert.equal(
    recoveryMessage({ names: ['Take 3', 'Take 4'], failed: 0 }),
    'Recovered 2 interrupted recordings: “Take 3”, “Take 4”.',
  )
  assert.equal(
    recoveryMessage({ names: [], failed: 1 }),
    'Could not recover 1 interrupted recording. It is kept for the next load.',
  )
  assert.equal(
    recoveryMessage({ names: ['Take 3'], failed: 2 }),
    'Recovered “Take 3” from an interrupted recording. Could not recover 2 interrupted recordings. They are kept for the next load.',
  )
})

/** A session on memory storage, its backend, and an open file. */
async function openSession() {
  const backend = memoryBackend()
  let n = 0
  const session = new Session({
    store: new Store(
      backend,
      () => `file-${++n}`,
      () => n,
    ),
    files: { decode: () => unused(), download: () => {} },
    runChain: async (data) => data.map((c) => c.slice()),
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  await session.create('A', { format: fmt, data: block(1, 2) })
  return { session, backend }
}

/** Records one chunk into the open file and stores it, as main.ts does at Stop. */
function insertTake(s: TakeSaver, session: Session) {
  session.startTake('insert')
  s.begin(fmt)
  s.push(chunk(0))
  return s.settle(() => session.storeTake(() => session.finishRecording([chunk(0)], 'insert')))
}

test('an insert take stored in the open file leaves no chunks', async () => {
  const takes = memoryTakeBackend()
  const { s } = saver(takes)
  const { session, backend } = await openSession()
  const result = await insertTake(s, session)
  assert.equal(result.kind, 'inserted')
  assert.equal(((await backend.samples.get('file-1')) as Float32Array[])[0].length, 10)
  assert.deepEqual(await takes.chunks('take-1'), [])
  assert.deepEqual(await takes.list(), [])
})

test('an insert take whose save fails keeps its chunks', async () => {
  const takes = memoryTakeBackend()
  const { s } = saver(takes)
  const { session, backend } = await openSession()
  backend.change = broken
  await assert.rejects(insertTake(s, session), /broken/)
  assert.deepEqual(await takes.chunks('take-1'), [chunk(0)])
})

test('an insert take into a file deleted elsewhere keeps its chunks and says why', async () => {
  const takes = memoryTakeBackend()
  const { s } = saver(takes)
  const { session, backend } = await openSession()
  // Another tab deletes the open file: only the storage changes.
  await backend.meta.delete('file-1')
  await assert.rejects(insertTake(s, session), /was deleted/)
  assert.deepEqual(await takes.chunks('take-1'), [chunk(0)])
})

test('the take of a deleted file can be copied into a new one, as the message says', async () => {
  const { s } = saver(memoryTakeBackend())
  const { session, backend } = await openSession()
  await backend.meta.delete('file-1')
  await assert.rejects(insertTake(s, session), (e: Error) => {
    assert.match(e.message, /Edit > Select Entire Wave, Edit > Copy, File > New .*Edit > Paste/)
    assert.match(e.message, /before you reload/)
    return true
  })
  const take = Array.from(session.editor.data[0])
  assert.equal(take.length, 10)
  const can = (name: 'select-all' | 'copy' | 'new' | 'paste') => enabledActions(session.actionState())[name]

  assert.ok(can('select-all'))
  session.editor.selectAll()
  assert.ok(can('copy'))
  session.editor.copy()
  assert.ok(can('new'))
  const file = await session.newFile(session.editor.format)
  assert.ok(can('paste'))
  session.editor.paste()
  await session.flush()

  assert.deepEqual(Array.from(((await backend.samples.get(file.id)) as Float32Array[])[0]), take)
  assert.equal(await backend.meta.get('file-1'), undefined)
})

test('a failed remove after a save is told apart from a failed write', async () => {
  const stages: string[] = []
  const s = new TakeSaver({
    takes: { ...memoryTakeBackend(), remove: broken },
    locks: memoryTakeLocks(),
    newId: () => 'a',
    now: () => 0,
    onError: (_e, stage) => stages.push(stage),
  })
  s.begin(fmt)
  await s.finish(true)
  assert.deepEqual(stages, ['remove'])
  assert.equal(takeErrorMessage(new Error('broken'), 'write'), "This take isn't being saved while it records: broken")
  assert.equal(
    takeErrorMessage(new Error('broken'), 'remove'),
    'The take is saved, but its recovery copy could not be removed, so it may come back as a duplicate on the next load: broken',
  )
})

test('a stored take that did not open gives the reason with one period', () => {
  assert.equal(notOpenedMessage('“A” isn’t saved.'), 'It didn’t open, because “A” isn’t saved.')
  assert.equal(notOpenedMessage('“A” isn’t saved'), 'It didn’t open, because “A” isn’t saved.')
})

test('the recovery status gives the reason for the first failure', async () => {
  const takes = memoryTakeBackend()
  for (const [i, id] of ['a', 'b'].entries()) {
    await takes.start({ id, format: fmt, startedAt: i })
    await takes.append(id, 0, chunk(0))
  }
  let calls = 0
  const save = () => Promise.reject(new Error(++calls === 1 ? 'The disk is full.' : 'other'))
  assert.equal(
    await recoveryStatus({ takes, locks: memoryTakeLocks(), save }),
    'Could not recover 2 interrupted recordings: The disk is full. They are kept for the next load.',
  )
  await takes.remove('b')
  assert.equal(
    await recoveryStatus({ takes, locks: memoryTakeLocks(), save }),
    'Could not recover 1 interrupted recording: other. It is kept for the next load.',
  )
})
