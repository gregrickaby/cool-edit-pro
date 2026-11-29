import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DISTORTION_FACTORY_PRESETS,
  applyDistortion,
  clampDistortion,
  distortionDefaults,
  parseDistortionPreset,
  type DistortionSettings,
} from '../../../src/domain/effects/distortion.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: DistortionSettings
  channelSpecs?: ChannelSpec[]
  ramp?: boolean
  expectedBase64: string[]
}

// Reference output of Distortion. Inputs are either xorshift32 noise or every 16-bit value in order, so only
// outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./distortion-cases.json', import.meta.url), 'utf8'),
)

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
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

/** Every 16-bit value once, from -32768 up to 32767. */
function ramp(): Float32Array {
  const out = new Float32Array(65536)
  for (let i = 0; i < out.length; i++) out[i] = (i - 32768) / 32768
  return out
}

for (const c of cases) {
  test(`matches Distortion: ${c.name}`, () => {
    const data = c.ramp ? [ramp()] : (c.channelSpecs ?? []).map(generate)
    applyDistortion(data, c.settings)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('covers every factory preset', () => {
  const names = new Set(cases.map((c) => c.name))
  for (const text of DISTORTION_FACTORY_PRESETS) {
    assert.ok(names.has(`${parseDistortionPreset(text).name}, stereo`), text)
  }
})

test('the flat graph still quantizes to 16 bits and moves negative samples up one step', () => {
  const data = [Float32Array.of(0.1 / 32768, 1000 / 32768, -1000 / 32768, -1 / 32768, 0)]
  applyDistortion(data, distortionDefaults)
  assert.deepEqual(Array.from(data[0]), [0, 1000 / 32768, -999 / 32768, 0, 0])
})

test('levels past full scale are held at the ends of the 16-bit range', () => {
  const big = [Float32Array.of(2, -2)]
  const edge = [Float32Array.of(32767 / 32768, -1)]
  applyDistortion(big, distortionDefaults)
  applyDistortion(edge, distortionDefaults)
  assert.deepEqual(Array.from(big[0]), Array.from(edge[0]))
})

test('empty audio is left alone', () => {
  const empty = [new Float32Array(0)]
  applyDistortion(empty, distortionDefaults)
  assert.equal(empty[0].length, 0)
})

test('symmetric ignores the negative graph', () => {
  const crushed = {
    ...distortionDefaults,
    negative: [
      { x: 0, y: 4096 },
      { x: 4096, y: 0 },
    ],
  }
  const a = [Float32Array.of(-0.5, -0.01, 0.25)]
  const b = [Float32Array.of(-0.5, -0.01, 0.25)]
  applyDistortion(a, crushed)
  applyDistortion(b, distortionDefaults)
  assert.deepEqual(Array.from(a[0]), Array.from(b[0]))
  applyDistortion(a, { ...crushed, symmetric: false })
  assert.notDeepEqual(Array.from(a[0]), Array.from(b[0]))
})

test('reads the factory preset strings', () => {
  assert.equal(DISTORTION_FACTORY_PRESETS.length, 25)
  assert.deepEqual(parseDistortionPreset('Flat (no distortion),3,2,0,0,4096,4096,1,2,0,0,4096,4096,0,0'), {
    name: 'Flat (no distortion)',
    params: distortionDefaults,
  })
  const jam = parseDistortionPreset(DISTORTION_FACTORY_PRESETS[14])
  assert.equal(jam.name, 'Maximum Jam!')
  assert.equal(jam.params.symmetric, false)
  assert.equal(jam.params.positive.length, 9)
  assert.deepEqual(jam.params.negative[3], { x: 3893, y: 2048 })
  assert.equal(jam.params.positiveSpline, true)
  assert.equal(jam.params.negativeSpline, true)
})

test('rejects a string that is not a Distortion preset', () => {
  assert.throws(() => parseDistortionPreset('Fuzz,3,2,0,0,4096,4096,1,2,0,0'), /Bad Distortion preset/)
  assert.throws(() => parseDistortionPreset('Fuzz,3,1,0,0,1,2,0,0,4096,4096,0,0'), /Bad Distortion preset/)
  assert.throws(() => parseDistortionPreset('Fuzz,3,2,0,0,4096,x,1,2,0,0,4096,4096,0,0'), /Bad Distortion preset/)
  assert.throws(() => parseDistortionPreset(',3,2,0,0,4096,4096,1,2,0,0,4096,4096,0,0'), /Bad Distortion preset/)
})

test('clamps settings to what the dialog allows', () => {
  const c = clampDistortion({
    positive: [
      { x: 4096, y: 5000 },
      { x: -3, y: 12.6 },
      { x: 2000.4, y: -1 },
    ],
    negative: [{ x: 10, y: 10 }],
    symmetric: false,
    positiveSpline: true,
    negativeSpline: false,
  })
  assert.deepEqual(c.positive, [
    { x: 0, y: 13 },
    { x: 2000, y: 0 },
    { x: 4096, y: 4096 },
  ])
  assert.deepEqual(c.negative, distortionDefaults.negative)
  assert.equal(c.symmetric, false)
  assert.equal(c.positiveSpline, true)
  const nan = clampDistortion({
    ...distortionDefaults,
    positive: [
      { x: Number.NaN, y: 0 },
      { x: 4096, y: 4096 },
    ],
  })
  assert.deepEqual(nan.positive, distortionDefaults.positive)
})
