import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { processChain } from '../../../src/domain/dsp.ts'
import {
  DYNAMICS_FACTORY_PRESETS,
  bandKernel,
  bandOf,
  curveAt,
  curveOutputDb,
  dynamicsChannels,
  dynamicsDefaults,
  kneeOf,
  kneePoints,
  parseDynamicsPreset,
  timeCoef,
  type DynamicsSettings,
} from '../../../src/domain/effects/dynamics.ts'
import { compressor } from '../../../src/domain/settings.ts'

// Reference output recorded from Cool Edit's Dynamics Processing. Inputs and outputs are full scale 1.0 floats. The reference
// run scales them to 16-bit range around the effect.
interface Spec {
  kind: 'sine' | 'burst'
  hz: number
  amp?: number
  n?: number
  segments?: [number, number][]
  sampleRate: number
}

interface Case {
  name: string
  group: string
  sampleRate: number
  channels: number
  length: number
  settings: {
    gainAttack: number
    gainRelease: number
    auto: number
    joint: number
    rms: number
    detAttack: number
    detRelease: number
    lookahead: number
    inGain: number
    outGain: number
    envOnly: number
    lowCut: number
    highCut: number
    splines: number
    gate: number
  }
  points: [number, number][]
  preset?: { name: string; string: string }
  curve?: { xs: number[]; ys: number[] }
  channelSpecs?: Spec[]
  inputBase64?: string[]
  compareCount?: number
  expectedAt: string[]
}

const cases: Case[] = JSON.parse(readFileSync(new URL('./dynamics-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const settingsOf = (c: Case): DynamicsSettings => ({
  points: c.points.map(([x, y]) => ({ x, y })),
  spline: c.settings.splines !== 0,
  attackMs: c.settings.gainAttack,
  releaseMs: c.settings.gainRelease,
  auto: c.settings.auto !== 0,
  jointChannels: c.settings.joint !== 0,
  detector: c.settings.rms !== 0 ? 'rms' : 'peak',
  detectorAttackMs: c.settings.detAttack,
  detectorReleaseMs: c.settings.detRelease,
  lookaheadMs: c.settings.lookahead,
  inputGainDb: c.settings.inGain,
  outputGainDb: c.settings.outGain,
  envelopeOnly: c.settings.envOnly !== 0,
  lowCutHz: c.settings.lowCut,
  highCutHz: c.settings.highCut,
  noiseGate: c.settings.gate !== 0,
})

// A sine, or a sine whose peak steps through the segments with the phase running on, rounded to float32.
function generate(s: Spec): Float32Array {
  if (s.kind === 'sine')
    return Float32Array.from(
      { length: s.n ?? 0 },
      (_, i) => (s.amp ?? 0) * Math.sin((2 * Math.PI * s.hz * i) / s.sampleRate),
    )
  const out: number[] = []
  for (const [db, count] of s.segments ?? [])
    for (let k = 0; k < count; k++)
      out.push(Math.pow(10, db / 20) * Math.sin((2 * Math.PI * s.hz * out.length) / s.sampleRate))
  return Float32Array.from(out)
}

// The first 64 samples, every 127th, and the last 64: the indices the trimmed fixture keeps for generated inputs.
function sampleIndices(n: number): number[] {
  const set = new Set<number>()
  for (let i = 0; i < Math.min(64, n); i++) set.add(i)
  for (let i = 0; i < n; i += 127) set.add(i)
  for (let i = Math.max(0, n - 64); i < n; i++) set.add(i)
  return [...set].toSorted((a, b) => a - b)
}

const inputOf = (c: Case) => (c.inputBase64 ? c.inputBase64.map(floats) : (c.channelSpecs ?? []).map(generate))

// Measured worst absolute errors against Cool Edit, on peaks of 0.1 to 0.5, rounded up:
// - Noise Gating with look-ahead: 6.3e-4. Cool Edit's low-pass keeps float32 values in its state, which drifts the level
//   by about 1.5e-4 dB. 1e-3 is that worst case rounded up.
// - Factory presets: 1.6e-5, from Cool Edit's float32 gain state with slow releases and steep curves.
// - The stereo case with the right channel above 0 dB: 4e-5. The exponent there is the level times the curve's slope.
// - Create Envelope Only: 5.5e-6, graph and expander curves: 3.8e-6, other gate cases: 7.6e-6.
// - Everything else: 1.0e-6, the float32 rounding of Cool Edit's gain.
function tolerance(c: Case): number {
  if (c.settings.gate !== 0 && c.settings.lookahead > 0 && c.group !== 'factory') return 1e-3
  if (c.name.includes('drives R above 0 dB')) return 1e-4
  if (c.group === 'factory') return 3e-5
  if (c.group === 'graph' || c.group === 'env-only' || c.group === 'gate-flag') return 1e-5
  return 2e-6
}

for (const c of cases) {
  test(`Dynamics Processing reference: ${c.name}`, async () => {
    const input = inputOf(c)
    const [first] = input
    assert.equal(first.length, c.length)
    const out = await processChain(input, c.sampleRate, [{ effect: 'dynamics', params: settingsOf(c) }], async () => {
      throw new Error('Dynamics doesn’t convolve.')
    })
    const indices = c.compareCount ? Array.from({ length: c.compareCount }, (_, i) => i) : sampleIndices(c.length)
    const tol = tolerance(c)
    c.expectedAt.forEach((b64, ch) => {
      const expected = floats(b64)
      assert.equal(expected.length, indices.length)
      let worst = 0
      indices.forEach((index, k) => {
        worst = Math.max(worst, Math.abs(out[ch][index] - expected[k]))
      })
      assert.ok(worst <= tol, `channel ${ch}: worst error ${worst} is above ${tol}`)
    })
  })
}

test('the curve matches the host graph at fractions 0, 0.01 ... 1, in graph units', () => {
  const withCurve = cases.filter((c) => c.curve)
  assert.ok(withCurve.length >= 4)
  for (const c of withCurve) {
    const s = settingsOf(c)
    // Straight lines agree to double rounding. The host's spline values are float32 results of its own bisection and
    // are up to 1.0e-3 graph units (1e-4 dB) away.
    const tol = s.spline ? 2e-3 : 1e-9
    c.curve?.ys.forEach((y, i) => {
      assert.ok(Math.abs(curveAt(s, c.curve?.xs[i] ?? 0) - y) <= tol, `${c.name} at ${c.curve?.xs[i]}`)
    })
  }
})

test('the default points are 1:1 below -20 dB and 2:1 above, with the host’s 999 factor', () => {
  assert.ok(Math.abs(curveAt(dynamicsDefaults, 0.8) - 799.2) < 1e-9)
  assert.ok(Math.abs(curveAt(dynamicsDefaults, 1) - 899.5) < 1e-9)
  assert.ok(Math.abs(curveOutputDb(dynamicsDefaults, 0) + 10.05) < 1e-9)
})

test('timeCoef leaves 1% of a step after the given time', () => {
  const c = timeCoef(10, 48000)
  assert.ok(Math.abs(c ** (0.01 * 48000) - 0.01) < 1e-9)
  assert.equal(timeCoef(0, 48000), 0)
})

test('band limiting is skipped only when low is under 20 Hz and high is above 0.49 of the sample rate', () => {
  assert.equal(bandOf(48000, 0, 24000), null)
  assert.equal(bandOf(48000, 19.9, 24000), null)
  assert.equal(bandOf(48000, 1, 1), null)
  assert.ok(bandOf(48000, 20, 24000))
  assert.ok(bandOf(48000, 0, 3000))
  assert.equal(bandOf(48000, 20, 20000)?.halfLength, 3)
})

test('the band filter half length comes from the low cut at 40 Hz and above, else the high cut', () => {
  assert.equal(bandOf(48000, 20, 24000)?.halfLength, 3)
  assert.equal(bandOf(48000, 300, 3000)?.halfLength, 240)
  assert.equal(bandOf(48000, 20, 1000)?.halfLength, 72)
  assert.equal(bandOf(48000, 100, 8000)?.halfLength, 256)
  assert.equal(bandOf(48000, 3000, 300)?.halfLength, 240)
  assert.equal(bandOf(48000, 4000, 12000)?.halfLength, 18)
  assert.equal(bandOf(48000, 4000, 12000)?.low, 4000 / 48000)
})

test('the Rickaby preset’s band filter has 7 taps and sums to almost 1', () => {
  const band = bandOf(48000, 20, 24000)
  assert.ok(band)
  const kernel = bandKernel(band)
  assert.equal(kernel.length, 7)
  const sum = kernel.reduce((a, b) => a + b, 0)
  assert.ok(sum > 0.99 && sum < 1)
})

test('a cutoff above Nyquist counts as Nyquist and swapped cutoffs are put in order', () => {
  assert.deepEqual(bandOf(44100, 20, 30000), bandOf(44100, 20, 22050))
  assert.deepEqual(bandOf(48000, 3000, 300), bandOf(48000, 300, 3000))
})

test('dynamicsChannels returns silence for empty input and leaves it alone', () => {
  assert.deepEqual(dynamicsChannels([], 48000, dynamicsDefaults), [])
  assert.deepEqual(dynamicsChannels([new Float32Array(0)], 48000, dynamicsDefaults), [new Float32Array(0)])
})

test('the right channel with Joint Channels on gets the left channel’s gain', () => {
  const loud = Float32Array.from({ length: 2000 }, (_, i) => 0.5 * Math.sin(i * 0.1))
  const quiet = Float32Array.from(loud, (v) => v * 0.01)
  const [l, r] = dynamicsChannels([Float32Array.from(loud), Float32Array.from(quiet)], 48000, {
    ...compressor,
    jointChannels: true,
  })
  const [monoLoud] = dynamicsChannels([Float32Array.from(loud)], 48000, { ...compressor, jointChannels: true })
  assert.deepEqual(l, monoLoud)
  assert.ok(Math.abs(r[1999] / quiet[1999] - l[1999] / loud[1999]) < 1e-5)
})

test('the last look-ahead samples read silence after the selection', () => {
  const x = new Float32Array(2000).fill(0.5)
  const [out] = dynamicsChannels([Float32Array.from(x)], 48000, { ...dynamicsDefaults, lookaheadMs: 3, lowCutHz: 0 })
  const [none] = dynamicsChannels([Float32Array.from(x)], 48000, { ...dynamicsDefaults, lookaheadMs: 0, lowCutHz: 0 })
  assert.ok(out[1999] > none[1999], 'the gain from after the end is the one that drops the level, so less is cut')
})

test('kneePoints draws one knee and kneeOf reads it back', () => {
  assert.deepEqual(kneePoints(-20, 2), dynamicsDefaults.points)
  assert.deepEqual(kneeOf(dynamicsDefaults.points), { thresholdDb: -20, ratio: 2 })
  assert.deepEqual(kneePoints(0, 3), [
    { x: 0, y: 0 },
    { x: 1000, y: 1000 },
  ])
  assert.deepEqual(kneeOf(kneePoints(0, 3)), { thresholdDb: 0, ratio: 1 })
  assert.equal(kneeOf(kneePoints(-30, 1000))?.ratio, Infinity)
})

test('kneeOf is null for any other shape', () => {
  assert.equal(kneeOf([]), null)
  assert.equal(
    kneeOf([
      { x: 0, y: 10 },
      { x: 1000, y: 1000 },
    ]),
    null,
  )
  assert.equal(
    kneeOf([
      { x: 0, y: 0 },
      { x: 500, y: 400 },
      { x: 1000, y: 900 },
    ]),
    null,
  )
  assert.equal(
    kneeOf([
      { x: 0, y: 0 },
      { x: 600, y: 600 },
      { x: 800, y: 700 },
      { x: 1000, y: 800 },
    ]),
    null,
  )
})

// ---------- Preset strings ----------

test('the 33 factory presets parse, with unique names and commas decoded', () => {
  assert.equal(DYNAMICS_FACTORY_PRESETS.length, 33)
  const names = DYNAMICS_FACTORY_PRESETS.map((t) => parseDynamicsPreset(t).name)
  assert.equal(new Set(names).size, 33)
  assert.equal(names[0], 'VocalComp, -24, +12dB, Fast')
  assert.ok(names.includes('RealAudio® Compander'))
  assert.ok(names.every((n) => !n.includes('«')))
})

test('the factory presets are the ones in the reference cases, in the same order', () => {
  const factory = cases.filter((c) => c.group === 'factory')
  assert.equal(factory.length, 33)
  factory.forEach((c, i) => {
    const parsed = parseDynamicsPreset(DYNAMICS_FACTORY_PRESETS[i])
    assert.equal(parsed.name, c.name)
    assert.deepEqual(parsed.params, settingsOf(c))
  })
})

test('the Rickaby preset string reads as its settings', () => {
  const rickaby = cases.find((c) => c.preset?.name === compressor.name)
  assert.ok(rickaby?.preset)
  const { name, params } = parseDynamicsPreset(rickaby.preset.string)
  const { name: _, ...settings } = compressor
  assert.equal(name, compressor.name)
  assert.deepEqual(params, settings)
  assert.deepEqual(params, settingsOf(rickaby))
})

test('an old preset with only five fields keeps the defaults for the rest', () => {
  const { params } = parseDynamicsPreset('Old,3,4,0,0,804,43,900,900,1000,1000,1,500,1,0,1')
  assert.equal(params.attackMs, 1)
  assert.equal(params.releaseMs, 500)
  assert.equal(params.detector, 'rms')
  assert.equal(params.detectorReleaseMs, dynamicsDefaults.detectorReleaseMs)
  assert.equal(params.highCutHz, 24000)
  assert.equal(params.noiseGate, false)
})

test('a preset string with a bad shape throws', () => {
  assert.throws(() => parseDynamicsPreset(''), /not a Cool Edit preset/)
  assert.throws(() => parseDynamicsPreset('x,3,1,0,0,1'), /at least 2/)
  assert.throws(() => parseDynamicsPreset('x,3,2,0,0'), /number of fields/)
  assert.throws(() => parseDynamicsPreset('x,3,2,0,0,2000,5'), /whole numbers from 0 to 1000/)
  assert.throws(() => parseDynamicsPreset('x,3,2,500,0,100,5'), /out of order/)
  assert.throws(() => parseDynamicsPreset('x,3,2,0,0,1000,1000,a'), /field 1 must be a number/)
  assert.throws(() => parseDynamicsPreset(`x,3,2,0,0,1000,1000${',0'.repeat(16)}`), /number of fields/)
})
