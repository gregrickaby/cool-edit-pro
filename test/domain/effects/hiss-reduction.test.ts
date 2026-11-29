import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  applyHissReduction,
  clampHissReductionSettings,
  HISS_REDUCTION_FACTORY_PRESETS,
  hissReductionDefaults,
  type HissReductionSettings,
  parseHissReductionPreset,
} from '../../../src/domain/effects/hiss-reduction.ts'

interface Case {
  readonly name: string
  readonly sampleRate: number
  readonly settings: HissReductionSettings
  readonly inputBase64: readonly string[]
  readonly expectedBase64: readonly string[]
}

const { cases } = JSON.parse(readFileSync(new URL('./hiss-reduction-cases.json', import.meta.url), 'utf8')) as {
  cases: Case[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

/**
 * `hostFft` rounds differently from Cool Edit's float32 FFT, which leaves up to 8.9e-8 (three float32 steps at the
 * tones' peaks) on any sample. With Precision Factor 3 the crossfade reads the block's first samples, where the
 * inverse window is large; weighted by the fade's i / hop it lifts that rounding about 30 times, 2 to 90 frames into
 * each fade: measured 1.12e-6.
 */
const TOLERANCE = 1e-7
const EDGE_TOLERANCE: Readonly<Record<string, number>> = {
  'precision 3': 1.2e-6,
  'precision 2 (raised to 3)': 1.2e-6,
}

describe('applyHissReduction', () => {
  it('has cases', () => assert.ok(cases.length >= 40))
  for (const c of cases) {
    it(`matches Cool Edit: ${c.name}`, () => {
      const data = c.inputBase64.map(floats)
      applyHissReduction(data, c.settings, c.sampleRate)
      const tolerance = EDGE_TOLERANCE[c.name] ?? TOLERANCE
      c.expectedBase64.forEach((b64, ch) => {
        const want = floats(b64)
        let worst = 0
        let at = 0
        for (let i = 0; i < want.length; i++) {
          const d = Math.abs(data[ch][i] - want[i])
          if (d > worst) {
            worst = d
            at = i
          }
        }
        assert.ok(worst <= tolerance, `channel ${ch} frame ${at}: off by ${worst}`)
      })
    })
  }

  it('leaves an empty selection alone', () => {
    const data = [new Float32Array(0), new Float32Array(0)]
    assert.equal(applyHissReduction(data, hissReductionDefaults, 48000), data)
  })

  it('turns down noise under the floor and keeps a loud tone', () => {
    const n = 16384
    const x = new Float32Array(n)
    let seed = 1
    for (let i = 0; i < n; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0
      x[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 48000) + 0.001 * (seed / 2 ** 32 - 0.5)
    }
    const removed = Float32Array.from(x)
    const kept = Float32Array.from(x)
    applyHissReduction([removed], hissReductionDefaults, 48000)
    applyHissReduction([kept], { ...hissReductionDefaults, keepOnlyHiss: true }, 48000)
    for (let i = 4096; i < n - 4096; i++) assert.ok(Math.abs(removed[i] + kept[i] - x[i]) < 1e-5)
    const rms = (a: Float32Array) => Math.sqrt(a.slice(4096, n - 4096).reduce((s, v) => s + v * v, 0) / (n - 8192))
    assert.ok(rms(removed) > 0.3)
    assert.ok(rms(kept) < 0.001)
  })
})

describe('clampHissReductionSettings', () => {
  it('holds each setting to its limits', () => {
    const p = clampHissReductionSettings({
      ...hissReductionDefaults,
      noiseFloorAdjustDb: 90,
      fftSize: 4000,
      precisionFactor: 1,
      transitionWidthDb: 0.1,
      noiseFloorPoints: 99,
      leftFloor: [
        { x: -5, y: 9000 },
        { x: 5000, y: -1 },
      ],
      rightFloor: [],
    })
    assert.equal(p.noiseFloorAdjustDb, 40)
    assert.equal(p.fftSize, 1500)
    assert.equal(p.precisionFactor, 3)
    assert.equal(p.transitionWidthDb, 0.5)
    assert.equal(p.noiseFloorPoints, 50)
    assert.deepEqual(p.leftFloor, [
      { x: 0, y: 8000 },
      { x: 4096, y: 0 },
    ])
    assert.deepEqual(p.rightFloor, hissReductionDefaults.rightFloor)
  })

  it('keeps the defaults as they are', () => {
    assert.deepEqual(clampHissReductionSettings(hissReductionDefaults), hissReductionDefaults)
  })

  it('holds the precision to the FFT size, so each block moves on', () => {
    const p = clampHissReductionSettings({ ...hissReductionDefaults, fftSize: 512, precisionFactor: 9000 })
    assert.equal(p.precisionFactor, 512)
    const data = [new Float32Array(600).fill(0.1)]
    applyHissReduction(data, p, 48000)
    assert.ok(data[0].every(Number.isFinite))
  })
})

describe('parseHissReductionPreset', () => {
  const byName = new Map(
    cases.map((c) => [c.name, c.settings] as const).filter(([name]) => name.endsWith('Hiss Reduction')),
  )

  it('reads the 3 factory presets as the cases ran them', () => {
    assert.equal(HISS_REDUCTION_FACTORY_PRESETS.length, 3)
    for (const text of HISS_REDUCTION_FACTORY_PRESETS) {
      const { name, params } = parseHissReductionPreset(text)
      assert.deepEqual(params, byName.get(name), name)
    }
  })

  it('reads Keep Only Hiss and the Get Noise Floor count', () => {
    const { params } = parseHissReductionPreset(
      'Odd,3,-3,,1024,32,9,0,0,0,0,0,0,0,0,0,2,2,30,10,3,0,6000,2000,4000,4096,3000,2,0,5000,4096,5000,20',
    )
    assert.equal(params.keepOnlyHiss, true)
    assert.equal(params.precisionFactor, 9)
    assert.deepEqual(params.leftFloor, [
      { x: 0, y: 6000 },
      { x: 2000, y: 4000 },
      { x: 4096, y: 3000 },
    ])
    assert.equal(params.noiseFloorPoints, 20)
  })

  it('refuses a broken string', () => {
    assert.throws(() => parseHissReductionPreset('Nope,2,8'), /Bad Hiss Reduction preset/)
    assert.throws(() => parseHissReductionPreset('Nope,3,8,,4096,32'), /Bad Hiss Reduction preset/)
    assert.throws(
      () => parseHissReductionPreset(HISS_REDUCTION_FACTORY_PRESETS[0].replace(',4096,32,', ',4000,32,')),
      /Bad Hiss Reduction preset/,
    )
    assert.throws(
      () => parseHissReductionPreset(HISS_REDUCTION_FACTORY_PRESETS[0].replace(',7,1,', ',x,1,')),
      /Bad Hiss Reduction preset/,
    )
  })
})
