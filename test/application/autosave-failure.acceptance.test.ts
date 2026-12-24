import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { processChain } from '../../src/domain/dsp.ts'
import { Multitrack } from '../../src/application/multitrack.ts'
import { MultitrackStore } from '../../src/application/multitrack-store.ts'
import type { AudioFiles } from '../../src/application/ports.ts'
import { Session, type SessionDeps } from '../../src/application/session.ts'
import { Store, autosaver } from '../../src/application/store.ts'
import { memoryBackend, memoryMultitrackBackend } from '../../src/infrastructure/store.ts'

const fmt: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...n: number[]): Audio => ({ format: fmt, data: [new Float32Array(n)] })
const full = () => new DOMException('full', 'QuotaExceededError')

/** Timers that run only when the test fires them. */
function handTimers() {
  const waiting = new Map<number, () => void>()
  let n = 0
  return {
    set: (fn: () => void) => {
      waiting.set(++n, fn)
      return n
    },
    clear: (handle: unknown) => void waiting.delete(handle as number),
    fire() {
      const due = [...waiting.values()]
      waiting.clear()
      for (const fn of due) fn()
    },
  }
}

/** Lets every promise already under way finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

/** A save that stays running until the test resolves or rejects it, one entry per call. */
function heldSave() {
  const calls: { resolve: () => void; reject: (e: unknown) => void }[] = []
  const save = (_value: number) => new Promise<void>((resolve, reject) => void calls.push({ resolve, reject }))
  return { save, calls }
}

test('a failed timer save reports the error once and leaves the value pending', async () => {
  const timers = handTimers()
  const error = full()
  const failures: { error: unknown; pending: boolean }[] = []
  let saves = 0
  const saver: ReturnType<typeof autosaver<number>> = autosaver(
    async (_value: number) => {
      saves++
      throw error
    },
    800,
    timers,
    { failed: (e: unknown) => void failures.push({ error: e, pending: saver.pending }) },
  )
  saver.schedule(1)
  timers.fire()
  await settle()
  assert.equal(saves, 1)
  assert.deepEqual(failures, [{ error, pending: true }])
  assert.equal(saver.pending, true)
})

test('a failed flush rejects and reports the failure, and the retry that works reports the save', async () => {
  const events: string[] = []
  let broken = true
  const saver = autosaver(
    async (_value: number) => {
      if (broken) throw full()
    },
    800,
    handTimers(),
    { failed: () => void events.push('failed'), saved: () => void events.push('saved') },
  )
  saver.schedule(1)
  await assert.rejects(saver.flush(), { name: 'QuotaExceededError' })
  assert.deepEqual(events, ['failed'])
  broken = false
  await saver.flush()
  assert.deepEqual(events, ['failed', 'saved'])
  assert.equal(saver.pending, false)
})

test('a failed save that a newer save has overtaken is not reported', async () => {
  const { save, calls } = heldSave()
  const events: string[] = []
  const saver = autosaver(save, 800, handTimers(), {
    failed: () => void events.push('failed'),
    saved: () => void events.push('saved'),
  })
  saver.schedule(1)
  const first = assert.rejects(saver.flush())
  await settle()
  saver.schedule(2)
  const second = saver.flush()
  calls[0].reject(full())
  await first
  await settle()
  calls[1].resolve()
  await second
  assert.deepEqual(events, ['saved'])
  assert.equal(saver.pending, false)
})

test('a save that fails after its file is removed is not reported and leaves nothing pending', async () => {
  const { save, calls } = heldSave()
  let failures = 0
  const saver = autosaver(save, 800, handTimers(), { failed: () => void failures++ })
  saver.schedule(1)
  const first = assert.rejects(saver.flush())
  await settle()
  calls[0].reject(full())
  await first
  assert.equal(failures, 1)

  const retry = saver.flush().catch(() => undefined)
  await settle()
  const cancelled = saver.cancel()
  calls[1].reject(full())
  await Promise.all([retry, cancelled])
  assert.equal(failures, 1)
  assert.equal(saver.pending, false)
})

test('a failed multitrack save is retried by the next flush, with its wave source', async () => {
  const backend = memoryMultitrackBackend()
  const put = backend.sources.put.bind(backend.sources)
  let writes = 0
  backend.sources.put = async (key, value) => {
    if (++writes === 1) throw full()
    await put(key, value)
  }
  const store = new MultitrackStore(backend)
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(0.25, 0.5))
  let failures = 0
  const saver = autosaver((v: Multitrack) => store.save(v), 800, handTimers(), { failed: () => void failures++ })
  saver.schedule(m)
  await assert.rejects(saver.flush(), { name: 'QuotaExceededError' })
  assert.equal(failures, 1)
  assert.equal(saver.pending, true)
  await saver.flush()
  assert.equal(saver.pending, false)

  const loaded = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(loaded), true)
  assert.deepEqual(loaded.session, m.session)
  assert.equal(loaded.sourceName('a'), 'Take 1')
  assert.deepEqual(loaded.sourceChannels('a'), m.sourceChannels('a'))
})

/** A session with one open file whose every autosave fails. */
async function fullSession(extra: Partial<SessionDeps> = {}) {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  store.save = async () => {
    throw full()
  }
  const downloads: { name: string; samples: number[] }[] = []
  const files: AudioFiles = {
    decode: async () => mono(),
    download: (name, a) => void downloads.push({ name, samples: Array.from(a.data[0]) }),
  }
  const session = new Session({
    store,
    files,
    runChain: (data, sampleRate, steps) => processChain(data, sampleRate, steps, async (samples) => samples),
    timers: handTimers(),
    clock: () => 0,
    defaultFormat: fmt,
    ...extra,
  })
  const { id } = await session.create('A', mono(0.25, 0.5, 0.75))
  session.editor.select(0, 1)
  session.editor.delete()
  return { session, id, downloads }
}

test('the open file can still be saved and exported while its autosave fails', async () => {
  const { session, id, downloads } = await fullSession()
  const saved = await session.savedAudio(id)
  assert.equal(saved?.name, 'A')
  assert.deepEqual(Array.from(saved?.audio.data[0] ?? []), [0.5, 0.75])
  await session.exportFile(id, false)
  await session.exportFile(id, true)
  assert.deepEqual(downloads, [
    { name: 'A.wav', samples: [0.5, 0.75] },
    { name: 'A-raw.wav', samples: [0.25, 0.5, 0.75] },
  ])
  assert.equal(session.savePending, true)
})

test('the session passes a failed autosave on to its listener', async () => {
  const names: string[] = []
  const { session } = await fullSession({
    onAutosave: { failed: (e: unknown) => void names.push((e as Error).name) },
  })
  await assert.rejects(session.flush())
  assert.deepEqual(names, ['QuotaExceededError'])
})
