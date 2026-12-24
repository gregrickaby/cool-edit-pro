import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { Store, autosaver } from '../../src/application/store.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'

const timers = { set: setTimeout, clear: clearTimeout }

const fmt: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...n: number[]): Audio => ({ format: fmt, data: [new Float32Array(n)] })
const sized = (frames: number): Audio => ({ format: fmt, data: [new Float32Array(frames)] })
const ch0 = (a: Audio) => Array.from(a.data[0])

function newStore(now: () => number = Date.now, backend = memoryBackend()) {
  let n = 0
  return new Store(backend, () => `id-${++n}`, now)
}

test('create stores a file with its raw copy', async () => {
  const store = newStore()
  const rec = await store.create('Take 1', mono(1, 2))
  assert.equal(rec.id, 'id-1')
  const got = await store.get(rec.id)
  assert.equal(got!.name, 'Take 1')
  assert.deepEqual(ch0(got!.audio), [1, 2])
  assert.deepEqual(ch0(got!.raw), [1, 2])
  assert.notEqual(got!.audio.data[0], got!.raw.data[0])
})

test('save updates samples but never the raw copy', async () => {
  const store = newStore()
  const rec = await store.create('Take 1', mono(1, 2))
  await store.save({ id: rec.id, audio: mono(9) })
  const got = await store.get(rec.id)
  assert.deepEqual(ch0(got!.audio), [9])
  assert.deepEqual(ch0(got!.raw), [1, 2])
})

test('save keeps the raw format and updates the edited format', async () => {
  const store = newStore()
  const rec = await store.create('A', mono(1, 2))
  const hi: SampleFormat = { sampleRate: 44100, bits: 16, channels: 2 }
  await store.save({ id: rec.id, audio: { format: hi, data: [new Float32Array([1]), new Float32Array([2])] } })
  const got = await store.get(rec.id)
  assert.deepEqual(got!.format, hi)
  assert.deepEqual(got!.rawFormat, fmt)
  assert.deepEqual(got!.raw.format, fmt)
  assert.equal(got!.audio.data.length, 2)
  assert.equal(got!.raw.data.length, 1)
})

test('files saved before formats existed load as mono 48 kHz float', async () => {
  const backend = memoryBackend()
  await backend.meta.put('old', { id: 'old', name: 'Old', created: 1, updated: 2, sampleRate: 44100, seconds: 1 })
  await backend.samples.put('old', new Float32Array([1, 2]))
  await backend.raw.put('old', new Float32Array([3]))
  const store = newStore(Date.now, backend)
  const legacy: SampleFormat = { sampleRate: 44100, bits: 32, channels: 1 }
  const got = await store.get('old')
  assert.deepEqual(got!.format, legacy)
  assert.deepEqual(got!.rawFormat, legacy)
  assert.deepEqual(ch0(got!.audio), [1, 2])
  assert.deepEqual(ch0(got!.raw), [3])
  assert.equal('sampleRate' in got!, false)
  assert.deepEqual((await store.list())[0].format, legacy)
  await store.save({ id: 'old', audio: mono(5) })
  const saved = await store.get('old')
  assert.deepEqual(ch0(saved!.audio), [5])
  assert.deepEqual(ch0(saved!.raw), [3])
  assert.deepEqual(saved!.rawFormat, legacy)
})

test('old metadata without a sample rate falls back to 48 kHz', async () => {
  const backend = memoryBackend()
  await backend.meta.put('o', { id: 'o', name: 'O', created: 1, updated: 2, seconds: 0 })
  await backend.samples.put('o', new Float32Array(0))
  await backend.raw.put('o', new Float32Array(0))
  assert.deepEqual((await newStore(Date.now, backend).get('o'))!.format, fmt)
})

test('save of a removed file does nothing', async () => {
  const store = newStore()
  const rec = await store.create('Take 1', mono(1))
  await store.remove(rec.id)
  await store.save({ id: rec.id, audio: mono(5) })
  assert.equal(await store.get(rec.id), undefined)
  assert.deepEqual(await store.list(), [])
})

/** A backend whose next file write waits until `release` is called. */
function slowWrite() {
  const backend = memoryBackend()
  const change = backend.change.bind(backend)
  let release: (() => void) | undefined
  let hold = false
  backend.change = async (id, make) => {
    if (hold) {
      hold = false
      await new Promise<void>((r) => (release = r))
    }
    return change(id, make)
  }
  return { backend, holdNext: () => (hold = true), release: () => release?.() }
}

test('a rename or tempo change made while a save writes the audio is kept', async () => {
  const slow = slowWrite()
  const store = newStore(Date.now, slow.backend)
  const rec = await store.create('A', mono(1))
  slow.holdNext()
  const saving = store.save({ id: rec.id, audio: mono(5, 6) })
  await new Promise((r) => setTimeout(r, 0))
  const renaming = store.rename(rec.id, 'Intro')
  const retiming = store.setTempo(rec.id, { ...(await store.get(rec.id))!.tempo!, bpm: 90 })
  slow.release()
  await Promise.all([saving, renaming, retiming])
  const got = await store.get(rec.id)
  assert.equal(got!.name, 'Intro')
  assert.equal(got!.tempo!.bpm, 90)
  assert.deepEqual(ch0(got!.audio), [5, 6])
})

test('a file removed while a save writes the audio stays removed, with no samples left', async () => {
  const slow = slowWrite()
  const store = newStore(Date.now, slow.backend)
  const rec = await store.create('A', mono(1))
  slow.holdNext()
  const saving = store.save({ id: rec.id, audio: mono(5) })
  await new Promise((r) => setTimeout(r, 0))
  const removing = store.remove(rec.id)
  slow.release()
  await Promise.all([saving, removing])
  assert.deepEqual(await store.list(), [])
  assert.equal(await slow.backend.samples.get(rec.id), undefined)
})

test('list is newest first and skips the audio', async () => {
  let now = 1000
  const store = newStore(() => now)
  await store.create('A', sized(48000))
  now = 2000
  await store.create('B', sized(96000))
  const list = await store.list()
  assert.deepEqual(
    list.map((r) => r.name),
    ['B', 'A'],
  )
  assert.equal(list[0].seconds, 2)
  assert.equal('audio' in list[0], false)
})

test('remove deletes a file', async () => {
  const store = newStore()
  const rec = await store.create('A', sized(1))
  await store.remove(rec.id)
  assert.equal(await store.get(rec.id), undefined)
})

test('rename changes only the name', async () => {
  const store = newStore()
  const rec = await store.create('A', mono(3))
  await store.rename(rec.id, 'Intro')
  const got = await store.get(rec.id)
  assert.equal(got!.name, 'Intro')
  assert.deepEqual(ch0(got!.audio), [3])
})

test('autosaver waits for a pause, then saves the latest value once', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const saved: number[] = []
    const a = autosaver(async (v: number) => void saved.push(v), 500, { set: setTimeout, clear: clearTimeout })
    a.schedule(1)
    mock.timers.tick(300)
    a.schedule(2)
    mock.timers.tick(300)
    assert.deepEqual(saved, [])
    assert.equal(a.pending, true)
    mock.timers.tick(200)
    for (let i = 0; i < 5; i++) await Promise.resolve()
    assert.deepEqual(saved, [2])
    assert.equal(a.pending, false)
  } finally {
    mock.timers.reset()
  }
})

test('autosaver flush saves right away', async () => {
  const saved: number[] = []
  const a = autosaver(async (v: number) => void saved.push(v), 10_000, timers)
  a.schedule(7)
  await a.flush()
  assert.deepEqual(saved, [7])
  await a.flush()
  assert.deepEqual(saved, [7])
})

test('autosaver keeps saving after a failed save, and retries the value that failed', async () => {
  const saved: number[] = []
  let fail = true
  const a = autosaver(
    async (v: number) => {
      if (fail) throw new Error('quota')
      saved.push(v)
    },
    10_000,
    timers,
  )
  a.schedule(1)
  await assert.rejects(a.flush(), /quota/)
  assert.equal(a.pending, true)
  fail = false
  await a.flush()
  assert.deepEqual(saved, [1])
  a.schedule(2)
  await a.flush()
  assert.deepEqual(saved, [1, 2])
})

test('a failed save from the timer is kept for the next flush, not left unhandled', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let fail = true
    const saved: number[] = []
    const a = autosaver(
      async (v: number) => {
        if (fail) throw new Error('quota')
        saved.push(v)
      },
      500,
      { set: setTimeout, clear: clearTimeout },
    )
    a.schedule(3)
    mock.timers.tick(500)
    for (let i = 0; i < 5; i++) await Promise.resolve()
    assert.equal(a.pending, true)
    fail = false
    await a.flush()
    assert.deepEqual(saved, [3])
  } finally {
    mock.timers.reset()
  }
})

test('a failed save that a newer one overtook leaves nothing pending', async () => {
  const saved: number[] = []
  const a = autosaver(
    async (v: number) => {
      if (v === 1) throw new Error('quota')
      saved.push(v)
    },
    10_000,
    timers,
  )
  a.schedule(1)
  const first = a.flush()
  a.schedule(2)
  const second = a.flush()
  await assert.rejects(first, /quota/)
  await second
  assert.deepEqual(saved, [2])
  assert.equal(a.pending, false)
})

test('autosaver cancel drops the pending value and waits for a running save', async () => {
  const saved: number[] = []
  const a = autosaver(async (v: number) => void saved.push(v), 10_000, timers)
  a.schedule(1)
  void a.flush()
  a.schedule(2)
  await a.cancel()
  assert.deepEqual(saved, [1])
  assert.equal(a.pending, false)
  await a.flush()
  assert.deepEqual(saved, [1])
})

test('a new file has the default tempo, and a file saved without one loads with it', async () => {
  const backend = memoryBackend()
  const store = newStore(Date.now, backend)
  const rec = await store.create('A', mono(1))
  assert.deepEqual(rec.tempo, { bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  await backend.meta.put('old', {
    id: 'old',
    name: 'Old',
    created: 1,
    updated: 2,
    format: fmt,
    rawFormat: fmt,
    seconds: 1,
  })
  await backend.samples.put('old', [new Float32Array([1])])
  await backend.raw.put('old', [new Float32Array([1])])
  assert.equal((await store.get('old'))!.tempo?.bpm, 120)
  assert.equal((await store.list()).find((f) => f.id === 'old')?.tempo?.beatsPerBar, 4)
})

test('setTempo saves a tempo that survives edits and replaces a stored one that is out of range', async () => {
  const backend = memoryBackend()
  const store = newStore(Date.now, backend)
  const rec = await store.create('A', mono(1, 2))
  const tempo = { bpm: 98.5, beatsPerBar: 3, beatLength: 8, ticksPerBeat: 24, startMs: 250 }
  await store.setTempo(rec.id, tempo)
  await store.save({ id: rec.id, audio: mono(9) })
  assert.deepEqual((await store.get(rec.id))!.tempo, tempo)
  await store.setTempo('missing', tempo)
  const stored = await backend.meta.get(rec.id)
  await backend.meta.put(rec.id, { ...stored!, tempo: { ...tempo, bpm: 5000 } })
  assert.equal((await store.get(rec.id))!.tempo?.bpm, 120)
})

test('a create whose write fails leaves nothing behind and passes the error on', async () => {
  const backend = memoryBackend()
  backend.change = () => Promise.reject(new Error('full'))
  await assert.rejects(newStore(Date.now, backend).create('Take 1', mono(1)), /full/)
  assert.equal(await backend.raw.get('id-1'), undefined)
  assert.equal(await backend.samples.get('id-1'), undefined)
  assert.equal(await backend.meta.get('id-1'), undefined)
})

test('has tells whether a file is still stored', async () => {
  const store = newStore()
  const { id } = await store.create('A', mono(1))
  assert.equal(await store.has(id), true)
  await store.remove(id)
  assert.equal(await store.has(id), false)
})

for (const first of ['save', 'remove'] as const) {
  test(`a remove and a save running together, ${first} called first, leave no record`, async () => {
    const backend = memoryBackend()
    const store = newStore(Date.now, backend)
    const { id } = await store.create('A', mono(1))
    const save = () => store.save({ id, audio: mono(5) })
    const remove = () => store.remove(id)
    await Promise.all(first === 'save' ? [save(), remove()] : [remove(), save()])
    assert.equal(await backend.meta.get(id), undefined)
    assert.equal(await backend.samples.get(id), undefined)
    assert.equal(await backend.raw.get(id), undefined)
  })
}

test('a rename made while a save runs keeps the new name and the new format', async () => {
  const slow = slowWrite()
  const store = newStore(Date.now, slow.backend)
  const { id } = await store.create('A', mono(1))
  const hi: SampleFormat = { sampleRate: 44100, bits: 16, channels: 2 }
  slow.holdNext()
  const saving = store.save({ id, audio: { format: hi, data: [new Float32Array([1]), new Float32Array([2])] } })
  await new Promise((r) => setTimeout(r, 0))
  const renaming = store.rename(id, 'Intro')
  slow.release()
  await Promise.all([saving, renaming])
  const got = await store.get(id)
  assert.equal(got!.name, 'Intro')
  assert.deepEqual(got!.format, hi)
})

test('a save, create or remove that fails does not block the changes after it', async () => {
  const backend = memoryBackend()
  const store = newStore(Date.now, backend)
  const { id } = await store.create('A', mono(1))
  const change = backend.change
  backend.change = () => Promise.reject(new Error('full'))
  await assert.rejects(store.create('B', mono(2)), /full/)
  await assert.rejects(store.save({ id, audio: mono(5) }), /full/)
  await assert.rejects(store.remove(id), /full/)
  backend.change = change
  await store.rename(id, 'Intro')
  await store.save({ id, audio: mono(9) })
  const got = await store.get(id)
  assert.equal(got!.name, 'Intro')
  assert.deepEqual(ch0(got!.audio), [9])
})

/** Lets a save that was just flushed start. */
const started = () => new Promise((resolve) => setImmediate(resolve))

/** An autosaver that only saves on `flush`, whose running save waits until it is let go or failed. */
function heldSaver() {
  const saved: number[] = []
  let done = { resolve: () => {}, reject: (_e: Error) => {} }
  const a = autosaver(
    async (v: number) => {
      await new Promise<void>((resolve, reject) => (done = { resolve, reject }))
      saved.push(v)
    },
    500,
    { set: () => 0, clear: () => {} },
  )
  return { a, saved, release: () => done.resolve(), fail: () => done.reject(new Error('quota')) }
}

test('a running save that fails leaves the value pending', async () => {
  const { a, saved, release, fail } = heldSaver()
  a.schedule(1)
  const first = a.flush()
  await started()
  assert.equal(a.pending, true)
  fail()
  await assert.rejects(first, /quota/)
  assert.equal(a.pending, true)
  const retry = a.flush()
  await started()
  release()
  await retry
  assert.deepEqual(saved, [1])
  assert.equal(a.pending, false)
})

for (const outcome of ['succeeds', 'fails'] as const) {
  test(`a cancelled autosaver is pending only until the running save ${outcome}`, async () => {
    const { a, release, fail } = heldSaver()
    a.schedule(1)
    a.flush().catch(() => undefined)
    await started()
    const cancelled = a.cancel()
    assert.equal(a.pending, true)
    if (outcome === 'succeeds') release()
    else fail()
    await cancelled
    assert.equal(a.pending, false)
  })
}

test('flush while a save runs waits for it without saving the value twice', async () => {
  const { a, saved, release } = heldSaver()
  a.schedule(1)
  const first = a.flush()
  await started()
  const second = a.flush()
  release()
  await Promise.all([first, second])
  assert.deepEqual(saved, [1])
  assert.equal(a.pending, false)
})

test('flush after a cancelled save failed has nothing to do', async () => {
  const { a, saved, release, fail } = heldSaver()
  a.schedule(1)
  a.flush().catch(() => undefined)
  await started()
  const cancelled = a.cancel()
  fail()
  await cancelled
  await a.flush()
  a.schedule(2)
  const next = a.flush()
  await started()
  release()
  await next
  assert.deepEqual(saved, [2])
})

test('a flush made after cancel is not settled by the dropped waiting save', async () => {
  const { a, saved, release } = heldSaver()
  const resolved: string[] = []
  const track = (name: string, p: Promise<void>) => void p.then(() => resolved.push(name))
  a.schedule(1)
  track('first', a.flush())
  await started()
  a.schedule(2)
  track('dropped', a.flush())
  track('cancel', a.cancel())
  a.schedule(4)
  track('later', a.flush())
  release()
  await started()
  assert.deepEqual(saved, [1])
  assert.deepEqual(resolved.toSorted(), ['cancel', 'dropped', 'first'])
  assert.equal(a.pending, true)
  release()
  await started()
  assert.deepEqual(saved, [1, 4])
  assert.equal(resolved.includes('later'), true)
  assert.equal(a.pending, false)
})

test('create stores the audio once: samples only points at raw', async () => {
  const backend = memoryBackend()
  const { id } = await newStore(Date.now, backend).create('A', mono(1, 2))
  assert.deepEqual(await backend.samples.get(id), { sameAsRaw: true })
  assert.deepEqual(await backend.raw.get(id), [new Float32Array([1, 2])])
})

test('a new file reads back its audio and raw copy as separate buffers', async () => {
  const store = newStore()
  const { id } = await store.create('A', mono(1, 2))
  const got = await store.get(id)
  assert.deepEqual(ch0(got!.audio), [1, 2])
  assert.deepEqual(ch0(got!.raw), [1, 2])
  assert.notEqual(got!.audio.data[0].buffer, got!.raw.data[0].buffer)
  got!.audio.data[0][0] = 9
  assert.deepEqual(ch0(got!.raw), [1, 2])
})

test('the first save of a file gives it samples of its own and leaves raw alone', async () => {
  const backend = memoryBackend()
  const store = newStore(Date.now, backend)
  const { id } = await store.create('A', mono(1, 2))
  await store.save({ id, audio: mono(9) })
  assert.deepEqual(await backend.samples.get(id), [new Float32Array([9])])
  assert.deepEqual(await backend.raw.get(id), [new Float32Array([1, 2])])
  assert.deepEqual(ch0((await store.get(id))!.audio), [9])
})

for (const [kind, data] of [
  ['no samples', [new Float32Array(0)]],
  ['no channels', []],
] as const) {
  test(`a file with ${kind} reads back after create`, async () => {
    const store = newStore()
    const { id } = await store.create('A', { format: fmt, data: [...data] })
    const got = await store.get(id)
    assert.deepEqual(got!.audio.data, data)
    assert.deepEqual(got!.raw.data, data)
  })
}

test('save reports whether it wrote', async () => {
  const store = newStore()
  const rec = await store.create('A', mono(1))
  assert.equal(await store.save({ id: rec.id, audio: mono(2) }), true)
  await store.remove(rec.id)
  assert.equal(await store.save({ id: rec.id, audio: mono(3) }), false)
})

test('autosaver does not report a save that wrote nothing, and does not try it again', async () => {
  const events: string[] = []
  let saves = 0
  const saver = autosaver(async (_v: number) => (saves++, false), 10_000, timers, {
    failed: () => void events.push('failed'),
    saved: () => void events.push('saved'),
  })
  saver.schedule(1)
  await saver.flush()
  await saver.flush()
  assert.deepEqual(events, [])
  assert.equal(saves, 1)
  assert.equal(saver.pending, false)
})

const chunked = (backend = memoryBackend(), oneWriteBytes = 0) => {
  let n = 0
  return new Store(backend, () => `id-${++n}`, Date.now, undefined, { chunkFrames: 2, oneWriteBytes })
}

for (const step of ['chunk', 'metadata'] as const) {
  test(`a chunked create that fails on its ${step} leaves nothing`, async () => {
    const backend = memoryBackend()
    const error = new Error('full')
    const put = backend.raw.putChunk
    backend.raw.putChunk = async (id, generation, index, chunk) => {
      if (step === 'chunk' && index === 1) throw error
      await put(id, generation, index, chunk)
    }
    if (step === 'metadata') backend.change = () => Promise.reject(error)
    await assert.rejects(chunked(backend).create('A', mono(1, 2, 3, 4, 5)), (e) => e === error)
    assert.equal(await backend.meta.get('id-1'), undefined)
    for (const index of [0, 1, 2]) assert.equal(await backend.raw.chunk('id-1', 1, index), undefined)
  })
}

test('the one-write way never calls putChunk and makes one change', async () => {
  const backend = memoryBackend()
  const store = chunked(backend, 1e9)
  backend.samples.putChunk = backend.raw.putChunk = () => assert.fail('putChunk was called')
  const change = backend.change
  let changes = 0
  backend.change = (id, make) => {
    changes++
    return change(id, make)
  }
  const { id } = await store.create('A', mono(1, 2, 3))
  await store.save({ id, audio: mono(4, 5, 6) })
  assert.equal(changes, 2)
  assert.deepEqual(ch0((await store.get(id))!.audio), [4, 5, 6])
})

test('a save takes the audio it was called with', async () => {
  const store = chunked()
  const { id } = await store.create('A', mono(1))
  const data = [new Float32Array([2, 3, 4])]
  const audio: Audio = { format: fmt, data }
  const saving = store.save({ id, audio })
  data[0] = new Float32Array([9])
  await saving
  assert.deepEqual(ch0((await store.get(id))!.audio), [2, 3, 4])
})

test('the one-write way cuts its chunks before the change, not in the task that writes them', async () => {
  const backend = memoryBackend()
  const change = backend.change
  const cut: boolean[] = []
  backend.change = (id, make) =>
    change(id, (stored) => {
      const changes = make(stored)
      cut.push(Array.isArray(changes.rawChunks ?? changes.samplesChunks))
      return changes
    })
  const store = chunked(backend, 1e9)
  const { id } = await store.create('A', mono(1, 2, 3))
  await store.save({ id, audio: mono(4, 5, 6) })
  assert.deepEqual(cut, [true, true])
})
