import type { DomainCodec } from '../application/audio-codec.ts'
import type { AbortSignalLike, ChainRunner, ConformRunner, MixRunner, MultiRunner } from '../application/ports.ts'
import type { Audio } from '../domain/audio.ts'
import { processChain } from '../domain/dsp.ts'
import { processMulti } from '../domain/multi.ts'
import { conformSource, runMix } from '../domain/multitrack.ts'
import { chainClient, type ChainPort } from './chain-protocol.ts'
import { encodeDomain } from './domain-encode.ts'
import { offlineConvolve } from './offline-convolve.ts'

const noWorker = () => typeof Worker === 'undefined'

/**
 * Runs effect chains and multitrack effects one at a time in a module worker, with convolution done on the page. The
 * worker is made on the first run and kept for the next; aborting a run terminates it, and the next run makes a new
 * one. `runMix` mixes a session down, `runConform` resamples a file and `encode` encodes a FLAC or MP3 file on the
 * same worker, and aborting any of them terminates the worker too. Without Worker they all run on the page.
 */
export function workerRunners(url: URL = new URL('./chain-worker.js', import.meta.url)): {
  runChain: ChainRunner
  runMulti: MultiRunner
  runMix: MixRunner
  runConform: ConformRunner
  encode: (audio: Audio, codec: DomainCodec, signal?: AbortSignalLike) => Promise<Uint8Array>
} {
  const client = chainClient((crash) => {
    const worker = new Worker(url, { type: 'module' })
    worker.onerror = (e) => {
      e.preventDefault()
      crash(e.message || 'The effect worker failed.')
    }
    return { port: worker as unknown as ChainPort, stop: () => worker.terminate() }
  }, offlineConvolve)
  return {
    runChain: (data, sampleRate, steps, signal, onProgress) =>
      noWorker()
        ? processChain(data, sampleRate, steps, offlineConvolve, Math.random, onProgress)
        : client({ data, sampleRate, steps }, signal, onProgress),
    runMulti: async (inputs, sampleRate, step, signal) =>
      noWorker()
        ? processMulti(inputs, sampleRate, step)
        : client.multi({ inputs: inputs.map((w) => [...w]), sampleRate, step }, signal),
    runMix: async (request, signal, onProgress) =>
      noWorker() ? runMix(request, onProgress) : client.mix(request, signal, onProgress),
    runConform: async (audio, sampleRate, signal, onProgress) => {
      if (!noWorker()) return client.conform(audio, sampleRate, signal, onProgress)
      const channels = conformSource(audio, sampleRate, onProgress)
      return channels === audio.data ? channels.map((c) => c.slice()) : channels
    },
    encode: async (audio, codec, signal) =>
      noWorker() ? encodeDomain(audio, codec) : client.encode(audio, codec, signal),
  }
}
