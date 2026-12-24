import { test as nodeTest, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { abortable } from '../../src/application/ports.ts'
import { processChain, type Convolver } from '../../src/domain/dsp.ts'
import { fftCurve, type EffectStep } from '../../src/domain/settings.ts'
import { processMulti, type MultiStep } from '../../src/domain/multi.ts'
import { encodeFlac } from '../../src/domain/flac.ts'
import { encodeMp3File } from '../../src/domain/mp3.ts'
import type { Audio } from '../../src/domain/audio.ts'
import { createBlock, createSession } from '../../src/domain/multitrack.ts'
import { bandSplitterDefaults } from '../../src/domain/effects/band-splitter.ts'
import { stretchDefaults } from '../../src/domain/effects/stretch.ts'
import { envelopeFollowerDefaults } from '../../src/domain/effects/envelope-follower.ts'
import {
  chainClient,
  serveChain,
  type ChainConnection,
  type ChainPort,
} from '../../src/infrastructure/chain-protocol.ts'

// A job that never settles fails its test, where the open ports would otherwise hang the run. The whole file runs in about 2 s.
const TIMEOUT_MS = 10_000
const test = (name: string, fn: () => Promise<void> | void) => {
  void nodeTest(name, { timeout: TIMEOUT_MS }, fn)
}
const open = new Set<() => void>()
afterEach(() => {
  for (const close of open) close()
  open.clear()
})

const fft: EffectStep = { effect: 'fft-filter', params: fftCurve }

function channel() {
  const { port1, port2 } = new MessageChannel()
  const close = () => {
    port1.close()
    port2.close()
  }
  open.add(close)
  return { page: port1 as unknown as ChainPort, worker: port2 as unknown as ChainPort, close }
}

const direct: Convolver = async (samples, coeffs, latency) => {
  const out = new Float32Array(samples.length)
  for (let n = 0; n < samples.length; n++) {
    let acc = 0
    for (let k = 0; k < coeffs.length; k++) {
      const i = n + latency - k
      if (i >= 0 && i < samples.length) acc += samples[i] * coeffs[k]
    }
    out[n] = acc
  }
  return out
}

// A client whose every connection is a fresh MessageChannel served by `serve`, counting connects and stops.
function client(convolve: Convolver, serve: (port: ChainPort) => void = (p) => serveChain(p)) {
  const counts = { connects: 0, stops: 0 }
  const closers: (() => void)[] = []
  const crashes: ((message: string) => void)[] = []
  const run = chainClient((crash): ChainConnection => {
    counts.connects++
    crashes.push(crash)
    const { page, worker, close } = channel()
    closers.push(close)
    serve(worker)
    return { port: page, stop: () => (counts.stops++, close()) }
  }, convolve)
  return { run, counts, crashes, close: () => closers.forEach((c) => c()) }
}

const job = (steps: EffectStep[], data = [new Float32Array(64)]) => ({ data, sampleRate: 48000, steps })

test('a job runs in the worker with convolution proxied to the page, and keeps the input attached', async () => {
  const input = [Float32Array.from({ length: 64 }, (_, i) => Math.sin(i / 3))]
  let convolves = 0
  const c = client((s, k, l) => (convolves++, direct(s, k, l)))
  const out = await c.run(job([fft], input))
  const expected = await processChain(input, 48000, [fft], direct)
  assert.equal(convolves, 1)
  assert.equal(input[0].length, 64)
  assert.deepEqual(Array.from(out[0]), Array.from(expected[0]))
  c.close()
})

test('a Stretch step start frame reaches the worker', async () => {
  let seen: readonly EffectStep[] = []
  const c = client(direct, (p) =>
    serveChain(p, async (data, sr, steps, conv) => ((seen = steps), processChain(data, sr, steps, conv))),
  )
  const step: EffectStep = { effect: 'stretch', params: structuredClone(stretchDefaults), startFrame: 4000 }
  await c.run(job([step]))
  assert.deepEqual(seen, [step])
  c.close()
})

test('the worker is kept between runs', async () => {
  const c = client(direct)
  await c.run(job([fft]))
  await c.run(job([fft]))
  assert.deepEqual(c.counts, { connects: 1, stops: 0 })
  c.close()
})

test('an error in the worker rejects with its message, and the worker is kept', async () => {
  const c = client(direct, (p) =>
    serveChain(p, async () => {
      throw new Error('boom')
    }),
  )
  await assert.rejects(c.run(job([])), /boom/)
  await assert.rejects(c.run(job([])), /boom/)
  assert.deepEqual(c.counts, { connects: 1, stops: 0 })
  c.close()
})

// A client whose first connection's jobs never resolve. `reading` settles when that worker starts its job.
function crashClient() {
  let connections = 0
  let started: (() => void) | undefined
  const reading = new Promise<void>((resolve) => (started = resolve))
  const state = { read: false }
  const c = client(direct, (p) => {
    const hangs = ++connections === 1
    serveChain(p, (data) => {
      if (!hangs) return Promise.resolve(data.map((d) => d))
      state.read = true
      started?.()
      return new Promise<never>(() => {})
    })
  })
  return { ...c, reading, state }
}

// Runs up to 10 microtask turns, too few for a message to be delivered.
async function microtasksUntil(done: () => boolean) {
  for (let turn = 0; turn < 10 && !done(); turn++) await Promise.resolve()
  assert.ok(done())
}

test('a crashed worker rejects the running job and the next job gets a new worker', async () => {
  const c = crashClient()
  const first = c.run(job([]))
  await c.reading
  c.crashes[0]('worker died')
  await assert.rejects(first, /worker died/)
  await c.run(job([]))
  assert.equal(c.counts.connects, 2)
  c.close()
})

test('a worker that crashes before it reads the job rejects it, and the next job gets a new worker', async () => {
  const c = crashClient()
  const first = c.run(job([]))
  await microtasksUntil(() => c.crashes.length > 0)
  c.crashes[0]('worker died')
  assert.equal(c.state.read, false)
  await assert.rejects(first, /worker died/)
  await c.run(job([]))
  assert.equal(c.counts.connects, 2)
  c.close()
})

test('a crash with no job running gets the next job a new worker', async () => {
  const c = client(direct)
  await c.run(job([]))
  c.crashes[0]('worker died')
  await c.run(job([]))
  assert.equal(c.counts.connects, 2)
  c.close()
})

test('a crash rejects only the running job, and the waiting one runs on a new worker', async () => {
  const c = crashClient()
  const first = c.run(job([]))
  const second = c.run(job([]))
  const settled = Promise.all([assert.rejects(first, /worker died/), second])
  await c.reading
  c.crashes[0]('worker died')
  await settled
  assert.equal(c.counts.connects, 2)
  c.close()
})

test('a crash from a dropped worker leaves the running job alone', async () => {
  const c = crashClient()
  const abort = abortable()
  const first = c.run(job([]), abort.signal)
  const second = c.run(job([]))
  const settled = Promise.all([assert.rejects(first, { name: 'AbortError' }), second])
  await c.reading
  abort.abort()
  await microtasksUntil(() => c.counts.connects === 2)
  c.crashes[0]('late crash')
  await settled
  c.close()
})

test('progress is posted only when asked for, at most every 50 ms', async () => {
  let t = 0
  const c = client(direct, (p) =>
    serveChain(
      p,
      async (data, _sr, _steps, _conv, _rand, onProgress) => {
        for (const f of [0.1, 0.2, 0.3]) {
          onProgress?.(f)
          t += 30
        }
        return data.map((d) => Float32Array.from(d))
      },
      () => t,
    ),
  )
  const seen: number[] = []
  await c.run(job([]), undefined, (f) => seen.push(f))
  assert.deepEqual(seen, [0.1, 0.3])
  c.close()
})

test('aborting the running job stops its worker, and the next job runs on a new one', async () => {
  const abort = abortable()
  const c = client((s, k, l) => {
    if (!abort.signal.aborted) {
      abort.abort()
      return new Promise(() => {})
    }
    return direct(s, k, l)
  })
  const first = c.run(job([fft]), abort.signal)
  const second = c.run(job([fft]))
  await assert.rejects(first, (e: Error) => e.name === 'AbortError')
  const out = await second
  assert.equal(out[0].length, 64)
  assert.deepEqual(c.counts, { connects: 2, stops: 1 })
  c.close()
})

test('overlapping jobs each get their own result', async () => {
  const c = client(direct)
  const a = [Float32Array.from({ length: 64 }, (_, i) => Math.sin(i / 3))]
  const b = [Float32Array.from({ length: 64 }, (_, i) => Math.cos(i / 5))]
  const [outA, outB] = await Promise.all([c.run(job([fft], a)), c.run(job([fft], b))])
  assert.deepEqual(Array.from(outA[0]), Array.from((await processChain(a, 48000, [fft], direct))[0]))
  assert.deepEqual(Array.from(outB[0]), Array.from((await processChain(b, 48000, [fft], direct))[0]))
  assert.equal(c.counts.connects, 1)
  c.close()
})

test('aborting a waiting job drops it without stopping the running one', async () => {
  const c = client(direct)
  const abort = abortable()
  const first = c.run(job([fft]))
  const second = c.run(job([fft]), abort.signal)
  abort.abort()
  await assert.rejects(second, (e: Error) => e.name === 'AbortError')
  assert.equal((await first)[0].length, 64)
  assert.deepEqual(c.counts, { connects: 1, stops: 0 })
  c.close()
})

test('an already aborted signal rejects without connecting', async () => {
  const c = client(direct)
  const abort = abortable()
  abort.abort()
  await assert.rejects(c.run(job([]), abort.signal), (e: Error) => e.name === 'AbortError')
  assert.equal(c.counts.connects, 0)
})

const bander: MultiStep = { effect: 'band-splitter', params: bandSplitterDefaults }
const wave = () => [Float32Array.from({ length: 256 }, (_, i) => Math.sin(i / 5))]

test('a multitrack job runs in the worker and returns every output wave', async () => {
  const c = client(direct)
  const expected = processMulti([wave()], 48000, bander)
  const out = await c.run.multi({ inputs: [wave()], sampleRate: 48000, step: bander })
  assert.equal(out.length, 3)
  assert.deepEqual(
    out.map((w) => w.map((ch) => Array.from(ch))),
    expected.map((w) => w.map((ch) => Array.from(ch))),
  )
  c.close()
})

test('multitrack and chain jobs share one worker', async () => {
  const c = client(direct)
  await c.run(job([fft]))
  await c.run.multi({ inputs: [wave()], sampleRate: 48000, step: bander })
  await c.run(job([fft]))
  assert.deepEqual(c.counts, { connects: 1, stops: 0 })
  c.close()
})

test('a multitrack error rejects with its message', async () => {
  const c = client(direct)
  const step: MultiStep = { effect: 'vocoder', params: {} as never }
  await assert.rejects(c.run.multi({ inputs: [wave()], sampleRate: 48000, step }), /2 input/)
  c.close()
})

test('an aborted multitrack job rejects with an AbortError', async () => {
  const c = client(direct)
  const { signal, abort } = abortable()
  const run = c.run.multi({ inputs: [wave()], sampleRate: 48000, step: bander }, signal)
  abort()
  await assert.rejects(run, { name: 'AbortError' })
  c.close()
})

test('a job can name the same input arrays twice', async () => {
  const c = client(direct)
  const step: MultiStep = { effect: 'envelope-follower', params: envelopeFollowerDefaults }
  const w = wave()
  const out = await c.run.multi({ inputs: [w, w], sampleRate: 48000, step })
  assert.equal(out[0][0].length, 256)
  c.close()
})

test('a FLAC job encodes in the worker and keeps the input attached', async () => {
  const c = client(direct)
  const audio: Audio = { format: { sampleRate: 44100, bits: 16, channels: 2 }, data: [wave()[0], wave()[0]] }
  const bytes = await c.run.encode(audio, 'flac')
  assert.deepEqual(Array.from(bytes), Array.from(encodeFlac(audio)))
  assert.equal(audio.data[0].length, 256)
  c.close()
})

test('an MP3 job encodes in the worker and keeps the input attached', async () => {
  const c = client(direct)
  const audio: Audio = { format: { sampleRate: 22050, bits: 16, channels: 2 }, data: [wave()[0], wave()[0]] }
  const bytes = await c.run.encode(audio, 'mp3')
  assert.deepEqual(Array.from(bytes), Array.from(encodeMp3File(audio)))
  assert.equal(audio.data[0].length, 256)
  c.close()
})

test('FLAC and chain jobs share one worker', async () => {
  const c = client(direct)
  await c.run(job([fft]))
  await c.run.encode({ format: { sampleRate: 48000, bits: 32, channels: 1 }, data: wave() }, 'flac')
  assert.deepEqual(c.counts, { connects: 1, stops: 0 })
  c.close()
})

test('aborting a running encode stops its worker, and the next job runs on a new one', async () => {
  let first = true
  const c = client(direct, (p) => {
    if (first) first = false
    else serveChain(p)
  })
  const { signal, abort } = abortable()
  const audio: Audio = { format: { sampleRate: 44100, bits: 16, channels: 1 }, data: wave() }
  const run = c.run.encode(audio, 'mp3', signal)
  await new Promise((r) => setTimeout(r, 0))
  abort()
  await assert.rejects(run, { name: 'AbortError' })
  assert.deepEqual(Array.from(await c.run.encode(audio, 'flac')), Array.from(encodeFlac(audio)))
  assert.deepEqual(c.counts, { connects: 2, stops: 1 })
  c.close()
})

test('a FLAC error rejects with its message', async () => {
  const c = client(direct)
  await assert.rejects(
    c.run.encode({ format: { sampleRate: 0, bits: 16, channels: 1 }, data: wave() }, 'flac'),
    /sample rate/,
  )
  c.close()
})

test('a mix posts its last progress inside the throttle interval', async () => {
  const c = client(direct, (p) => serveChain(p, processChain, () => 0))
  const session = createSession(48000, 32, 1)
  session.tracks[0].blocks.push(createBlock('a', 0, 200000))
  const sources = new Map([['a', [new Float32Array(200000)]]])
  const seen: number[] = []
  await c.run.mix({ session, sources, start: 0, frames: 200000 }, undefined, (f) => seen.push(f))
  assert.deepEqual(seen, [65536 / 200000, 1])
  c.close()
})

test('a mix sends an array that two sources share only once', async () => {
  let sent: ReadonlyMap<string, readonly Float32Array[]> = new Map()
  const c = client(direct, (p) => {
    serveChain(p)
    const serve = p.onmessage!
    p.onmessage = (e) => {
      sent = (e.data as { request: { sources: typeof sent } }).request.sources
      serve(e)
    }
  })
  const session = createSession(48000, 32, 1)
  session.tracks[0].blocks.push(createBlock('a', 0, 4), createBlock('b', 4, 4))
  const shared = Float32Array.of(1, 2, 3, 4)
  const sources = new Map([
    ['a', [shared]],
    ['b', [shared, shared]],
  ])
  await c.run.mix({ session, sources, start: 0, frames: 8 })
  assert.equal(sent.get('a')![0], sent.get('b')![0])
  assert.equal(sent.get('b')![0], sent.get('b')![1])
  assert.equal(shared.length, 4)
  c.close()
})
