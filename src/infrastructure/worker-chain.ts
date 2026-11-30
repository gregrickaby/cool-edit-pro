import type { ChainRunner, MultiRunner } from '../application/ports.ts'
import type { Audio } from '../domain/audio.ts'
import { encodeFlac } from '../domain/flac.ts'
import { processChain } from '../domain/dsp.ts'
import { processMulti } from '../domain/multi.ts'
import { chainClient, type ChainPort } from './chain-protocol.ts'
import { offlineConvolve } from './offline-convolve.ts'

const noWorker = () => typeof Worker === 'undefined'

/**
 * Runs effect chains and multitrack effects one at a time in a module worker, with convolution done on the page. The
 * worker is made on the first run and kept for the next; aborting a run terminates it, and the next run makes a new
 * one. `encodeFlac` encodes a FLAC file on the same worker. Without Worker they all run on the page.
 */
export function workerRunners(url: URL = new URL('./chain-worker.js', import.meta.url)): {
  runChain: ChainRunner
  runMulti: MultiRunner
  encodeFlac: (audio: Audio) => Promise<Uint8Array>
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
    encodeFlac: async (audio) => (noWorker() ? encodeFlac(audio) : client.flac(audio)),
  }
}
