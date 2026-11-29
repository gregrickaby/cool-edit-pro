import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  CLICK_POP_ELIMINATOR_DEFAULTS,
  CLICK_POP_ELIMINATOR_FACTORY_PRESETS,
  applyClickPopEliminator,
  clampClickPopEliminator,
  parseClickPopEliminatorPreset,
  type ClickPopEliminatorSettings,
} from '../../../src/domain/effects/click-pop-eliminator.ts'

interface ChannelSpec {
  readonly seed: number
  readonly frames: number
  readonly amp: number
}

interface EliminatorCase {
  readonly name: string
  readonly sampleRate: number
  readonly settings: ClickPopEliminatorSettings
  readonly inputBase64?: readonly string[]
  readonly channelSpecs?: readonly ChannelSpec[]
  readonly expectedBase64: readonly string[]
  readonly counts: { corrected: number; rejected: number; bigCorrected: number }
}

// Reference output of Click/Pop Eliminator, run over the whole file.
const { cases } = JSON.parse(readFileSync(new URL('./click-pop-eliminator-cases.json', import.meta.url), 'utf8')) as {
  cases: EliminatorCase[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

/** xorshift32 noise in 1/32768 steps. Every value is exact in float32. */
function generate(s: ChannelSpec): Float32Array {
  const out = new Float32Array(s.frames)
  let x = s.seed >>> 0
  for (let i = 0; i < s.frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    out[i] = (((x >>> 16) - 32768) / 32768) * s.amp
  }
  return out
}

/**
 * The fill keeps its magnitudes and crossfade in extended precision before storing float32, so a rebuilt sample can land one
 * float32 step away from Cool Edit's.
 */
const SAMPLE_TOLERANCE = 1e-7

/**
 * On Cool Edit's own inputs each fill is at most one float32 step off, but later passes refill runs that earlier passes
 * filled, so in these cases the steps add up to 1.5e-7.
 */
const COMPOUNDED_TOLERANCE = 2e-7
const COMPOUNDED = new Set([
  'defaults, dense',
  'secondLevel off',
  'smoothCrackle off',
  'keepOnlyClicks on',
  'defaults, 44.1 kHz',
  'longer than one block, mono, 44.1 kHz',
])
/**
 * Cool Edit sizes its fill buffer for max(FFT Size, 512), but big pops and FFT Auto pick up to 1024 points, so this
 * case's long big pop writes past the buffer into the audio after it. This code doesn't copy that overrun; the
 * "fft 1024" case takes the same path with a buffer big enough.
 */
const OVERRUN = 'bigPops level 30, wide'

describe('applyClickPopEliminator', () => {
  for (const c of cases.filter((k) => k.name !== OVERRUN)) {
    const tolerance = COMPOUNDED.has(c.name) ? COMPOUNDED_TOLERANCE : SAMPLE_TOLERANCE
    it(`matches Click/Pop Eliminator: ${c.name}`, () => {
      const input = c.inputBase64 ? c.inputBase64.map(floats) : (c.channelSpecs ?? []).map(generate)
      const result = applyClickPopEliminator(input, c.sampleRate, c.settings)
      assert.deepEqual(
        { corrected: result.corrected, rejected: result.rejected, bigCorrected: result.bigCorrected },
        c.counts,
      )
      const expected = c.expectedBase64.map(floats)
      assert.equal(result.output.length, expected.length)
      for (let ch = 0; ch < expected.length; ch++) {
        assert.equal(result.output[ch].length, expected[ch].length)
        for (let i = 0; i < expected[ch].length; i++) {
          const d = Math.abs(result.output[ch][i] - expected[ch][i])
          if (!(d <= tolerance)) assert.fail(`channel ${ch} frame ${i}: ${result.output[ch][i]} vs ${expected[ch][i]}`)
        }
      }
    })
  }
})

describe('parseClickPopEliminatorPreset', () => {
  it('reads the four factory presets', () => {
    const parsed = CLICK_POP_ELIMINATOR_FACTORY_PRESETS.map(parseClickPopEliminatorPreset)
    assert.deepEqual(
      parsed.map((p) => p.name),
      ['Old Record - Quiet Audio', 'Constant Hiss and Crackle', 'Medium Amplitude Audio', 'Hiss + Lots of Clicks'],
    )
    assert.deepEqual(parsed[0].params, {
      ...CLICK_POP_ELIMINATOR_DEFAULTS,
      maxDetect: 35,
      fftSize: 32,
      popOversamples: 12,
      runSize: 14,
      maxReject: 45,
      secondLevel: true,
      multiplePass: false,
      minDetect: 12,
      maxThresholdDb: -15,
      minThresholdDb: -65,
      passes: 8,
      fftAuto: true,
      minReject: 15,
      avgDetect: 25,
      avgReject: 30,
      avgThresholdDb: -40,
      bigPops: true,
      bigPopsLevel: 45,
    })
    assert.deepEqual(parsed[1].params, {
      ...CLICK_POP_ELIMINATOR_DEFAULTS,
      maxDetect: 10,
      fftSize: 32,
      popOversamples: 5,
      runSize: 8,
      maxReject: 22,
      secondLevel: false,
      multiplePass: true,
      minDetect: 6,
      maxThresholdDb: -6,
      minThresholdDb: -20,
      passes: 2,
      fftAuto: true,
      minReject: 9,
      avgDetect: 8,
      avgReject: 25,
      avgThresholdDb: -15,
      bigPops: false,
      bigPopsLevel: 30,
    })
    assert.deepEqual(parsed[2].params, {
      ...CLICK_POP_ELIMINATOR_DEFAULTS,
      maxDetect: 35,
      runSize: 20,
      maxReject: 40,
      maxThresholdDb: -9,
      passes: 2,
      avgDetect: 28,
      avgReject: 25,
      avgThresholdDb: -27,
      bigPops: false,
      bigPopsLevel: 45,
    })
    assert.deepEqual(parsed[3].params, { ...CLICK_POP_ELIMINATOR_DEFAULTS, runSize: 10 })
  })

  it('refuses strings that are not version 3', () => {
    assert.throws(() => parseClickPopEliminatorPreset('X,2,1,2,3'), /Click\/Pop Eliminator preset/)
    assert.throws(() => parseClickPopEliminatorPreset('X,3,a'), /Click\/Pop Eliminator preset/)
  })
})

describe('clampClickPopEliminator', () => {
  it('holds every value to the dialog limits and rounds the FFT size up', () => {
    const p = clampClickPopEliminator({
      ...CLICK_POP_ELIMINATOR_DEFAULTS,
      maxDetect: 500,
      minDetect: 0,
      fftSize: 9,
      popOversamples: -3,
      runSize: 2000,
      maxThresholdDb: 40,
      minThresholdDb: -400,
      passes: 99,
      bigPopsLevel: 1,
      sensitivity: 100,
      discrimination: 0,
    })
    assert.equal(p.maxDetect, 150)
    assert.equal(p.minDetect, 1)
    assert.equal(p.fftSize, 10)
    assert.equal(p.popOversamples, 0)
    assert.equal(p.runSize, 1000)
    assert.equal(p.maxThresholdDb, 10)
    assert.equal(p.minThresholdDb, -120)
    assert.equal(p.passes, 32)
    assert.equal(p.bigPopsLevel, 30)
    assert.equal(p.sensitivity, 50)
    assert.equal(p.discrimination, 2)
    assert.equal(clampClickPopEliminator({ ...CLICK_POP_ELIMINATOR_DEFAULTS, fftSize: 4096 }).fftSize, 4096)
    assert.equal(clampClickPopEliminator({ ...CLICK_POP_ELIMINATOR_DEFAULTS, fftSize: 17 }).fftSize, 20)
  })

  it('refuses threshold levels that match', () => {
    assert.throws(
      () =>
        applyClickPopEliminator([new Float32Array(10)], 48000, {
          ...CLICK_POP_ELIMINATOR_DEFAULTS,
          avgThresholdDb: -12,
        }),
      /threshold levels/,
    )
  })
})
