import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abortable } from '../../src/application/ports.ts'
import { processChain, type Convolver } from '../../src/domain/dsp.ts'
import type { Audio, Channels } from '../../src/domain/audio.ts'
import { conformSource } from '../../src/domain/multitrack.ts'
import {
  chainClient,
  serveChain,
  type ChainConnection,
  type ChainPort,
} from '../../src/infrastructure/chain-protocol.ts'

const RATE = 48000

const noConvolve: Convolver = async () => {
  throw new Error('a conversion does not convolve')
}

// A client served over real MessageChannels, so every message is cloned or transferred as with a worker. The first
// `deaf` connections take messages and never answer. `posted` resolves when the first message goes out.
function client(deaf = 0) {
  const counts = { connects: 0, stops: 0 }
  const closers: (() => void)[] = []
  let arrived!: () => void
  const posted = new Promise<void>((resolve) => (arrived = resolve))
  let t = 0
  const run = chainClient((): ChainConnection => {
    const { port1, port2 } = new MessageChannel()
    const close = () => {
      port1.close()
      port2.close()
    }
    closers.push(close)
    // Each reading of the clock is 1000 ms on, so the progress throttle lets every report through.
    if (++counts.connects > deaf) serveChain(port2 as unknown as ChainPort, processChain, () => (t += 1000))
    const send = port1.postMessage.bind(port1)
    port1.postMessage = ((message: unknown, transfer: ArrayBuffer[]) => {
      send(message, transfer)
      arrived()
    }) as typeof port1.postMessage
    const stop = () => {
      counts.stops++
      close()
    }
    return { port: port1 as unknown as ChainPort, stop }
  }, noConvolve)
  return { run, counts, posted, close: () => closers.forEach((c) => c()) }
}

// A mix of two sines, different in each channel.
const audio = (sampleRate: number, channels: 1 | 2, frames: number): Audio => ({
  format: { sampleRate, bits: 32, channels },
  data: Array.from({ length: channels }, (_channel, c) =>
    Float32Array.from(
      { length: frames },
      (_, i) => Math.sin(i * (0.031 + c * 0.016)) * 0.5 + Math.sin(i * (0.21 + c * 0.07)) * 0.25,
    ),
  ),
})

const bytes = (c: Float32Array) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)

function sameChannels(actual: Channels, expected: Channels) {
  assert.equal(actual.length, expected.length)
  expected.forEach((channel, i) => {
    assert.ok(actual[i] instanceof Float32Array)
    assert.equal(actual[i].length, channel.length)
    assert.ok(bytes(actual[i]).equals(bytes(channel)), `channel ${i} differs`)
  })
}

for (const [from, channels] of [
  [44100, 2],
  [44100, 1],
  [96000, 2],
] as const) {
  const name = channels === 1 ? 'mono' : 'stereo'
  test(`a ${from} Hz ${name} conversion in the worker matches conformSource sample for sample`, async () => {
    const input = audio(from, channels, 5000)
    const expected = conformSource(input, RATE)
    const c = client()
    try {
      sameChannels(await c.run.conform(input, RATE), expected)
    } finally {
      c.close()
    }
  })
}

test('a conversion leaves the input arrays attached and unchanged', async () => {
  const input = audio(44100, 2, 5000)
  const before = input.data.map((ch) => ch.slice())
  const c = client()
  try {
    await c.run.conform(input, RATE)
  } finally {
    c.close()
  }
  sameChannels(input.data, before)
})

test('conversion progress never falls, starts below 1 and ends at exactly 1', async () => {
  const seen: number[] = []
  const c = client()
  try {
    await c.run.conform(audio(44100, 2, 20000), RATE, undefined, (fraction: number) => seen.push(fraction))
  } finally {
    c.close()
  }
  assert.ok(seen.length >= 2, `${seen.length} progress reports`)
  assert.ok(seen.every((x) => x > 0 && x <= 1))
  assert.ok(seen.every((x, i) => i === 0 || x >= seen[i - 1]))
  assert.ok(seen[0] < 1)
  assert.equal(seen.at(-1), 1)
})

for (const frames of [0, 1]) {
  test(`a file of ${frames} samples converts to what conformSource gives`, async () => {
    const input = audio(44100, 2, frames)
    const expected = conformSource(input, RATE)
    const c = client()
    try {
      sameChannels(await c.run.conform(input, RATE), expected)
    } finally {
      c.close()
    }
  })
}

test('aborting a running conversion stops the worker, and the next one runs on a new worker', async () => {
  const input = audio(44100, 2, 5000)
  const c = client(1)
  try {
    const { signal, abort } = abortable()
    const running = c.run.conform(input, RATE, signal)
    await Promise.race([c.posted, running])
    abort()
    await assert.rejects(running, { name: 'AbortError' })
    assert.equal(c.counts.stops, 1)
    sameChannels(await c.run.conform(input, RATE), conformSource(input, RATE))
    assert.equal(c.counts.connects, 2)
  } finally {
    c.close()
  }
})

test('a conversion that throws in the worker rejects with its message', async () => {
  const input = audio(44100, 1, 1000)
  // A negative rate gives a negative output length, which no array can have.
  const rate = -RATE
  let message = ''
  assert.throws(
    () => conformSource(input, rate),
    (e: Error) => {
      message = e.message
      return e instanceof RangeError
    },
  )
  const c = client()
  try {
    await assert.rejects(async () => c.run.conform(input, rate), { name: 'Error', message })
  } finally {
    c.close()
  }
})
