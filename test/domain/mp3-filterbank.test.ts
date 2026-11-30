import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ALIAS_CA,
  ALIAS_CS,
  MDCT_WINDOWS,
  aliasReduce,
  analyzeGranule,
  analyzePolyphase,
  createChannelFilterbank,
  mdct36,
} from '../../src/domain/mp3-filterbank.ts'
import { ANALYSIS_WINDOW } from '../../src/domain/mp3-tables.ts'

/** Deterministic noise in [-1, 1). */
function noise(length: number, seed = 7): Float64Array {
  let s = seed
  return Float64Array.from({ length }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2147483648 - 1
  })
}

test('mdct36 matches the direct O(N^2) formula', () => {
  const x = noise(36)
  const w = MDCT_WINDOWS[0]!
  const out = new Float64Array(18)
  mdct36(x, 0, w, out, 0)
  for (let k = 0; k < 18; k++) {
    let sum = 0
    for (let n = 0; n < 36; n++) {
      sum += Math.sin((Math.PI / 36) * (n + 0.5)) * x[n]! * Math.cos((Math.PI / 72) * (2 * n + 1 + 18) * (2 * k + 1))
    }
    assert.ok(Math.abs(out[k]! - sum) < 1e-12, `k=${k}`)
  }
})

test('mdct36 honours the offsets', () => {
  const x = noise(60)
  const w = MDCT_WINDOWS[0]!
  const a = new Float64Array(18)
  mdct36(x, 10, w, a, 0)
  const b = new Float64Array(20)
  mdct36(x.subarray(10, 46), 0, w, b, 2)
  assert.deepEqual(Array.from(b.subarray(2)), Array.from(a))
})

test('windowed overlap-add of the MDCT and its unnormalised inverse returns 9 times the input', () => {
  const x = noise(18 * 6)
  const w = MDCT_WINDOWS[0]!
  const y = new Float64Array(x.length)
  const coeffs = new Float64Array(18)
  for (let start = 0; start + 36 <= x.length; start += 18) {
    mdct36(x, start, w, coeffs, 0)
    for (let n = 0; n < 36; n++) {
      let sum = 0
      for (let k = 0; k < 18; k++) sum += coeffs[k]! * Math.cos((Math.PI / 72) * (2 * n + 1 + 18) * (2 * k + 1))
      y[start + n] = y[start + n]! + w[n]! * sum
    }
  }
  // The first and last 18 samples have only one overlapping block.
  for (let i = 18; i < x.length - 18; i++) assert.ok(Math.abs(y[i]! - 9 * x[i]!) < 1e-9, `i=${i}`)
})

test('window shapes: sine, and start and stop mirror each other and satisfy Princen-Bradley with the sine', () => {
  const [normal, start, short, stop] = MDCT_WINDOWS
  assert.equal(short, null)
  for (let n = 0; n < 18; n++) {
    assert.ok(Math.abs(normal![n]! ** 2 + normal![n + 18]! ** 2 - 1) < 1e-12)
    // Block after a normal one must overlap it with the sine half.
    assert.ok(Math.abs(normal![18 + n]! ** 2 + start![n]! ** 2 - 1) < 1e-12)
  }
  for (let n = 0; n < 36; n++) assert.ok(Math.abs(stop![n]! - start![35 - n]!) < 1e-12)
  assert.deepEqual(Array.from(start!.subarray(18, 24)), [1, 1, 1, 1, 1, 1])
  assert.deepEqual(Array.from(start!.subarray(30)), [0, 0, 0, 0, 0, 0])
})

test('polyphase output matches the defining sum over the window C', () => {
  const x = noise(32 * 40)
  const fb = createChannelFilterbank()
  const out = new Float64Array(32)
  for (let slot = 0; slot < 40; slot++) {
    analyzePolyphase(fb, x, slot * 32, out)
    const t = slot * 32 + 31
    for (let k = 0; k < 32; k++) {
      // S[k] = sum_i M[k][i] sum_j C[i + 64j] X[i + 64j], X[n] = x[t - n]; M's (-1)^j folds into the sum over n.
      let sum = 0
      for (let n = 0; n < 512; n++) {
        const sample = t - n >= 0 ? x[t - n]! : 0
        const sign = Math.floor(n / 64) % 2 ? -1 : 1
        sum += sign * ANALYSIS_WINDOW[n]! * sample * Math.cos(((2 * k + 1) * (n - 16) * Math.PI) / 64)
      }
      assert.ok(Math.abs(out[k]! - sum) < 1e-12, `slot ${slot} band ${k}`)
    }
  }
})

test('a tone lands in the polyphase band that contains it', () => {
  const rate = 44100
  const bandHz = rate / 64
  for (const band of [0, 1, 7, 8, 20, 31]) {
    const hz = (band + 0.5) * bandHz
    const x = Float64Array.from({ length: 32 * 60 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate))
    const fb = createChannelFilterbank()
    const out = new Float64Array(32)
    const energy = new Float64Array(32)
    for (let slot = 0; slot < 60; slot++) {
      analyzePolyphase(fb, x, slot * 32, out)
      if (slot >= 20) for (let k = 0; k < 32; k++) energy[k] = energy[k]! + out[k]! ** 2
    }
    let best = 0
    for (let k = 1; k < 32; k++) if (energy[k]! > energy[best]!) best = k
    assert.equal(best, band)
  }
})

test('alias reduction is the transpose of the decoder rotation and leaves band-interior lines alone', () => {
  const spectrum = noise(576)
  const original = spectrum.slice()
  aliasReduce(spectrum)
  for (let sb = 1; sb < 32; sb++) {
    for (let i = 0; i < 8; i++) {
      const lower = 18 * sb - 1 - i
      const upper = 18 * sb + i
      // The decoder rotates by [cs -ca; ca cs]; the encoder must undo it.
      const a = spectrum[lower]! * ALIAS_CS[i]! - spectrum[upper]! * ALIAS_CA[i]!
      const b = spectrum[upper]! * ALIAS_CS[i]! + spectrum[lower]! * ALIAS_CA[i]!
      assert.ok(Math.abs(a - original[lower]!) < 1e-12)
      assert.ok(Math.abs(b - original[upper]!) < 1e-12)
    }
  }
  for (let sb = 0; sb < 32; sb++) {
    for (let i = 8; i < 10; i++) assert.equal(spectrum[18 * sb + i], original[18 * sb + i])
  }
  assert.equal(spectrum[0], original[0])
  assert.equal(spectrum[575], original[575])
})

test('cs and ca are the standard values', () => {
  assert.ok(Math.abs(ALIAS_CS[0]! - 0.857493) < 1e-6)
  assert.ok(Math.abs(ALIAS_CA[0]! + 0.514496) < 1e-6)
  assert.ok(Math.abs(ALIAS_CS[7]! - 0.999993) < 1e-6)
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(ALIAS_CS[i]! ** 2 + ALIAS_CA[i]! ** 2 - 1) < 1e-12)
})

test('analyzeGranule on silence is silent', () => {
  const fb = createChannelFilterbank()
  const spectrum = new Float64Array(576).fill(1)
  analyzeGranule(fb, new Float64Array(576), 0, 0, spectrum)
  assert.ok(spectrum.every((v) => v === 0))
})

test('a low tone puts its energy in the matching spectral line', () => {
  const rate = 44100
  // Band 2 spans 1378 to 2067 Hz; its lines are 18 per band, 38.28 Hz wide.
  const hz = 1500
  const x = Float64Array.from({ length: 576 * 8 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate))
  const fb = createChannelFilterbank()
  const spectrum = new Float64Array(576)
  for (let g = 0; g < 7; g++) analyzeGranule(fb, x, g * 576, 0, spectrum)
  let best = 0
  for (let i = 1; i < 576; i++) if (Math.abs(spectrum[i]!) > Math.abs(spectrum[best]!)) best = i
  assert.ok(Math.abs(best - (hz / rate) * 2 * 576) <= 1, `peak at line ${best}`)
})
