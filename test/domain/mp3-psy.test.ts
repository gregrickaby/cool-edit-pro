import assert from 'node:assert/strict'
import { test } from 'node:test'

import { analyzeGranule, createChannelFilterbank } from '../../src/domain/mp3-filterbank.ts'
import { PE_SWITCH_BITS, analyzePsy, createPsyResult, createPsyState } from '../../src/domain/mp3-psy.ts'
import { MPEG1_RATES } from '../../src/domain/mp3-tables.ts'

const GRANULE = 576
const RATES = [32000, 44100, 48000]

/** Deterministic noise in [-1, 1). */
function noise(length: number, amplitude: number, seed = 7): Float64Array {
  let s = seed
  return Float64Array.from({ length }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return (s / 2147483648 - 1) * amplitude
  })
}

function sine(length: number, freqHz: number, amplitude: number, rateHz: number): Float64Array {
  return Float64Array.from({ length }, (_, i) => amplitude * Math.sin((2 * Math.PI * freqHz * i) / rateHz))
}

interface Frame {
  allowedLong: Float64Array
  allowedShort: Float64Array
  pe: number
  attack: boolean
}

/** Analyses `granules` granules of `input` in order and keeps a copy of each result. */
function run(rateHz: number, input: ArrayLike<number>, granules: number): Frame[] {
  const state = createPsyState(rateHz)
  const result = createPsyResult()
  const frames: Frame[] = []
  for (let g = 0; g < granules; g++) {
    analyzePsy(state, input, g * GRANULE, result)
    frames.push({
      allowedLong: result.allowedLong.slice(),
      allowedShort: result.allowedShort.slice(),
      pe: result.pe,
      attack: result.attack,
    })
  }
  return frames
}

function longBands(rateHz: number): readonly number[] {
  return MPEG1_RATES.find((r) => r.rateHz === rateHz)!.bands.long
}

function bandOf(rateHz: number, freqHz: number): number {
  const line = Math.floor((freqHz * 1152) / rateHz)
  const edges = longBands(rateHz)
  return edges.findIndex((e, i) => line >= e && line < edges[i + 1]!)
}

/** The encoder's MDCT energy per long band for each granule, from the real filterbank. */
function mdctBandEnergy(rateHz: number, input: ArrayLike<number>, granules: number): Float64Array[] {
  const fb = createChannelFilterbank()
  const spectrum = new Float64Array(GRANULE)
  const edges = longBands(rateHz)
  const out: Float64Array[] = []
  for (let g = 0; g < granules; g++) {
    analyzeGranule(fb, input, g * GRANULE, 0, spectrum)
    const bands = new Float64Array(22)
    for (let b = 0; b < 22; b++) for (let k = edges[b]!; k < edges[b + 1]!; k++) bands[b]! += spectrum[k]! ** 2
    out.push(bands)
  }
  return out
}

const dbOf = (ratio: number) => 10 * Math.log10(ratio)

test('silence allows only the absolute threshold, with no entropy and no attack', () => {
  const frames = run(44100, new Float64Array(GRANULE * 6), 6)
  const last = frames[5]!
  assert.equal(last.pe, 0)
  assert.equal(last.attack, false)
  assert.deepEqual(last.allowedLong, frames[4]!.allowedLong)
  assert.deepEqual(last.allowedShort, frames[4]!.allowedShort)
  // The floor is a -96 dBFS sine in each line: a 1 kHz band's allowance is its lines' worth of that sine's
  // energy (a unit sine at a bin centre has an MDCT energy of 1 per line pair, about 1/2 per sample and line).
  const band = bandOf(44100, 1000)
  const lines = longBands(44100)[band + 1]! - longBands(44100)[band]!
  const sineEnergy = (10 ** (-96 / 20)) ** 2
  const ratioDb = dbOf(last.allowedLong[band]! / (sineEnergy * lines))
  assert.ok(Math.abs(ratioDb) < 6, `floor is ${ratioDb.toFixed(1)} dB from a -96 dBFS sine per line`)
  for (const v of last.allowedLong) assert.ok(v > 0 && Number.isFinite(v))
  for (const v of last.allowedShort) assert.ok(v > 0 && Number.isFinite(v))
})

test('a steady sine is tonal: a high signal-to-mask ratio in its band, the floor far above it', () => {
  const rateHz = 44100
  const granules = 12
  const x = sine(GRANULE * granules, 1000, 0.5, rateHz)
  const frames = run(rateHz, x, granules)
  const energy = mdctBandEnergy(rateHz, x, granules)
  const band = bandOf(rateHz, 1000)
  const silent = run(rateHz, new Float64Array(GRANULE * 4), 4)[3]!
  for (let g = 3; g < granules; g++) {
    const f = frames[g]!
    assert.equal(f.attack, false)
    // The band with the most allowed noise above the floor is the sine's.
    const excess = Array.from(f.allowedLong, (v, b) => v / silent.allowedLong[b]!)
    assert.equal(excess.indexOf(Math.max(...excess)), band)
    const smrDb = dbOf(energy[g]![band]! / f.allowedLong[band]!)
    assert.ok(smrDb > 10, `granule ${g} SMR ${smrDb.toFixed(1)} dB`)
    // Far above the sine nothing masks: the allowance is the floor, the same as for silence.
    for (let b = 18; b < 22; b++) assert.ok(f.allowedLong[b]! < silent.allowedLong[b]! * 10, `band ${b}`)
  }
})

test('white noise masks itself: its signal-to-mask ratio is that of noise and far below a sine', () => {
  const rateHz = 44100
  const granules = 12
  const x = noise(GRANULE * granules, 0.3)
  const frames = run(rateHz, x, granules)
  const energy = mdctBandEnergy(rateHz, x, granules)
  const sineX = sine(GRANULE * granules, 1000, 0.5, rateHz)
  const sineFrames = run(rateHz, sineX, granules)
  const sineEnergy = mdctBandEnergy(rateHz, sineX, granules)
  const band = bandOf(rateHz, 1000)
  const sineSmrDb = dbOf(sineEnergy[8]![band]! / sineFrames[8]!.allowedLong[band]!)
  for (let b = 8; b < 18; b++) {
    let signal = 0
    let allowed = 0
    for (let g = 3; g < granules; g++) {
      signal += energy[g]![b]!
      allowed += frames[g]!.allowedLong[b]!
    }
    const smrDb = dbOf(signal / allowed)
    // Noise needs about 6 dB of margin (the noise-masking-tone offset), and the scale is calibrated to the
    // filterbank's lines, so this also checks the FFT-to-MDCT energy ratio.
    assert.ok(smrDb > 3 && smrDb < 9, `band ${b} SMR ${smrDb.toFixed(1)} dB`)
    assert.ok(smrDb < sineSmrDb - 5)
  }
})

test('white noise masks itself in short blocks too: the scale is calibrated to the short filterbank lines', () => {
  const rateHz = 44100
  const granules = 14
  const x = noise(GRANULE * granules, 0.3)
  const frames = run(rateHz, x, granules)
  const shortEdges = MPEG1_RATES.find((r) => r.rateHz === rateHz)!.bands.short
  const fb = createChannelFilterbank()
  const spectrum = new Float64Array(GRANULE)
  const signal = new Float64Array(13 * 3)
  const allowed = new Float64Array(13 * 3)
  for (let g = 0; g < granules; g++) {
    analyzeGranule(fb, x, g * GRANULE, 2, spectrum, shortEdges)
    if (g < 4) continue
    for (let s = 0; s < 13; s++) {
      const width = shortEdges[s + 1]! - shortEdges[s]!
      for (let w = 0; w < 3; w++) {
        for (let k = 0; k < width; k++) signal[s * 3 + w]! += spectrum[3 * shortEdges[s]! + w * width + k]! ** 2
        allowed[s * 3 + w]! += frames[g]!.allowedShort[s * 3 + w]!
      }
    }
  }
  for (let s = 3; s < 11; s++) {
    let sig = 0
    let all = 0
    for (let w = 0; w < 3; w++) {
      sig += signal[s * 3 + w]!
      all += allowed[s * 3 + w]!
    }
    // The noise-masking-tone offset is 6 dB, and short bands read 6 to 9 dB. A scale that ignored the short block's
    // 3 times larger lines would read 4.8 dB lower, under 5 in every band.
    const smrDb = dbOf(sig / all)
    assert.ok(smrDb > 5 && smrDb < 10, `short sfb ${s} SMR ${smrDb.toFixed(1)} dB`)
  }
})

test('the granule holding a click after quiet noise is an attack, steady ones are not', () => {
  const rateHz = 44100
  const onset = 20 * GRANULE
  const x = noise(GRANULE * 24, 0.001)
  const burst = noise(GRANULE * 4, 0.8, 99)
  for (let i = 0; i < burst.length; i++) x[onset + i]! += burst[i]! * Math.exp(-i / 300)
  const frames = run(rateHz, x, 24)
  for (let g = 0; g < 20; g++) assert.equal(frames[g]!.attack, false, `granule ${g} pe ${frames[g]!.pe.toFixed(0)}`)
  assert.ok(frames[20]!.attack, `onset granule pe ${frames[20]!.pe.toFixed(0)}`)
  assert.ok(frames[20]!.pe > PE_SWITCH_BITS)
})

test('a steady sine is never an attack, at any rate', () => {
  for (const rateHz of RATES) {
    const frames = run(rateHz, sine(GRANULE * 14, 1000, 0.5, rateHz), 14)
    for (let g = 3; g < 14; g++) assert.equal(frames[g]!.attack, false, `${rateHz} Hz granule ${g} pe ${frames[g]!.pe}`)
  }
})

test('pre-echo: the onset granule allows less noise in its first short window than its last', () => {
  const rateHz = 44100
  const onset = 20 * GRANULE
  const x = noise(GRANULE * 22, 0.001)
  const burst = noise(GRANULE * 2, 0.8, 99)
  for (let i = 0; i < burst.length; i++) x[onset + i]! += burst[i]! * Math.exp(-i / 300)
  const f = run(rateHz, x, 22)[20]!
  let first = 0
  let last = 0
  for (let b = 0; b < 13; b++) {
    first += f.allowedShort[b * 3]!
    last += f.allowedShort[b * 3 + 2]!
  }
  assert.ok(first < last, `first ${first} last ${last}`)
})

test('full-scale input gives finite, non-negative output, and input past its end reads as zeros', () => {
  const rateHz = 48000
  const x = noise(GRANULE * 6, 1)
  for (let i = 0; i < x.length; i++) x[i] = x[i]! >= 0 ? 1 : -1
  const state = createPsyState(rateHz)
  const result = createPsyResult()
  for (let g = -1; g < 9; g++) {
    analyzePsy(state, x, g * GRANULE, result)
    for (const v of [...result.allowedLong, ...result.allowedShort, result.pe]) assert.ok(Number.isFinite(v) && v >= 0)
  }
})

test('an unsupported rate throws', () => {
  assert.throws(() => createPsyState(22050), /Unsupported sample rate/)
})

// Wall-clock budgets skip in CI, where shared runners and parallel test files make timing unreliable.
test('ten seconds of stereo audio at 44.1 kHz analyse in under two seconds', { skip: !!process.env.CI }, () => {
  const rateHz = 44100
  const granules = Math.floor((rateHz * 10) / GRANULE)
  const channels = [noise(rateHz * 10, 0.3, 1), noise(rateHz * 10, 0.3, 2)]
  const states = channels.map(() => createPsyState(rateHz))
  const result = createPsyResult()
  const start = performance.now()
  for (let g = 0; g < granules; g++) {
    for (let c = 0; c < 2; c++) analyzePsy(states[c]!, channels[c]!, g * GRANULE, result)
  }
  const elapsedMs = performance.now() - start
  assert.ok(elapsedMs < 2000, `took ${elapsedMs.toFixed(0)} ms`)
})
