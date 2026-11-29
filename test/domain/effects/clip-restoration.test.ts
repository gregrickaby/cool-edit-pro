import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  applyClipRestoration,
  CLIP_RESTORATION_DEFAULTS,
  CLIP_RESTORATION_FACTORY_PRESETS,
  clampClipRestorationSettings,
  clipRestorationStatistics,
  type ClipRestorationSettings,
  parseClipRestorationPreset,
} from '../../../src/domain/effects/clip-restoration.ts'

interface Case {
  readonly name: string
  readonly sampleRate: number
  readonly settings: ClipRestorationSettings
  readonly inputBase64: readonly string[]
  readonly expectedBase64: readonly string[]
}

const { cases } = JSON.parse(readFileSync(new URL('./clip-restoration-cases.json', import.meta.url), 'utf8')) as {
  cases: Case[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

/**
 * The first run in these cases sits so close to the start of the file that Cool Edit reads its context from before
 * frame 0. Its read cache then copies memory from before its own buffer, where this code reads zeros, so only the frames
 * after that run are compared.
 */
const FIRST_COMPARED_FRAME: Readonly<Record<string, number>> = { 'short, 40 frames': 11, 'defaults, low tone': 349 }

/**
 * With Use FFT on, each bin's phase advances by the rates measured from the blocks around the run, step by step across
 * it, so the analysis FFT's rounding grows with the run. `hostFft` rounds differently from Cool Edit's float32 FFT: with
 * a double-precision FFT this code sits as far from Cool Edit (up to 9.9e-5) as it does with `hostFft` (up to 7.9e-5),
 * most in the heavy drive case's 500-frame runs. Each case allows a little more than its measured maximum. The spline
 * cases match with no tolerance.
 */
const FFT_TOLERANCE: Readonly<Record<string, number>> = {
  'fft 32, flats': 6e-6,
  'fft 8, flats': 1e-6,
  'fft 64, flats': 3e-6,
  'fft 32, stereo flats': 6e-6,
  'fft 128, flats': 1.2e-5,
  'fft 8, runs about the threshold': 2e-7,
  'fft 32, runs about the threshold': 3e-6,
  'fft 32, stereo runs about the threshold': 7e-6,
  'fft 48, heavy drive': 8e-5,
}

describe('applyClipRestoration', () => {
  it('has cases', () => assert.ok(cases.length >= 30))
  for (const c of cases) {
    it(c.name, () => {
      const input = c.inputBase64.map(floats)
      const before = input.map((x) => x.slice())
      const out = applyClipRestoration(input, c.sampleRate, c.settings)
      assert.deepEqual(input, before, 'the input is left alone')
      c.expectedBase64.forEach((b64, ch) => {
        const want = floats(b64)
        const got = out[ch]
        assert.ok(got)
        assert.equal(got.length, want.length)
        const tolerance = FFT_TOLERANCE[c.name] ?? 0
        for (let i = FIRST_COMPARED_FRAME[c.name] ?? 0; i < want.length; i++) {
          const g = got[i] ?? Number.NaN
          const w = want[i] ?? Number.NaN
          if (!(Math.abs(g - w) <= tolerance)) assert.fail(`channel ${ch} frame ${i}: ${g} vs ${w}`)
        }
      })
    })
  }
})

describe('clampClipRestorationSettings', () => {
  it('holds each setting to the dialog limits', () => {
    const s = clampClipRestorationSettings({
      fftSize: 4,
      minRunSize: 99,
      attenuationDb: -500,
      useFft: true,
      overheadPercent: 70,
    })
    assert.deepEqual(s, { fftSize: 8, minRunSize: 20, attenuationDb: -100, useFft: true, overheadPercent: 50 })
    const t = clampClipRestorationSettings({
      fftSize: 500,
      minRunSize: 0,
      attenuationDb: 500,
      useFft: false,
      overheadPercent: -1,
    })
    assert.deepEqual(t, { fftSize: 128, minRunSize: 1, attenuationDb: 100, useFft: false, overheadPercent: 0 })
  })
})

describe('parseClipRestorationPreset', () => {
  it('reads the three factory presets, filling Use FFT and the overhead', () => {
    assert.deepEqual(
      CLIP_RESTORATION_FACTORY_PRESETS.map((p) => p.name),
      ['Restore Normal', 'Restore Lightly Clipped', 'Restore Heavily Clipped'],
    )
    assert.deepEqual(parseClipRestorationPreset('Restore Lightly Clipped,3,48,1,-4'), {
      name: 'Restore Lightly Clipped',
      settings: { fftSize: 48, minRunSize: 1, attenuationDb: -4, useFft: false, overheadPercent: 1 },
    })
  })
  it('reads every field when the string has them', () => {
    assert.deepEqual(parseClipRestorationPreset('Mine,3,64,4,-2,1,5')?.settings, {
      fftSize: 64,
      minRunSize: 4,
      attenuationDb: -2,
      useFft: true,
      overheadPercent: 5,
    })
  })
  it('refuses other versions and bad numbers', () => {
    assert.equal(parseClipRestorationPreset('X,2,32,1,0'), undefined)
    assert.equal(parseClipRestorationPreset('X,3,abc,1,0'), undefined)
  })
  it('defaults match the factory defaults', () => {
    assert.deepEqual(CLIP_RESTORATION_DEFAULTS, {
      fftSize: 32,
      minRunSize: 1,
      attenuationDb: 0,
      useFft: false,
      overheadPercent: 1,
    })
  })
})

const f32 = Math.fround

describe('clipRestorationStatistics', () => {
  it('counts samples within the overhead of each peak, leaving out the last frame', () => {
    const x = new Float32Array([0, 0.995, 1, -0.5, -1, 0.2, 1])
    const [st] = clipRestorationStatistics([x], 1) ?? []
    assert.deepEqual(st, { min: -1, max: 1, clippedCount: 3, clippedPercent: 50 })
  })
  it('starts the scan at the 16-bit seeds and rounds to three decimals', () => {
    const x = new Float32Array([0.95, 0.95, 0.95, 0])
    const [st] = clipRestorationStatistics([x], 0) ?? []
    assert.equal(st?.min, f32(30000 / 32768))
    assert.equal(st?.clippedCount, 3)
    const y = new Float32Array([1, 0.3, 0.2, -0.9, 0.1, 0.4, 0])
    assert.equal(clipRestorationStatistics([y], 0)?.[0]?.clippedPercent, 33.333)
  })
  it('gives each channel its own figures and nothing for under three frames', () => {
    const st = clipRestorationStatistics([new Float32Array([1, 0, 0]), new Float32Array([0, -1, 0])], 1)
    assert.equal(st?.length, 2)
    assert.equal(st?.[1]?.min, -1)
    assert.equal(clipRestorationStatistics([new Float32Array([1, 0])], 1), undefined)
  })
})
