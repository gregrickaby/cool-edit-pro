// The messages between the page and the effect worker. The worker runs the chain; the page answers its convolve
// requests, since OfflineAudioContext only exists on the page. Every message names its job, so a late message from an
// earlier job can't be read as the current one's.

import { errorText } from '../domain/error-text.ts'
import type { DomainCodec } from '../application/audio-codec.ts'
import type { AbortSignalLike, ConformRunner, MixRunner } from '../application/ports.ts'
import type { Audio, Channels, SampleFormat } from '../domain/audio.ts'
import { processChain, type Convolver } from '../domain/dsp.ts'
import { encodeDomain } from './domain-encode.ts'
import { processMulti, type MultiStep } from '../domain/multi.ts'
import { conformSource, runMix, trimMixRequest, type MixRequest } from '../domain/multitrack.ts'
import type { EffectStep } from '../domain/settings.ts'

/** A worker, the worker's global scope, or a MessagePort. */
export interface ChainPort {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: { data: unknown }) => void) | null
}

export type ChainMessage =
  | {
      type: 'job'
      job: number
      data: Float32Array[]
      sampleRate: number
      steps: readonly EffectStep[]
      progress: boolean
    }
  | { type: 'multi'; job: number; inputs: Float32Array[][]; sampleRate: number; step: MultiStep }
  | { type: 'multiDone'; job: number; waves: Float32Array[][] }
  | { type: 'encode'; job: number; codec: DomainCodec; data: Float32Array[]; format: SampleFormat }
  | { type: 'encoded'; job: number; bytes: Uint8Array }
  | { type: 'mix'; job: number; request: MixRequest; progress: boolean }
  | { type: 'mixed'; job: number; audio: Audio }
  | { type: 'conform'; job: number; audio: Audio; sampleRate: number; progress: boolean }
  | { type: 'conformed'; job: number; channels: Channels }
  | { type: 'convolve'; job: number; id: number; samples: Float32Array; coeffs: Float32Array; latency: number }
  | { type: 'convolved'; id: number; samples: Float32Array }
  | { type: 'progress'; job: number; fraction: number }
  | { type: 'done'; job: number; channels: Float32Array[] }
  | { type: 'error'; job: number; message: string }

/** The worker posts progress at most this often, in ms (20 a second). */
export const PROGRESS_INTERVAL_MS = 50

/** Each distinct buffer of `channels` once, for a transfer list, which can't name a buffer twice. */
const buffers = (channels: readonly Float32Array[]): ArrayBuffer[] => [
  ...new Set(channels.map((c) => c.buffer as ArrayBuffer)),
]

export const abortError = (): DOMException => new DOMException('The effect was aborted.', 'AbortError')

/** Worker side: runs each job it receives and posts the result, proxying convolution to the page. */
export function serveChain(
  port: ChainPort,
  run: typeof processChain = processChain,
  now: () => number = Date.now,
  runMulti: typeof processMulti = processMulti,
): void {
  let next = 0
  const pending = new Map<number, (samples: Float32Array) => void>()
  // Posts a job's progress at most every PROGRESS_INTERVAL_MS, and with `always1` the final 1 whenever it comes.
  const progressPoster = (job: number, always1 = false) => {
    let last = -Infinity
    return (fraction: number) => {
      const t = now()
      if (t - last < PROGRESS_INTERVAL_MS && !(always1 && fraction === 1)) return
      last = t
      port.postMessage({ type: 'progress', job, fraction } satisfies ChainMessage)
    }
  }
  port.onmessage = ({ data }) => {
    const msg = data as ChainMessage
    if (msg.type === 'convolved') {
      pending.get(msg.id)?.(msg.samples)
      pending.delete(msg.id)
    } else if (msg.type === 'multi') {
      const { job } = msg
      try {
        const waves = runMulti(msg.inputs, msg.sampleRate, msg.step)
        port.postMessage({ type: 'multiDone', job, waves } satisfies ChainMessage, buffers(waves.flat()))
      } catch (e) {
        port.postMessage({ type: 'error', job, message: errorText(e) } satisfies ChainMessage)
      }
    } else if (msg.type === 'encode') {
      const { job } = msg
      try {
        const bytes = encodeDomain({ format: msg.format, data: msg.data }, msg.codec)
        port.postMessage({ type: 'encoded', job, bytes } satisfies ChainMessage, [bytes.buffer as ArrayBuffer])
      } catch (e) {
        port.postMessage({ type: 'error', job, message: errorText(e) } satisfies ChainMessage)
      }
    } else if (msg.type === 'mix') {
      const { job } = msg
      try {
        const audio = runMix(msg.request, msg.progress ? progressPoster(job, true) : undefined)
        port.postMessage({ type: 'mixed', job, audio } satisfies ChainMessage, buffers(audio.data))
      } catch (e) {
        port.postMessage({ type: 'error', job, message: errorText(e) } satisfies ChainMessage)
      }
    } else if (msg.type === 'conform') {
      const { job } = msg
      try {
        const onProgress = msg.progress ? progressPoster(job, true) : undefined
        const channels = conformSource(msg.audio, msg.sampleRate, onProgress)
        port.postMessage({ type: 'conformed', job, channels } satisfies ChainMessage, buffers(channels))
      } catch (e) {
        port.postMessage({ type: 'error', job, message: errorText(e) } satisfies ChainMessage)
      }
    } else if (msg.type === 'job') {
      const { job } = msg
      const convolve: Convolver = (samples, coeffs, latency) =>
        new Promise((resolve) => {
          const id = ++next
          pending.set(id, resolve)
          port.postMessage({ type: 'convolve', job, id, samples, coeffs, latency } satisfies ChainMessage)
        })
      const onProgress = msg.progress ? progressPoster(job) : undefined
      run(msg.data, msg.sampleRate, msg.steps, convolve, Math.random, onProgress).then(
        (channels) => port.postMessage({ type: 'done', job, channels } satisfies ChainMessage, buffers(channels)),
        (e: unknown) => port.postMessage({ type: 'error', job, message: errorText(e) } satisfies ChainMessage),
      )
    }
  }
}

/** A live worker: its port, and `stop` to terminate it. */
export interface ChainConnection {
  port: ChainPort
  stop(): void
}

export interface ChainJob {
  data: Channels
  sampleRate: number
  steps: readonly EffectStep[]
}

/** A multitrack job. Its input arrays are transferred to the worker, so the caller can't use them afterwards. */
export interface MultiJob {
  inputs: Float32Array[][]
  sampleRate: number
  step: MultiStep
}

/** What a job sends and the reply that ends it. */
interface Outgoing<T> {
  message(job: number): { message: ChainMessage; transfer: ArrayBuffer[] }
  result(msg: ChainMessage): { value: T } | undefined
}

/**
 * Page side: runs jobs one at a time on a worker from `connect`, made when the first job needs it and kept for the
 * next. It answers convolve requests with `convolve`. The input channels are sent as copies, so the caller's buffers
 * stay attached. Aborting the running job stops its worker, and the next job connects a new one; aborting a waiting
 * job only drops it. Both reject with an AbortError. `connect` gets a `crash` callback to call when the worker itself
 * fails: that rejects the running job and the next job connects a new worker; a crash from a worker already dropped
 * does nothing. Its `multi` runs a multitrack job on the same queue and worker, its `encode` encodes a FLAC or MP3
 * file there from a copy of the audio, its `mix` mixes a session down there from copies of the whole sources and
 * wet entries the range uses, and its `conform` resamples a copy of the audio there.
 */
export function chainClient(connect: (crash: (message: string) => void) => ChainConnection, convolve: Convolver) {
  let conn: ChainConnection | null = null
  let onCrash: ((message: string) => void) | null = null
  let jobs = 0
  let queue: Promise<unknown> = Promise.resolve()
  const drop = () => {
    conn?.stop()
    conn = null
  }
  const runOne = <T>(out: Outgoing<T>, signal?: AbortSignalLike, onProgress?: (fraction: number) => void): Promise<T> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError())
      const id = ++jobs
      const c = (conn ??= connect((message) => {
        if (conn !== c) return
        drop()
        onCrash?.(message)
      }))
      const { port } = c
      let settled = false
      const finish = (fn: () => void, stop: boolean) => {
        if (settled) return
        settled = true
        port.onmessage = null
        onCrash = null
        if (stop && conn === c) drop()
        fn()
      }
      signal?.addEventListener('abort', () => finish(() => reject(abortError()), true))
      onCrash = (message) => finish(() => reject(new Error(message)), false)
      port.onmessage = ({ data }) => {
        const msg = data as ChainMessage
        if (!('job' in msg) || msg.job !== id) return
        const done = out.result(msg)
        if (done) finish(() => resolve(done.value), false)
        else if (msg.type === 'error') finish(() => reject(new Error(msg.message)), false)
        else if (msg.type === 'progress') onProgress?.(msg.fraction)
        else if (msg.type === 'convolve')
          convolve(msg.samples, msg.coeffs, msg.latency).then(
            (samples) => {
              if (!settled) port.postMessage({ type: 'convolved', id: msg.id, samples } satisfies ChainMessage)
              return undefined
            },
            (e: unknown) => finish(() => reject(e), true),
          )
      }
      const { message, transfer } = out.message(id)
      port.postMessage(message, transfer)
    })
  const enqueue = <T>(out: Outgoing<T>, signal?: AbortSignalLike, onProgress?: (fraction: number) => void) => {
    const run = queue.then(() => runOne(out, signal, onProgress))
    queue = run.catch(() => undefined)
    if (!signal) return run
    return new Promise<T>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(abortError()))
      run.then(resolve, reject)
    })
  }
  const chain = (job: ChainJob, signal?: AbortSignalLike, onProgress?: (fraction: number) => void) =>
    enqueue<Float32Array[]>(
      {
        message: (id) => {
          const data = job.data.map((ch) => Float32Array.from(ch))
          const message: ChainMessage = {
            type: 'job',
            job: id,
            data,
            sampleRate: job.sampleRate,
            steps: job.steps,
            progress: !!onProgress,
          }
          return { message, transfer: buffers(data) }
        },
        result: (msg) => (msg.type === 'done' ? { value: msg.channels } : undefined),
      },
      signal,
      onProgress,
    )
  const multi = (job: MultiJob, signal?: AbortSignalLike) =>
    enqueue<Float32Array[][]>(
      {
        message: (id) => ({
          message: { type: 'multi', job: id, inputs: job.inputs, sampleRate: job.sampleRate, step: job.step },
          transfer: buffers(job.inputs.flat()),
        }),
        result: (msg) => (msg.type === 'multiDone' ? { value: msg.waves } : undefined),
      },
      signal,
    )
  const encode = (audio: Audio, codec: DomainCodec, signal?: AbortSignalLike) =>
    enqueue<Uint8Array>(
      {
        message: (id) => {
          const data = audio.data.map((ch) => Float32Array.from(ch))
          return { message: { type: 'encode', job: id, codec, data, format: audio.format }, transfer: buffers(data) }
        },
        result: (msg) => (msg.type === 'encoded' ? { value: msg.bytes } : undefined),
      },
      signal,
    )
  const mix: MixRunner = (request, signal, onProgress) =>
    enqueue<Audio>(
      {
        message: (id) => {
          const sent = trimMixRequest(request)
          const copies = new Map<Float32Array, Float32Array>()
          const copy = (channels: Channels) =>
            channels.map((c) => {
              let out = copies.get(c)
              if (!out) copies.set(c, (out = Float32Array.from(c)))
              return out
            })
          const sources = new Map(Array.from(sent.sources, ([key, c]) => [key, copy(c)]))
          const wet = new Map(Array.from(sent.wet ?? [], ([track, c]) => [track, copy(c)]))
          return {
            message: { type: 'mix', job: id, request: { ...sent, sources, wet }, progress: !!onProgress },
            transfer: buffers([...copies.values()]),
          }
        },
        result: (msg) => (msg.type === 'mixed' ? { value: msg.audio } : undefined),
      },
      signal,
      onProgress,
    )
  const conform: ConformRunner = (audio, sampleRate, signal, onProgress) =>
    enqueue<Channels>(
      {
        message: (id) => {
          const data = audio.data.map((ch) => ch.slice())
          return {
            message: {
              type: 'conform',
              job: id,
              audio: { format: audio.format, data },
              sampleRate,
              progress: !!onProgress,
            },
            transfer: buffers(data),
          }
        },
        result: (msg) => (msg.type === 'conformed' ? { value: msg.channels } : undefined),
      },
      signal,
      onProgress,
    )
  return Object.assign(chain, { multi, encode, mix, conform })
}
