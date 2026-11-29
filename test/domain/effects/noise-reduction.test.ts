import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  NOISE_REDUCTION_FFT_SIZES,
  applyNoiseReduction,
  captureNoiseProfile,
  clampNoiseReduction,
  noiseProfileFromData,
  noiseProfileToData,
  noiseReductionDefaults,
  type NoiseReductionSettings,
} from '../../../src/domain/effects/noise-reduction.ts'

interface ChannelSpec {
  seed: number
  amp: number
  period1: number
  amp1: number
  period2: number
  amp2: number
}

interface InputSpec {
  frames: number
  quiet: number
  channels: ChannelSpec[]
}

interface Case {
  name: string
  sampleRate: number
  settings: NoiseReductionSettings
  input: InputSpec
  noiseSelection: [number, number]
  selection: [number, number]
  profile: null | { count: number; [key: string]: string | number }
  expectedBase64: string[]
}

// Reference output of Cool Edit's Noise Reduction. Each case runs Get Profile over `noiseSelection`, then the reduction over
// `selection`; both ranges are inclusive, as Cool Edit's are. Profiles are stored for the small FFT sizes only, as bins 1
// to N/2 - 1 in float64.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./noise-reduction-cases.json', import.meta.url), 'utf8'),
)

// Cool Edit runs its FFT in float32, and `hostFft` lands within a few float32 steps of it per bin (see
// src/domain/fft.ts). Everything else matches Cool Edit's arithmetic, so these bounds are that FFT error, measured:
// - Profile bins differ by at most 6.6e-7 of the largest value in their array (the min arrays; max and rms stay
//   under 1.3e-7), because each bin's error scales with the whole block, not with the bin.
// - Output samples differ by at most 2^-24 (5.96e-8), one float32 step of a sample near full scale.
// - With Precision Factor 3, the overlap-add uses frames near the block edges, where the reduction divides by a
//   window that falls to about 6e-5, so the FFT error grows there: at most 1.04e-6.
const PROFILE_TOLERANCE = 1e-6
const SAMPLE_TOLERANCE = 6e-8
const EDGE_TOLERANCE = 1.1e-6

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const doubles = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const triangle = (i: number, period: number, amp: number) => amp * (4 * Math.abs((i % period) / period - 0.5) - 1)

/** xorshift32 noise in 1/32768 steps, then two triangle waves from `quiet` on, rounded to float32 once. */
function generate(spec: InputSpec): Float32Array[] {
  return spec.channels.map((ch) => {
    const out = new Float32Array(spec.frames)
    let x = ch.seed >>> 0
    for (let i = 0; i < spec.frames; i++) {
      x = (x ^ (x << 13)) >>> 0
      x = (x ^ (x >>> 17)) >>> 0
      x = (x ^ (x << 5)) >>> 0
      let v = (((x >>> 16) - 32768) / 32768) * ch.amp
      if (i >= spec.quiet) v = v + triangle(i, ch.period1, ch.amp1) + triangle(i, ch.period2, ch.amp2)
      out[i] = v
    }
    return out
  })
}

for (const c of cases) {
  test(`matches Noise Reduction: ${c.name}`, () => {
    const data = generate(c.input)
    const [ns, ne] = c.noiseSelection
    const profile = captureNoiseProfile(data, ns, ne + 1, c.settings)
    assert.ok(profile, 'a profile')
    assert.equal(profile.count, c.profile?.count)
    const half = c.settings.fftSize / 2
    for (const [key, ch, field] of [
      ['minL', 0, 'min'],
      ['maxL', 0, 'max'],
      ['rmsL', 0, 'rms'],
      ['minR', 1, 'min'],
      ['maxR', 1, 'max'],
      ['rmsR', 1, 'rms'],
    ] as const) {
      const stored = c.profile?.[key]
      if (typeof stored !== 'string') continue
      const want = doubles(stored)
      const got = profile.channels[ch][field].subarray(1, half)
      const limit = PROFILE_TOLERANCE * Math.max(...want)
      const bad = got.findIndex((v, k) => !(Math.abs(v - want[k]) <= limit))
      assert.equal(bad, -1, `${key} bin ${bad + 1}: ${got[bad]} vs ${want[bad]}`)
    }
    const [s, e] = c.selection
    applyNoiseReduction(data, s, e + 1, profile, c.settings)
    data.forEach((ch, i) => {
      const want = floats(c.expectedBase64[i])
      const limit = c.settings.precision <= 3 ? EDGE_TOLERANCE : SAMPLE_TOLERANCE
      const bad = ch.findIndex((v, j) => !(Math.abs(v - want[j]) <= limit))
      assert.equal(bad, -1, `channel ${i} frame ${bad}: ${ch[bad]} vs ${want[bad]}`)
    })
  })
}

test('the defaults are the ones Cool Edit loads', () => {
  assert.equal(noiseReductionDefaults.fftSize, 4096)
  assert.equal(noiseReductionDefaults.reduceByDb, 40)
  assert.equal(noiseReductionDefaults.precision, 7)
  assert.equal(noiseReductionDefaults.snapshots, 4000)
  assert.deepEqual(NOISE_REDUCTION_FFT_SIZES, [512, 1024, 2048, 3000, 4096, 6000, 8192, 12000, 16384, 24000])
})

test('the clamp holds the settings to the dialog limits', () => {
  const s = clampNoiseReduction({
    ...noiseReductionDefaults,
    fftSize: 777,
    snapshots: 2,
    precision: 1,
    reduceByDb: 500,
  })
  assert.equal(s.fftSize, 4096)
  assert.equal(s.snapshots, 8)
  assert.equal(s.precision, 3)
  assert.equal(s.reduceByDb, 100)
  assert.equal(clampNoiseReduction({ ...noiseReductionDefaults, reduceByDb: 0 }).reduceByDb, 1)
})

test('Get Profile needs a selection 129 frames longer than the FFT size', () => {
  const data = [new Float32Array(4000).fill(0.01)]
  const s = { ...noiseReductionDefaults, fftSize: 512, snapshots: 50 }
  assert.equal(captureNoiseProfile(data, 0, 640, s), null)
  assert.ok(captureNoiseProfile(data, 0, 641, s))
})

test('a profile of another FFT size is refused', () => {
  const data = [new Float32Array(4000).fill(0.01)]
  const s = { ...noiseReductionDefaults, fftSize: 512, snapshots: 50 }
  const profile = captureNoiseProfile(data, 0, 2000, s)
  assert.ok(profile)
  assert.throws(() => applyNoiseReduction(data, 0, 4000, profile, { ...s, fftSize: 1024 }))
})

test('an empty selection is left alone', () => {
  const data = [Float32Array.of(0.5, -0.25, 0.125)]
  const s = { ...noiseReductionDefaults, fftSize: 512 }
  const profile = captureNoiseProfile([new Float32Array(2000).fill(0.01)], 0, 2000, s)
  assert.ok(profile)
  applyNoiseReduction(data, 1, 1, profile, s)
  assert.deepEqual(Array.from(data[0]), [0.5, -0.25, 0.125])
})

test('a profile turns into plain arrays and back', () => {
  const s = { ...noiseReductionDefaults, fftSize: 512, snapshots: 50 }
  const profile = captureNoiseProfile([new Float32Array(2000).map((_, i) => 0.01 * Math.sin(i * 0.3))], 0, 2000, s)
  assert.ok(profile)
  const data = noiseProfileToData(profile)
  assert.ok(Array.isArray(data.channels[0].rms))
  assert.equal(data.channels[1].max.length, 256)
  assert.deepEqual(JSON.parse(JSON.stringify(data)), data)
  assert.deepEqual(noiseProfileFromData(data), profile)
})
