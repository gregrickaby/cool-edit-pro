import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  captureHissFloor,
  hissReductionDefaults,
  type HissFloorPoint,
  type HissReductionSettings,
} from '../../../src/domain/effects/hiss-reduction.ts'

interface Case {
  readonly name: string
  readonly settings: HissReductionSettings
  readonly inputBase64: readonly string[]
  readonly expectedLeft: readonly HissFloorPoint[]
  readonly expectedRight?: readonly HissFloorPoint[]
}

const { cases } = JSON.parse(readFileSync(new URL('./hiss-noise-floor-cases.json', import.meta.url), 'utf8')) as {
  cases: Case[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

const allZero = (pts: readonly HissFloorPoint[]) => pts.every((p) => p.y === 0)

describe('captureHissFloor', () => {
  for (const c of cases) {
    it(`matches Hiss Reduction's noise floor: ${c.name}`, () => {
      const got = captureHissFloor(c.inputBase64.map(floats), c.settings)
      if (allZero(c.expectedLeft)) {
        assert.equal(got, null)
        return
      }
      assert.ok(got)
      assert.deepEqual(got.left, c.expectedLeft)
      assert.deepEqual(got.right, c.expectedRight ?? null)
    })
  }

  it('returns null for an empty selection', () => {
    assert.equal(captureHissFloor([new Float32Array(0)], hissReductionDefaults), null)
  })

  it('clamps the point count to 3..50', () => {
    const data = [Float32Array.from({ length: 40000 }, (_, i) => Math.sin(i) * 0.01)]
    assert.equal(captureHissFloor(data, { ...hissReductionDefaults, noiseFloorPoints: 1 })?.left.length, 4)
    assert.equal(captureHissFloor(data, { ...hissReductionDefaults, noiseFloorPoints: 99 })?.left.length, 52)
  })
})
