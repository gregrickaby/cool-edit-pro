import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import { fillSingleClick, singleClickFftSize } from '../../../src/domain/effects/click-pop-fill-single.ts'

interface FillSingleCase {
  readonly name: string
  readonly sampleRate: number
  readonly selection: readonly [number, number]
  readonly fftSize: number
  readonly fftAuto: boolean
  readonly inputBase64: readonly string[]
  readonly expectedBase64: readonly string[]
}

const { cases } = JSON.parse(readFileSync(new URL('./click-pop-fill-single-cases.json', import.meta.url), 'utf8')) as {
  cases: FillSingleCase[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

// Each fill runs its FFTs through hostFft, which rounds to float32 as Cool Edit's FFT does but computes in double
// between, so a filled frame can land one float32 step from Cool Edit's, as in click-pop-filler's cases.
const TOLERANCE = 1e-7

describe('fillSingleClick', () => {
  for (const c of cases) {
    it(`matches Click/Pop Eliminator's Fill Single Click Now: ${c.name}`, () => {
      const input = c.inputBase64.map(floats)
      const before = input.map((ch) => ch.slice())
      const out = fillSingleClick(input, c.selection[0], c.selection[1], c)
      assert.deepEqual(input, before, 'the input is left alone')
      assert.equal(out.length, input.length)
      out.forEach((ch, i) => {
        const want = floats(c.expectedBase64[i])
        assert.equal(ch.length, want.length)
        for (let k = 0; k < want.length; k++) {
          if (!(Math.abs(ch[k] - want[k]) <= TOLERANCE)) {
            assert.fail(`channel ${i} frame ${k}: ${ch[k]} !== ${want[k]}`)
          }
        }
      })
    })
  }
})

const auto = (frames: number) => singleClickFftSize(frames, { fftSize: 32, fftAuto: true })

describe('singleClickFftSize', () => {
  it('takes the setting when FFT Auto is off', () => {
    assert.equal(singleClickFftSize(10, { fftSize: 44, fftAuto: false }), 44)
  })
  it('takes the power of 2 at or under 0.95 of the length, from 16 to 1024', () => {
    assert.equal(auto(1), 16)
    assert.equal(auto(538), 256)
    assert.equal(auto(539), 512)
    assert.equal(auto(100000), 1024)
  })
})
