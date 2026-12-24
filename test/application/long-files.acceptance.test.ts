// Long files save in chunks (issue #29): one IndexedDB write of all the samples is too large.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import type { Audio } from '../../src/domain/audio.ts'
import { Multitrack } from '../../src/application/multitrack.ts'
import { MultitrackStore } from '../../src/application/multitrack-store.ts'
import type { ChunkStore } from '../../src/application/ports.ts'
import { Store, type FileRecord } from '../../src/application/store.ts'
import { memoryBackend, memoryMultitrackBackend, type MemoryBackend } from '../../src/infrastructure/store.ts'

/** Saves a long file in writes of their own, one per chunk. */
const SEPARATE = { chunkFrames: 4, oneWriteBytes: 0 }
/** Saves a long file's chunks in one write. */
const ONE_WRITE = { chunkFrames: 4, oneWriteBytes: 1e9 }
const WAYS = [
  { way: 'separate writes', limits: SEPARATE },
  { way: 'one write', limits: ONE_WRITE },
]

/** Audio whose every sample differs, and differs from that of another `base`. */
function audio(base: number, frames: number, channels: 1 | 2 = 1, sampleRate = 48000): Audio {
  return {
    format: { sampleRate, bits: 32, channels },
    data: Array.from({ length: channels }, (_, c) =>
      Float32Array.from({ length: frames }, (_v, i) => base + c * 100 + i),
    ),
  }
}

const version = (a: Audio) => ({ format: a.format, data: a.data.map((c) => Array.from(c)) })

function newStore(limits: typeof SEPARATE, backend: MemoryBackend = memoryBackend()) {
  let n = 0
  return new Store(backend, () => `id-${++n}`, Date.now, undefined, limits)
}

/** The chunks `id` has in a store, as `generation:index`. */
async function chunksLeft(store: ChunkStore, id: string): Promise<string[]> {
  const left: string[] = []
  for (let generation = 1; generation <= 5; generation++) {
    for (let index = 0; index < 10; index++) {
      if (await store.chunk(id, generation, index)) left.push(`${generation}:${index}`)
    }
  }
  return left
}

async function assertFirstChunk(store: ChunkStore, id: string, generation: number | undefined, whole: Audio) {
  assert.ok(generation !== undefined, 'the metadata names no chunks')
  const chunk = await store.chunk(id, generation, 0)
  assert.ok(chunk, 'no first chunk')
  assert.deepEqual(
    chunk.map((c) => Array.from(c)),
    whole.data.map((c) => Array.from(c.slice(0, 4))),
  )
  // A view into the whole array would store all of it with every chunk.
  for (const c of chunk) assert.equal(c.buffer.byteLength, c.byteLength)
}

async function assertFile(store: Store, id: string, edited: Audio, raw: Audio): Promise<FileRecord> {
  const got = await store.get(id)
  assert.ok(got, 'the file is missing')
  assert.deepEqual(got.format, edited.format)
  assert.deepEqual(version(got.audio), version(edited))
  assert.deepEqual(got.rawFormat, raw.format)
  assert.deepEqual(version(got.raw), version(raw))
  return got
}

/** Holds the second chunk written from now on until `release`. `entered` resolves true once it is held. */
function holdSecondChunk(backend: MemoryBackend) {
  const put = backend.samples.putChunk
  const held = { calls: 0, release: () => {}, entered: Promise.resolve(false) }
  const gate = new Promise<void>((resolve) => (held.release = resolve))
  let reached: () => void = held.release
  held.entered = new Promise<boolean>((resolve) => (reached = () => resolve(true)))
  backend.samples.putChunk = async (id, generation, index, chunk) => {
    if (++held.calls === 2) {
      reached()
      await gate
    }
    await put.call(backend.samples, id, generation, index, chunk)
  }
  return held
}

/** Waits until `save` is held in its second chunk, and fails, rather than waits for ever, when it ends without one. */
async function assertHeld(entered: Promise<boolean>, save: Promise<unknown>) {
  const ended = save.then(
    () => false,
    () => false,
  )
  assert.ok(await Promise.race([entered, ended]), 'the save ended without writing a second chunk')
}

/** Makes the `n`th chunk written from now on throw, once. */
function failChunk(store: ChunkStore, n: number, onFail = () => {}) {
  const put = store.putChunk
  let calls = 0
  store.putChunk = async (id, generation, index, chunk) => {
    if (++calls === n) {
      onFail()
      throw new Error('disk full')
    }
    await put.call(store, id, generation, index, chunk)
  }
}

for (const { way, limits } of WAYS) {
  test(`files of every length load exactly, in chunks when long, saved in ${way}`, async () => {
    for (const frames of [0, 4, 5, 11]) {
      for (const channels of [1, 2] as const) {
        const backend = memoryBackend()
        const store = newStore(limits, backend)
        const raw = audio(1000, frames, channels)
        const { id } = await store.create('Take', raw)
        await assertFile(store, id, raw, raw)
        const edited = audio(2000, frames, channels === 1 ? 2 : 1, 44100)
        assert.equal(await store.save({ id, audio: edited }), true)
        await assertFile(store, id, edited, raw)
        if (frames <= 4) continue
        assert.equal(await backend.samples.get(id), undefined, `${frames} frames: samples in one record`)
        assert.equal(await backend.raw.get(id), undefined, `${frames} frames: raw in one record`)
        const meta = await backend.meta.get(id)
        await assertFirstChunk(backend.samples, id, meta?.samplesChunks?.generation, edited)
        await assertFirstChunk(backend.raw, id, meta?.rawChunks?.generation, raw)
      }
    }
  })
}

test('a save that fails on a chunk keeps the previous save and leaves none of its own chunks', async () => {
  const backend = memoryBackend()
  const store = newStore(SEPARATE, backend)
  const raw = audio(1000, 11)
  const { id } = await store.create('Take', raw)
  const previous = audio(2000, 11, 2, 44100)
  await store.save({ id, audio: previous })
  failChunk(backend.samples, 2)
  await assert.rejects(store.save({ id, audio: audio(3000, 9, 1, 22050) }), /disk full/)
  await assertFile(store, id, previous, raw)
  assert.deepEqual(await chunksLeft(backend.samples, id), ['1:0', '1:1', '1:2'])
  assert.deepEqual(await chunksLeft(backend.raw, id), ['1:0', '1:1', '1:2'])
})

test('a save after a failed one whose clean-up also failed leaves only its own chunks', async () => {
  const backend = memoryBackend()
  const store = newStore(SEPARATE, backend)
  const raw = audio(1000, 11)
  const { id } = await store.create('Take', raw)
  const previous = audio(2000, 11)
  await store.save({ id, audio: previous })

  const clear = backend.samples.clearChunks
  let breakClear = false
  let clearFailed = false
  backend.samples.clearChunks = async (fileId, keep) => {
    if (breakClear) {
      breakClear = false
      clearFailed = true
      throw new Error('clean-up failed')
    }
    await clear.call(backend.samples, fileId, keep)
  }
  // Only the clearing after the failure breaks, not one a save makes before it writes.
  failChunk(backend.samples, 5, () => (breakClear = true))
  await assert.rejects(store.save({ id, audio: audio(3000, 17) }), /disk full/)
  assert.equal(clearFailed, true)
  await assertFile(store, id, previous, raw)

  const next = audio(4000, 5, 2, 44100)
  assert.equal(await store.save({ id, audio: next }), true)
  await assertFile(store, id, next, raw)
  const left = await chunksLeft(backend.samples, id)
  const generation = left[0]?.split(':')[0]
  assert.deepEqual(left, [`${generation}:0`, `${generation}:1`])
})

for (const { way, limits } of WAYS) {
  test(`a file saved as whole records loads, and its next save uses chunks in ${way}`, async () => {
    for (const sameAsRaw of [false, true]) {
      const backend = memoryBackend()
      const store = newStore(limits, backend)
      const raw = audio(1000, 11)
      const edited = sameAsRaw ? raw : audio(2000, 11, 2, 44100)
      const id = 'old'
      await backend.meta.put(id, {
        id,
        name: 'Old',
        created: 1,
        updated: 2,
        format: edited.format,
        rawFormat: raw.format,
        seconds: 11 / edited.format.sampleRate,
      })
      await backend.samples.put(id, sameAsRaw ? { sameAsRaw: true } : [...edited.data])
      await backend.raw.put(id, [...raw.data])
      await assertFile(store, id, edited, raw)

      const next = audio(3000, 11, 1, 22050)
      assert.equal(await store.save({ id, audio: next }), true)
      assert.equal(await backend.samples.get(id), undefined, 'the plain samples record is still there')
      const meta = await backend.meta.get(id)
      await assertFirstChunk(backend.samples, id, meta?.samplesChunks?.generation, next)
      await assertFile(store, id, next, raw)
    }
  })
}

test('remove during a chunked save stops the save and leaves nothing of the file', async () => {
  const backend = memoryBackend()
  const store = newStore(SEPARATE, backend)
  const { id } = await store.create('Take', audio(1000, 11))
  await store.save({ id, audio: audio(2000, 11) })
  const held = holdSecondChunk(backend)
  const save = store.save({ id, audio: audio(3000, 11) })
  await assertHeld(held.entered, save)
  const removed = store.remove(id)
  held.release()
  const [wrote] = await Promise.all([save, removed])
  assert.equal(wrote, false)
  assert.equal(held.calls, 2, 'the save wrote on after the chunk in progress')
  assert.equal(await store.has(id), false)
  assert.equal(await store.get(id), undefined)
  assert.equal(await backend.samples.get(id), undefined)
  assert.equal(await backend.raw.get(id), undefined)
  assert.deepEqual(await chunksLeft(backend.samples, id), [])
  assert.deepEqual(await chunksLeft(backend.raw, id), [])
})

for (const frames of [6, 3]) {
  test(`a save of ${frames} frames made during a chunked save follows it, and every load is one whole version`, async () => {
    const backend = memoryBackend()
    const store = newStore(SEPARATE, backend)
    const raw = audio(1000, 11)
    const { id } = await store.create('Take', raw)
    const load = async () => {
      const got = await store.get(id)
      assert.ok(got, 'the file is missing')
      assert.deepEqual(version(got.raw), version(raw))
      return version(got.audio)
    }
    const a = audio(2000, 11, 2, 44100)
    const b = audio(3000, frames, 1, 22050)

    const held = holdSecondChunk(backend)
    const saveA = store.save({ id, audio: a })
    await assertHeld(held.entered, saveA)
    const saveB = store.save({ id, audio: b })
    assert.deepEqual(await load(), version(raw))
    held.release()
    assert.equal(await saveA, true)
    const afterA = await load()
    assert.ok(
      [a, b].some((v) => isDeepStrictEqual(afterA, version(v))),
      'a mix of versions after the first save',
    )
    assert.equal(await saveB, true)
    assert.deepEqual(await load(), version(b))
    // Only the last save's chunks are left, if it has any.
    assert.equal((await chunksLeft(backend.samples, id)).length, frames > 4 ? 2 : 0)
  })
}

test('a load that a save overtakes starts over and returns the new save whole', async () => {
  const backend = memoryBackend()
  const store = newStore(SEPARATE, backend)
  const raw = audio(1000, 11)
  const { id } = await store.create('Take', raw)
  await store.save({ id, audio: audio(2000, 11) })

  const read = backend.samples.chunk
  let calls = 0
  const held = { release: () => {} }
  const gate = new Promise<void>((resolve) => (held.release = resolve))
  let reached: () => void = held.release
  const entered = new Promise<boolean>((resolve) => (reached = () => resolve(true)))
  backend.samples.chunk = async (fileId, generation, index) => {
    if (++calls === 1) {
      reached()
      await gate
    }
    return read.call(backend.samples, fileId, generation, index)
  }

  const load = store.get(id)
  const ended = load.then(
    () => false,
    () => false,
  )
  assert.ok(await Promise.race([entered, ended]), 'the load ended without reading a chunk')
  const b = audio(3000, 9, 2, 44100)
  assert.equal(await store.save({ id, audio: b }), true)
  held.release()
  const got = await load
  assert.ok(got, 'the file is missing')
  assert.deepEqual(got.format, b.format)
  assert.deepEqual(version(got.audio), version(b))
  assert.deepEqual(got.rawFormat, raw.format)
  assert.deepEqual(version(got.raw), version(raw))
})

test('a rename during a chunked save keeps both the new name and the saved audio', async () => {
  const backend = memoryBackend()
  const store = newStore(SEPARATE, backend)
  const raw = audio(1000, 11)
  const { id } = await store.create('Take', raw)
  const next = audio(2000, 11, 2, 44100)
  const held = holdSecondChunk(backend)
  const save = store.save({ id, audio: next })
  await assertHeld(held.entered, save)
  await store.rename(id, 'Renamed')
  held.release()
  assert.equal(await save, true)
  const got = await assertFile(store, id, next, raw)
  assert.equal(got.name, 'Renamed')
})

for (const { way, limits } of WAYS) {
  test(`a long multitrack source saves in ${way}, loads exactly and is deleted with its chunks`, async () => {
    const backend = memoryMultitrackBackend()
    const m = new Multitrack()
    m.insert('a', 'Take 1', audio(1000, 11, 2))
    await new MultitrackStore(backend, limits).save(m)

    const record = await backend.sources.get('a')
    assert.ok(record && 'chunks' in record, 'the source is in one record')
    assert.equal(record.name, 'Take 1')
    assert.equal(record.chunks.count, 3)
    assert.equal(record.chunks.frames, 11)
    const first = await backend.sources.chunk('a', record.chunks.generation, 0)
    assert.deepEqual(
      first?.map((c) => Array.from(c)),
      m.sourceChannels('a')?.map((c) => Array.from(c.slice(0, 4))),
    )
    for (const c of first ?? []) assert.equal(c.buffer.byteLength, c.byteLength)

    const store = new MultitrackStore(backend, limits)
    const n = new Multitrack()
    assert.equal(await store.load(n), true)
    assert.equal(n.sourceName('a'), 'Take 1')
    assert.deepEqual(n.sourceChannels('a'), m.sourceChannels('a'))

    // A source saved as one record, as before chunks.
    const old = audio(2000, 11, 2).data
    await backend.sources.put('a', { name: 'Old take', data: old })
    const o = new Multitrack()
    assert.equal(await new MultitrackStore(backend, limits).load(o), true)
    assert.equal(o.sourceName('a'), 'Old take')
    assert.deepEqual(o.sourceChannels('a'), old)

    // Back to chunks, then off the session.
    await new MultitrackStore(backend, limits).save(m)
    n.select({ track: 0, index: 0 })
    assert.equal(n.removeBlocks(), true)
    await store.save(n)
    assert.equal(await backend.sources.get('a'), undefined)
    assert.deepEqual(await chunksLeft(backend.sources, 'a'), [])
  })
}

test('a failed replacement of a chunked source by a store that never loaded keeps the first audio', async () => {
  const backend = memoryMultitrackBackend()
  const first = new Multitrack()
  first.insert('a', 'Take 1', audio(1000, 11, 2))
  await new MultitrackStore(backend, SEPARATE).save(first)

  const second = new Multitrack()
  second.insert('a', 'Take 2', audio(2000, 9, 2))
  failChunk(backend.sources, 2)
  await assert.rejects(new MultitrackStore(backend, SEPARATE).save(second), /disk full/)

  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend, SEPARATE).load(n), true)
  assert.equal(n.sourceName('a'), 'Take 1')
  assert.deepEqual(n.sourceChannels('a'), first.sourceChannels('a'))
})
