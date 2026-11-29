import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import { clickVerifyLevel, clickVerifyMeasure, fillClick } from '../../../src/domain/effects/click-pop-filler.ts'

interface FillerCase {
  readonly name: string
  readonly startFrame: number
  readonly endFrame: number
  readonly fftSize: number
  readonly verify: boolean
  readonly rejectThreshold: number
  readonly runStartFrame: number
  readonly runEndFrame: number
  readonly probe: boolean
  readonly inputBase64: string
  readonly expectedBase64: string
  readonly accepted: boolean
  readonly measures: readonly number[]
  readonly probeValue?: number
}

const { cases } = JSON.parse(readFileSync(new URL('./click-pop-filler-cases.json', import.meta.url), 'utf8')) as {
  cases: FillerCase[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

/**
 * Cool Edit keeps the fill's magnitudes and crossfade in extended precision before it stores float32, so a rebuilt sample can
 * land one float32 step away (at most 3.2e-8 measured).
 */
const SAMPLE_TOLERANCE = 1e-7
/**
 * The verify measure sums 224 terms taken from dB values of float32 spectra, and Cool Edit rounds them differently in
 * extended precision, so it differs by up to 3e-7 of its value.
 */
const MEASURE_RELATIVE_TOLERANCE = 1e-6

describe('fillClick', () => {
  it('has cases', () => assert.ok(cases.length >= 10))
  for (const c of cases) {
    it(c.name, () => {
      const samples = floats(c.inputBase64)
      const expected = floats(c.expectedBase64)
      const offsets = [0x87, 0x55]
      c.measures.forEach((m, i) => {
        const got = clickVerifyMeasure(samples, c.runStartFrame, c.runEndFrame, offsets[i])
        assert.ok(Math.abs(got - m) <= MEASURE_RELATIVE_TOLERANCE * Math.max(1, m), `measure ${i}: ${got} vs ${m}`)
      })
      if (c.probe) {
        assert.ok(c.probeValue !== undefined)
        const level = clickVerifyLevel(samples, c.runStartFrame, c.runEndFrame)
        assert.ok(Math.abs(level - c.probeValue) <= MEASURE_RELATIVE_TOLERANCE * Math.max(1, c.probeValue))
        return
      }
      const verify = c.verify
        ? { runStartFrame: c.runStartFrame, runEndFrame: c.runEndFrame, rejectThreshold: c.rejectThreshold }
        : undefined
      const accepted = fillClick(samples, c.startFrame, c.endFrame, c.fftSize, verify)
      assert.equal(accepted, c.accepted)
      let worst = 0
      for (let i = 0; i < expected.length; i++) worst = Math.max(worst, Math.abs(samples[i] - expected[i]))
      assert.ok(worst <= SAMPLE_TOLERANCE, `worst sample error ${worst}`)
    })
  }
})

it('reads 0 past the ends of the samples, so the measure stays finite', () => {
  const samples = Float32Array.from({ length: 600 }, (_, i) => Math.sin(i / 7) * 0.1)
  assert.ok(Number.isFinite(clickVerifyMeasure(samples, 300, 302, 135)))
})
