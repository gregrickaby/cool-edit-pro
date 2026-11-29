import { test } from 'node:test'
import assert from 'node:assert/strict'

interface Port {
  onmessage: ((e: { data: unknown }) => void) | null
  sent: unknown[]
  postMessage(m: unknown): void
}
interface Processor {
  port: Port
  process(inputs: Float32Array[][]): boolean
}

let Recorder: new (options: unknown) => Processor
Object.assign(globalThis, {
  AudioWorkletProcessor: class {
    port: Port = {
      onmessage: null,
      sent: [],
      postMessage(m) {
        this.sent.push(m)
      },
    }
  },
  registerProcessor: (_name: string, ctor: typeof Recorder) => (Recorder = ctor),
})
await import('../../src/infrastructure/recorder-worklet.ts')

test('the recorder confirms stop after the last block it recorded, so the take can wait for every block', () => {
  const r = new Recorder({ processorOptions: { channels: 1 } })
  r.port.onmessage!({ data: 'start' })
  r.process([[new Float32Array([0.5, -0.25])]])
  r.port.onmessage!({ data: { stop: 3 } })
  r.process([[new Float32Array([0.75])]])
  const sent = r.port.sent as { peaks?: number[]; samples?: Float32Array[]; stopped?: number }[]
  assert.deepEqual(sent[0].peaks, [0.5])
  assert.deepEqual(Array.from(sent[0].samples![0]), [0.5, -0.25])
  assert.deepEqual(sent[1], { stopped: 3 })
  assert.equal(sent[2].samples, undefined)
})
