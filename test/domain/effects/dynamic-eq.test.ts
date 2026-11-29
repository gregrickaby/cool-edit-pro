import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DYNAMIC_EQ_FACTORY_PRESETS,
  applyDynamicEq,
  dynamicEqDefaults,
  parseDynamicEqPreset,
  type DynamicEqSettings,
} from '../../../src/domain/effects/dynamic-eq.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: DynamicEqSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Dynamic EQ with Cool Edit's graph code. Inputs come from the same xorshift32 generator, so only
// outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./dyneq-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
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

// One of this case's 60,000 samples lands on a float32 rounding boundary and comes out 1 ULP (2.9e-11) off. The
// band pass's coefficients come from tan and cos, whose last bit differs between Cool Edit's and V8.
const tolerance: Record<string, number> = { 'longer than one block': 5e-11 }

// SplineSweep's frequency spline, read past its last point in the last block, lands near 1e242 Hz, and Cool Edit's
// output turns to -Infinity, then NaN. This code holds the frequency to the graph's range, so it matches up to that
// block and stays finite after it.
const finiteUntil: Record<string, number> = { SplineSweep: 2976 }

for (const c of cases) {
  test(`matches Dynamic EQ: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyDynamicEq(data, c.settings, c.sampleRate)
    const expected = c.expectedBase64.map(floats)
    const tol = tolerance[c.name] ?? 0
    const until = finiteUntil[c.name] ?? Infinity
    for (let ch = 0; ch < expected.length; ch++)
      for (let i = 0; i < expected[ch].length; i++) {
        const [got, want] = [data[ch][i], expected[ch][i]]
        if (i >= until) assert.ok(Number.isFinite(got) && Math.abs(got) < 10, `channel ${ch} sample ${i}`)
        else if (tol === 0) assert.equal(got, want, `channel ${ch} sample ${i}`)
        else assert.ok(Math.abs(got - want) <= tol, `channel ${ch} sample ${i}`)
      }
  })
}

test('empty audio and three channels are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  applyDynamicEq(empty, dynamicEqDefaults, 48000)
  assert.equal(empty[0].length, 0)
  const three = [Float32Array.of(0.5), Float32Array.of(0.5), Float32Array.of(0.5)]
  applyDynamicEq(three, dynamicEqDefaults, 48000)
  assert.deepEqual(
    three.map((c) => Array.from(c)),
    [[0.5], [0.5], [0.5]],
  )
})

test('reads all 11 factory presets', () => {
  assert.equal(DYNAMIC_EQ_FACTORY_PRESETS.length, 11)
  for (const p of DYNAMIC_EQ_FACTORY_PRESETS) parseDynamicEqPreset(p)
  const { name, params } = parseDynamicEqPreset(DYNAMIC_EQ_FACTORY_PRESETS[9])
  assert.equal(name, 'HeavyHighPass')
  assert.deepEqual(params, {
    filterType: 'highPass',
    gainPoints: [
      { x: 0, y: 3684 },
      { x: 1000, y: 6315 },
    ],
    frequencyPoints: [
      { x: 0, y: 0 },
      { x: 1000, y: 10000 },
    ],
    qPoints: [
      { x: 0, y: 2255 },
      { x: 1000, y: 2255 },
    ],
    gainSpline: false,
    frequencySpline: true,
    qSpline: false,
    loop: false,
    loopPeriod: 4.093,
    loopUnit: 'seconds',
    stopBandDb: -30,
  })
})

test('a preset without a stop band gets the default', () => {
  assert.equal(parseDynamicEqPreset(DYNAMIC_EQ_FACTORY_PRESETS[1]).params.stopBandDb, -30)
})

test('rejects bad preset strings', () => {
  assert.throws(() => parseDynamicEqPreset('nope'), /Bad Dynamic EQ preset/)
  assert.throws(() => parseDynamicEqPreset('a,3,1,2,0,1,1000,1,2,0,1,1000,1,2,0,1,1000,1,0,0,0,1,1,0,0,x,0,1000,4,0'))
  assert.throws(() => parseDynamicEqPreset('a,3,1,9,0,1'), /Bad Dynamic EQ preset/)
  assert.throws(() => parseDynamicEqPreset('a,3,1,1,0,1,1,0,1,1,0,1,0,0,0,1,1,0,0,4,0,1000,4,0'), /two points/)
  assert.throws(() => parseDynamicEqPreset(',3,1,2,0,1,1000,1,2,0,1,1000,1,2,0,1,1000,1,0,0,0,1,1,0,0,4,0,1000,4,0'))
})
