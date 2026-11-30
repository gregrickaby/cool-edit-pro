import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import type { Audio, Bits } from '../../src/domain/audio.ts'
import { encodeFlac } from '../../src/domain/flac.ts'
import { decodeWav } from '../../src/infrastructure/wav.ts'
import { decodeFlac } from './flac-decode.ts'

const STEP_24 = 1 / 8388608

function audio(sampleRate: number, bits: Bits, data: Float32Array[]): Audio {
  return { format: { sampleRate, bits, channels: data.length as 1 | 2 }, data }
}

/** Deterministic uniform noise in [-1, 1), so failures reproduce. */
function noise(length: number, seed = 1): Float32Array {
  let s = seed
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    out[i] = s / 2147483648 - 1
  }
  return out
}

function sine(length: number, hz: number, rate: number, amp = 0.5): Float32Array {
  return Float32Array.from({ length }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate))
}

/** The integers the encoder should write for `x` at the given container depth. */
function expectedInts(x: Float32Array, bits: Bits): Int32Array {
  const scale = bits === 32 ? 8388608 : 32768
  return Int32Array.from(x, (v) => (Number.isNaN(v) ? 0 : Math.max(-scale, Math.min(scale - 1, Math.round(v * scale)))))
}

function roundTrip(a: Audio) {
  const decoded = decodeFlac(encodeFlac(a))
  const bps = a.format.bits === 32 ? 24 : 16
  assert.equal(decoded.sampleRate, a.format.sampleRate)
  assert.equal(decoded.channels, a.format.channels)
  assert.equal(decoded.bitsPerSample, bps)
  assert.equal(decoded.totalSamples, a.data[0]!.length)
  a.data.forEach((ch, c) => assert.deepEqual(decoded.samples[c], expectedInts(ch, a.format.bits)))
  return decoded
}

test('writes fLaC and a STREAMINFO block for a short stereo 16-bit signal', () => {
  const bytes = encodeFlac(audio(44100, 16, [sine(1000, 440, 44100), sine(1000, 660, 44100)]))
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'fLaC')
  assert.equal(bytes[4], 0x80, 'STREAMINFO is the last metadata block')
  const d = decodeFlac(bytes)
  assert.equal(d.sampleRate, 44100)
  assert.equal(d.channels, 2)
  assert.equal(d.bitsPerSample, 16)
  assert.equal(d.totalSamples, 1000)
  assert.equal(d.minBlockSize, 4096)
  assert.equal(d.maxBlockSize, 4096)
  assert.deepEqual(
    [...d.md5],
    Array.from({ length: 16 }, () => 0),
  )
})

test('zero-length audio is a stream with STREAMINFO and no frames', () => {
  const bytes = encodeFlac(audio(48000, 16, [new Float32Array(0), new Float32Array(0)]))
  assert.equal(bytes.length, 4 + 4 + 34)
  const d = decodeFlac(bytes)
  assert.equal(d.totalSamples, 0)
  assert.equal(d.blockSizes.length, 0)
})

test('round trips mono and stereo at each input depth', () => {
  for (const bits of [8, 16, 32] as const) {
    for (const channels of [1, 2]) {
      const data = Array.from({ length: channels }, (_, c) => sine(9000, 300 + c * 170, 48000, 0.7))
      if (bits !== 32) {
        // Whole steps of the source depth, so the 16-bit result is bit-exact.
        const q = bits === 8 ? 128 : 32768
        data.forEach((ch, c) => (data[c] = ch.map((v) => Math.round(v * q) / q)))
      }
      roundTrip(audio(48000, bits, data))
    }
  }
})

test('float input lands within one 24-bit step', () => {
  const x = noise(5000).map((v, i) => v * 0.9 + 0.05 * Math.sin(i))
  const d = decodeFlac(encodeFlac(audio(48000, 32, [x])))
  for (let i = 0; i < x.length; i++) {
    // Rounding to the nearest 24-bit integer moves a sample by at most half a step; one step is a safe bound.
    assert.ok(Math.abs(d.samples[0]![i]! / 8388608 - x[i]!) <= STEP_24, `sample ${i}`)
  }
})

test('writes each sample rate, with an escape when the table has none', () => {
  for (const rate of [44100, 48000, 96000, 192000, 22050, 11025, 37800, 6000, 100000, 8000]) {
    roundTrip(audio(rate, 16, [sine(5000, 440, rate)]))
  }
})

test('a rate no frame header code can name falls back to the rate in STREAMINFO', () => {
  for (const rate of [96001, 191999]) roundTrip(audio(rate, 16, [sine(5000, 440, rate)]))
})

test('rejects a sample rate STREAMINFO cannot hold', () => {
  assert.throws(() => encodeFlac(audio(0, 16, [new Float32Array(10)])))
  assert.throws(() => encodeFlac(audio(44100.5, 16, [new Float32Array(10)])))
})

test('splits long audio into 4096-sample blocks with a short last block', () => {
  const length = 130 * 4096 + 17
  const d = roundTrip(audio(48000, 16, [sine(length, 220, 48000), noise(length).map((v) => v * 0.01)]))
  assert.equal(d.blockSizes.length, 131)
  assert.ok(d.blockSizes.slice(0, 130).every((n) => n === 4096))
  assert.equal(d.blockSizes[130], 17)
})

test('writes short last blocks of every size class', () => {
  for (const length of [1, 2, 5, 255, 256, 257, 4095, 4097, 8192]) {
    roundTrip(audio(48000, 16, [sine(length, 1000, 48000)]))
  }
})

test('silence is CONSTANT subframes', () => {
  const d = roundTrip(audio(48000, 16, [new Float32Array(10000), new Float32Array(10000)]))
  assert.equal(d.stats.constant, 6)
  assert.equal(d.stats.fixed + d.stats.verbatim, 0)
})

test('a sine uses predictors and white noise falls back to VERBATIM', () => {
  const s = roundTrip(audio(48000, 16, [sine(8192, 440, 48000)]))
  assert.equal(s.stats.fixed, 2)
  const n = roundTrip(audio(48000, 16, [noise(8192)]))
  assert.ok(n.stats.verbatim > 0)
})

test('full-scale and clipped samples round trip', () => {
  const x = Float32Array.from([1, -1, 2, -2, 0.999999, -0.999999, 1e9, -1e9, Infinity, -Infinity, 0.5, -0.5])
  for (const bits of [16, 32] as const) roundTrip(audio(48000, bits, [x]))
})

test('NaN becomes 0', () => {
  const x = Float32Array.from([0.5, NaN, -0.5, NaN, NaN, 0.25])
  for (const bits of [16, 32] as const) {
    const d = roundTrip(audio(48000, bits, [x]))
    assert.equal(d.samples[0]![1], 0)
  }
})

test('24-bit extremes survive order-4 residuals and the 5-bit Rice method', () => {
  const alternating = Float32Array.from({ length: 6000 }, (_, i) => (i % 2 ? 1 : -1))
  roundTrip(audio(48000, 32, [alternating]))
  const d = roundTrip(audio(48000, 32, [sine(20000, 3000, 48000, 0.99999), noise(20000)]))
  assert.ok(d.stats.rice5 > 0, 'a loud 24-bit sine needs Rice parameters above 14')
})

test('round trips the 24-bit test signal bit-exact', () => {
  const buf = readFileSync(new URL('../fixtures/test-signal-48k.wav', import.meta.url))
  const wav = decodeWav(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
  const d = decodeFlac(encodeFlac(wav))
  assert.equal(d.bitsPerSample, 24)
  assert.equal(d.totalSamples, wav.data[0]!.length)
  for (let c = 0; c < wav.data.length; c++) {
    const src = wav.data[c]!
    for (let i = 0; i < src.length; i++) assert.equal(d.samples[c]![i]! / 8388608, src[i]!)
  }
})
