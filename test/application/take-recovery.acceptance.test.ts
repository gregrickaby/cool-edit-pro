import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import type { TakeBackend, TakeLocks } from '../../src/application/ports.ts'
import { Session } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import { recoverTakes, TakeSaver } from '../../src/application/take-recovery.ts'
import type { Audio, Channels, SampleFormat } from '../../src/domain/audio.ts'
import { concat } from '../../src/domain/edits.ts'
import { memoryBackend, memoryTakeBackend } from '../../src/infrastructure/store.ts'
import { memoryTakeLocks } from '../../src/infrastructure/take-locks.ts'

const mono48: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono44: SampleFormat = { sampleRate: 44100, bits: 32, channels: 1 }
const stereo44: SampleFormat = { sampleRate: 44100, bits: 32, channels: 2 }

function setup(defaultFormat: SampleFormat = mono48) {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `file-${++n}`,
    () => n,
  )
  const session = new Session({
    store,
    files: {
      decode: async () => {
        throw new Error('unused')
      },
      download: () => {},
    },
    runChain: async (data) => data.map((c) => c.slice()),
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat,
  })
  const save = (audio: Audio) => session.addTake(audio)
  return { session, store, save }
}

function saver(takes: TakeBackend, locks: TakeLocks, errors: unknown[] = []) {
  let n = 0
  return new TakeSaver({
    takes,
    locks,
    newId: () => `take-${++n}`,
    now: () => 1000,
    onError: (e) => errors.push(e),
  })
}

/** A ramp from frame `start`, so a lost, repeated or swapped sample shows. Each value is exact in 32-bit float. */
function block(format: SampleFormat, start: number, frames: number): Channels {
  return Array.from({ length: format.channels }, (_, c) =>
    Float32Array.from({ length: frames }, (_v, i) => ((c ? -1 : 1) * (start + i)) / 2 ** 20),
  )
}

/** `seconds` of the ramp in blocks of 2048 frames; the last one may be shorter. */
function blocks(format: SampleFormat, seconds: number): Channels[] {
  const total = seconds * format.sampleRate
  const out: Channels[] = []
  for (let at = 0; at < total; at += 2048) out.push(block(format, at, Math.min(2048, total - at)))
  return out
}

const frames = (chunks: readonly Channels[]) => chunks.reduce((n, c) => n + c[0].length, 0)

/** Waits for a saver's background writes: at most 1000 event loop turns. */
async function until(done: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 1000; i++) {
    if (await done()) return
    await tick()
  }
  assert.fail('the background writes did not arrive')
}

/** Lets writes already queued finish, so later reads don't race them. */
async function settle() {
  for (let i = 0; i < 100; i++) await tick()
}

/** The only saved file holds exactly `expected`, both edited and raw. */
async function assertOnlyFile(store: Store, format: SampleFormat, expected: readonly Float32Array[]) {
  const files = await store.list()
  assert.equal(files.length, 1)
  const rec = await store.get(files[0].id)
  assert.ok(rec)
  assert.equal(rec.format.sampleRate, format.sampleRate)
  assert.equal(rec.rawFormat.sampleRate, format.sampleRate)
  assert.deepEqual(rec.audio.data, expected)
  assert.deepEqual(rec.raw.data, expected)
  return rec
}

/** Saves an unfinished take straight through the backend, as a crashed tab leaves it. */
async function leave(takes: TakeBackend, id: string, format: SampleFormat, chunks: Channels[], startedAt = 1000) {
  await takes.start({ id, format, startedAt })
  for (const [i, chunk] of chunks.entries()) await takes.append(id, i, chunk)
}

for (const [label, format] of [
  ['mono at 48000 Hz', mono48],
  ['stereo at 44100 Hz', stereo44],
] as const) {
  test(`an unfinished ${label} take becomes one file`, async () => {
    const { session, store, save } = setup()
    const takes = memoryTakeBackend()
    const chunks = [block(format, 0, 5), block(format, 5, 4), block(format, 9, 2)]
    await leave(takes, 'take-1', format, chunks)

    const result = await recoverTakes({ takes, locks: memoryTakeLocks(), save })

    const rec = await assertOnlyFile(store, format, concat(chunks))
    assert.deepEqual(result, { names: [rec.name], failed: 0 })
    assert.equal(session.openId, null)
    assert.deepEqual(await takes.list(), [])
    assert.deepEqual(await takes.chunks('take-1'), [])
  })
}

test('a take is saved in chunks while it records, and recovers after a crash', async () => {
  const { store, save } = setup()
  const takes = memoryTakeBackend()
  const pushed = blocks(mono44, 11)
  const s = saver(takes, memoryTakeLocks())
  s.begin(mono44)
  for (const b of pushed) s.push(b)

  // The promise is that a crash loses at most 5 s, so 6 of the 11 s must be saved without finish.
  const atLeast = 6 * mono44.sampleRate
  await until(async () => frames(await takes.chunks('take-1')) >= atLeast)
  await settle()
  const saved = await takes.chunks('take-1')
  const length = frames(saved)
  assert.ok(length >= atLeast)
  // No chunk is over 5 s, and writes are batched: at least 10 blocks to a chunk on average.
  for (const chunk of saved) assert.ok(chunk[0].length <= 5 * mono44.sampleRate)
  assert.ok(saved.length <= pushed.length / 10, `${saved.length} chunks for ${pushed.length} blocks`)

  await recoverTakes({ takes, locks: memoryTakeLocks(), save })

  await assertOnlyFile(
    store,
    mono44,
    concat(pushed).map((c) => c.slice(0, length)),
  )
})

test('a take that finished and was saved leaves nothing to recover', async () => {
  const { store, save } = setup()
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const s = saver(takes, locks)
  s.begin(mono48)
  for (const b of blocks(mono48, 5)) s.push(b)
  await s.finish(true)

  assert.deepEqual(await takes.list(), [])
  assert.deepEqual(await takes.chunks('take-1'), [])
  assert.deepEqual(await recoverTakes({ takes, locks, save }), { names: [], failed: 0 })
  assert.deepEqual(await store.list(), [])
})

test('recovery skips a take that is still recording', async () => {
  const { store, save } = setup()
  const takes = memoryTakeBackend()
  const locks = memoryTakeLocks()
  const s = saver(takes, locks)
  s.begin(mono48)
  for (const b of blocks(mono48, 5)) s.push(b)
  await until(async () => (await takes.chunks('take-1')).length > 0)
  await settle()
  const before = await takes.chunks('take-1')

  assert.deepEqual(await recoverTakes({ takes, locks, save }), { names: [], failed: 0 })

  assert.deepEqual(await store.list(), [])
  assert.deepEqual(await takes.chunks('take-1'), before)
  assert.equal((await takes.list()).length, 1)
})

const fullDisk = () => Promise.reject(new Error('quota exceeded'))

test('a take whose file cannot be stored is kept for the next recovery', async () => {
  const { store, save } = setup()
  const takes = memoryTakeBackend()
  const chunks = [block(mono48, 0, 3), block(mono48, 3, 3)]
  await leave(takes, 'take-1', mono48, chunks)

  assert.deepEqual(await recoverTakes({ takes, locks: memoryTakeLocks(), save: fullDisk }), { names: [], failed: 1 })
  assert.deepEqual(await takes.chunks('take-1'), chunks)
  assert.equal((await takes.list()).length, 1)

  const result = await recoverTakes({ takes, locks: memoryTakeLocks(), save })
  const rec = await assertOnlyFile(store, mono48, concat(chunks))
  assert.deepEqual(result, { names: [rec.name], failed: 0 })
})

test('a failed chunk write is reported once and the take still saves on Stop', async () => {
  const { session, store } = setup()
  const takes: TakeBackend = {
    ...memoryTakeBackend(),
    append: () => Promise.reject(new Error('disk full')),
  }
  const errors: unknown[] = []
  const s = saver(takes, memoryTakeLocks(), errors)
  const recorded = blocks(mono48, 11)
  assert.doesNotThrow(() => s.begin(mono48))
  for (const b of recorded.slice(0, 120)) assert.doesNotThrow(() => s.push(b))
  await until(() => errors.length > 0)
  for (const b of recorded.slice(120)) assert.doesNotThrow(() => s.push(b))
  await settle()

  const result = await session.finishRecording(recorded, 'new')
  assert.partialDeepStrictEqual(result, { kind: 'created', name: 'Take 1' })
  await assertOnlyFile(store, mono48, concat(recorded))
  await s.finish(true)
  assert.equal(errors.length, 1)
})

test('a take with no chunks makes no file and is removed', async () => {
  const { store, save } = setup()
  const takes = memoryTakeBackend()
  await leave(takes, 'take-1', mono48, [])

  assert.deepEqual(await recoverTakes({ takes, locks: memoryTakeLocks(), save }), { names: [], failed: 0 })

  assert.deepEqual(await store.list(), [])
  assert.deepEqual(await takes.list(), [])
})

test('two unfinished takes become two files, and one that fails to save does not stop the other', async () => {
  const { store, save } = setup()
  const takes = memoryTakeBackend()
  await leave(takes, 'take-1', mono48, [block(mono48, 0, 3)], 1000)
  await leave(takes, 'take-2', mono48, [block(mono48, 100, 4)], 2000)

  let calls = 0
  const failsFirst = async (audio: Audio) => {
    if (++calls === 1) throw new Error('quota exceeded')
    return save(audio)
  }
  const first = await recoverTakes({ takes, locks: memoryTakeLocks(), save: failsFirst })
  assert.equal(first.failed, 1)
  assert.equal(first.names.length, 1)
  assert.equal((await takes.list()).length, 1)

  const second = await recoverTakes({ takes, locks: memoryTakeLocks(), save })
  assert.equal(second.failed, 0)
  assert.equal(second.names.length, 1)
  assert.notEqual(second.names[0], first.names[0])
  assert.deepEqual(await takes.list(), [])
  const files = await store.list()
  assert.deepEqual(files.map((f) => f.name).toSorted(), [...first.names, ...second.names].toSorted())
  const lengths = await Promise.all(files.map(async (f) => (await store.get(f.id))?.audio.data[0].length))
  assert.deepEqual(lengths.toSorted(), [3, 4])
})
