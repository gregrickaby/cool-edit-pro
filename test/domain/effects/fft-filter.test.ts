import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { directConvolve } from '../../../src/domain/convolve.ts'
import { processChain } from '../../../src/domain/dsp.ts'
import {
  FFT_SIZES,
  FILTER_WINDOWS,
  curveValue,
  designKernel,
  fftFilterDefaults,
  gainAt,
  parseFilterPreset,
  FILTER_FACTORY_PRESETS,
  roundUpFftSize,
  applyFftFilterVariable,
  morphBreakpoints,
  transitionResponse,
  variableWindowTable,
} from '../../../src/domain/effects/fft-filter.ts'
import type { FftFilterSettings } from '../../../src/domain/effects/fft-filter.ts'
import { parsePresetFile } from '../../../src/domain/presets.ts'
import { fftCurve } from '../../../src/domain/settings.ts'

// Reference output recorded from Cool Edit's FFT Filter.
interface Case {
  kind: 'curve' | 'impulse' | 'sine'
  preset: {
    name: string
    mode: 'passive' | 'logarithmic'
    min: number
    max: number
    fftSize: number
    window: number
    logScale: boolean
    spline: boolean
    points: { initial: [number, number][] }
  }
  sampleRate: number
  length: number
  queryFractions?: number[]
  values?: number[]
  expectedBase64?: string | null
  half?: boolean
  sameAsSampleRate?: number
  channelSpecs?: { hz: number; amp: number; sampleRate: number; n: number }[]
  sampleIndices?: number[]
  expectedAt?: string[]
}

const cases: Case[] = JSON.parse(readFileSync(new URL('./filter-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const settings = (c: Case): FftFilterSettings => ({
  mode: c.preset.mode,
  min: c.preset.min,
  max: c.preset.max,
  fftSize: c.preset.fftSize,
  window: FILTER_WINDOWS[c.preset.window],
  logScale: c.preset.logScale,
  spline: c.preset.spline,
  points: c.preset.points.initial.map(([x, y]) => ({ x, y })),
})

// Straight lines match the evaluator to 1e-10 (the largest error measured is 6e-11, in y units of 0..100).
const LINE_TOLERANCE = 1e-9
// The evaluator solves the spline's cubic with single-precision steps, so x is off by about a float32 step (1e-4 near
// 4000). Where the curve climbs 100 units in one x unit that becomes 4e-4 in y (measured worst), which is 1e-4 dB at
// -15..+15 dB.
const SPLINE_TOLERANCE = 1e-3
// The reference kernel comes from a float32 FFT, so its taps carry round-off of about 3e-8 (it is not exactly
// symmetric). The worst error measured is 6e-8, so 1e-7 holds with little margin to spare.
const KERNEL_TOLERANCE = 1e-7
// A float32 convolution of 0.5-amplitude sines through a 2k to 8k tap kernel: the worst error measured is 1.5e-7,
// about 2.5 float32 steps at that level. The tolerance is 5e-7.
const SINE_TOLERANCE = 5e-7

test('curve tables match Cool Edit’s evaluator', () => {
  const curves = cases.filter((c) => c.kind === 'curve')
  assert.equal(curves.length, 16)
  for (const c of curves) {
    const p = settings(c)
    const fractions = c.queryFractions ?? []
    fractions.forEach((f, i) => {
      const got = curveValue(p, f)
      const want = c.values?.[i] ?? NaN
      assert.ok(
        Math.abs(got - want) <= (c.preset.spline ? SPLINE_TOLERANCE : LINE_TOLERANCE),
        `${c.preset.name} f=${f}: ${got} vs ${want}`,
      )
    })
  }
})

test('kernels match Cool Edit’s convolver', () => {
  const impulses = cases.filter((c) => c.kind === 'impulse')
  let checked = 0
  let worst = 0
  for (const c of impulses) {
    const source = c.expectedBase64
      ? c
      : impulses.find((o) => o.preset.name === c.preset.name && o.sampleRate === c.sameAsSampleRate)
    assert.ok(source?.expectedBase64, c.preset.name)
    const want = floats(source.expectedBase64)
    const got = designKernel(settings(c))
    assert.equal(got.length, c.preset.fftSize + 1)
    const n = source.half ? want.length : got.length
    for (let i = 0; i < n; i++) {
      const err = Math.abs(got[i] - want[i])
      worst = Math.max(worst, err)
      assert.ok(err <= KERNEL_TOLERANCE, `${c.preset.name} tap ${i}: ${got[i]} vs ${want[i]}`)
    }
    checked++
  }
  assert.equal(checked, 20)
  assert.ok(worst > 0)
})

test('the kernel is symmetric about the centre tap, and the outer taps are 0', () => {
  const k = designKernel({ ...fftFilterDefaults, fftSize: 256 })
  assert.equal(k.length, 257)
  assert.equal(k[0], 0)
  assert.equal(k[256], 0)
  for (let i = 0; i < 128; i++) assert.equal(k[128 - i], k[128 + i])
})

test('a flat curve passes a sine unchanged', async () => {
  const flat: FftFilterSettings = {
    ...fftFilterDefaults,
    points: [
      { x: 0, y: 100 },
      { x: 4096, y: 100 },
    ],
  }
  const x = Float32Array.from({ length: 4096 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 44100))
  const [out] = await processChain([x], 44100, [{ effect: 'fft-filter', params: flat }], directConvolve)
  // Away from the edges the output is the input, to the Blackman window's error (1e-6 or less).
  for (let i = 1024; i < 3072; i++) assert.ok(Math.abs(out[i] - x[i]) < 1e-5, String(i))
})

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`)

test('gain: linear in y between Min and Max, as % or as dB', () => {
  near(gainAt({ mode: 'passive', min: 0, max: 100 }, 100), 1)
  near(gainAt({ mode: 'passive', min: 0, max: 100 }, 50), 0.5)
  near(gainAt({ mode: 'passive', min: 0, max: 200 }, 50), 1)
  near(gainAt({ mode: 'logarithmic', min: -15, max: 15 }, 50), 1)
  near(gainAt({ mode: 'logarithmic', min: -15, max: 15 }, 25), Math.pow(10, -7.5 / 20))
  near(gainAt({ mode: 'logarithmic', min: -15, max: 15 }, 100), Math.pow(10, 15 / 20))
})

test('curve edges: left of the first point, past the last point, two points on one x', () => {
  const p = {
    spline: false,
    logScale: false,
    points: [
      { x: 100, y: 10 },
      { x: 200, y: 20 },
      { x: 200, y: 60 },
    ],
  }
  assert.equal(curveValue(p, 0), 10)
  assert.equal(curveValue(p, 150 / 4095), 15)
  assert.equal(
    curveValue(
      {
        ...p,
        points: [
          { x: 0, y: 5 },
          { x: 100, y: 7 },
        ],
      },
      1,
    ),
    0,
  )
  const spline = {
    ...p,
    spline: true,
    points: [
      { x: 0, y: 30 },
      { x: 4096, y: 70 },
    ],
  }
  assert.ok(Math.abs(curveValue(spline, 0.5) - (30 + ((70 - 30) * (4095 * 0.5)) / 4096)) < 1e-9)
})

test('FFT sizes round up to the next entry of the list', () => {
  assert.equal(roundUpFftSize(100), 128)
  assert.equal(roundUpFftSize(2048), 2048)
  assert.equal(roundUpFftSize(2049), 2560)
  assert.equal(roundUpFftSize(99999), 24000)
  assert.equal(FFT_SIZES.length, 25)
})

// Direct-form convolution, fine for these test signals. Output n is the convolution at n + latency, with zeros outside.

test('sines through processChain match the reference output, edges included', async () => {
  const sines = cases.filter((c) => c.kind === 'sine')
  assert.equal(sines.length, 7)
  let compared = 0
  for (const c of sines) {
    const specs = c.channelSpecs ?? []
    const input = specs.map((s) =>
      Float32Array.from({ length: s.n }, (_, i) => s.amp * Math.sin((2 * Math.PI * s.hz * i) / s.sampleRate)),
    )
    const out = await processChain(input, c.sampleRate, [{ effect: 'fft-filter', params: settings(c) }], directConvolve)
    const indices = c.sampleIndices ?? []
    out.forEach((channel, ch) => {
      const want = floats(c.expectedAt?.[ch] ?? '')
      indices.forEach((idx, j) => {
        assert.ok(
          Math.abs(channel[idx] - want[j]) <= SINE_TOLERANCE,
          `${c.preset.name} ch${ch} [${idx}]: ${channel[idx]} vs ${want[j]}`,
        )
        compared++
      })
    })
  }
  assert.ok(compared > 1000)
})

// ---------- Presets ----------

test('the Rickaby version 1 preset migrates to Cool Edit units', () => {
  const v1 = {
    format: 'cool-edit-pro-preset',
    version: 1,
    effect: 'fft-filter',
    name: 'Rickaby (Gump - FFT)',
    params: {
      spline: true,
      points: [
        { hz: 20, y: 0.5726141 },
        { hz: 346, y: 0.5684648 },
        { hz: 444.8, y: 0.9253112 },
        { hz: 1346.8, y: 0.93361 },
        { hz: 4138.4, y: 0.9294606 },
        { hz: 4200, y: 0.5726141 },
        { hz: 24000, y: 0.5684648 },
      ],
    },
  }
  const [p] = parsePresetFile(JSON.stringify(v1)).presets
  assert.equal(p.effect, 'fft-filter')
  const { name: _name, ...expected } = fftCurve
  assert.deepEqual(p.params, expected)
  assert.deepEqual(
    (p.params as FftFilterSettings).points.map((q) => [q.x, q.y]),
    [
      [3, 19],
      [59, 18],
      [76, 85],
      [230, 87],
      [706, 86],
      [717, 19],
      [4096, 18],
    ],
  )
  assert.equal((p.params as FftFilterSettings).mode, 'logarithmic')
  assert.equal((p.params as FftFilterSettings).fftSize, 4096)
  assert.equal((p.params as FftFilterSettings).window, 'blackman')
})

const ONHOLD_EQ =
  'OnHold EQ,3,6,0,0,1336,0,1337,100,3045,100,3046,0,4096,0,6,0,0,1336,0,1337,100,3045,100,3046,0,4096,0,1,0,1024,1,2,0,0,1000,100,3,0,100,-15,15,2048,1,0,1,0,48000'
const SHALLOW =
  'Underwater- Shallow,3,4,0,50,1726,50,2545,0,4096,0,4,0,50,1726,50,2545,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,1,44100'
const RECEIVER =
  'Telephone - Receiver,3,9,0,0,1539,0,1966,6,2205,12,2375,25,2504,50,2952,50,3085,0,4096,0,10,0,0,1539,0,1540,6,1958,11,2205,18,2375,30,2504,50,2952,50,3085,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100'

test('reads Cool Edit preset strings', () => {
  const eq = parseFilterPreset(ONHOLD_EQ)
  assert.equal(eq.name, 'OnHold EQ')
  assert.deepEqual(eq.params, {
    mode: 'passive',
    min: 0,
    max: 100,
    fftSize: 2048,
    window: 'blackman',
    logScale: true,
    spline: false,
    points: [
      { x: 0, y: 0 },
      { x: 1336, y: 0 },
      { x: 1337, y: 100 },
      { x: 3045, y: 100 },
      { x: 3046, y: 0 },
      { x: 4096, y: 0 },
    ],
  })
  const shallow = parseFilterPreset(SHALLOW).params
  assert.deepEqual(
    [shallow.min, shallow.max, shallow.fftSize, shallow.logScale, shallow.spline],
    [0, 200, 8192, true, true],
  )
  assert.equal(shallow.points.length, 4)
  const receiver = parseFilterPreset(RECEIVER).params
  assert.equal(receiver.points.length, 9)
  assert.deepEqual(receiver.points[8], { x: 4096, y: 0 })
  assert.equal(receiver.spline, false)
})

test('a logarithmic string uses the logarithmic Min and Max', () => {
  const p = parseFilterPreset(ONHOLD_EQ.replace(',1,0,1024,1,2,', ',2,0,1024,1,2,')).params
  assert.deepEqual([p.mode, p.min, p.max], ['logarithmic', -15, 15])
})

test('bad Cool Edit strings are refused with a readable message', () => {
  assert.throws(() => parseFilterPreset(''), /FFT Filter preset/)
  assert.throws(() => parseFilterPreset('Name,3,2,0,0'), /FFT Filter preset/)
  assert.throws(() => parseFilterPreset(ONHOLD_EQ.replace(',2048,1,0,1,0,48000', ',2049,1,0,1,0,48000')), /FFT size/)
})

test('a preset string says whether Lock to Constant Filter is on', () => {
  assert.equal(parseFilterPreset(ONHOLD_EQ).locked, true)
  assert.equal(parseFilterPreset(ONHOLD_EQ.replace(',1,0,1024,1,2,', ',1,0,1024,0,2,')).locked, false)
})

test('the 21 factory presets parse, and only Inharmonic Resonance Slide is time-variable', () => {
  assert.equal(FILTER_FACTORY_PRESETS.length, 21)
  const parsed = FILTER_FACTORY_PRESETS.map((s) => parseFilterPreset(s))
  assert.equal(new Set(parsed.map((p) => p.name)).size, 21)
  assert.deepEqual(
    parsed.filter((p) => !p.locked).map((p) => p.name),
    ['Inharmonic Resonance Slide'],
  )
  const onHold = parsed.find((p) => p.name === 'OnHold 400-->4k')!.params
  assert.equal(onHold.logScale, true)
  assert.deepEqual(
    onHold.points.map((p) => p.x),
    [0, 1780, 1781, 3094, 3095, 4096],
  )
})

// ---------- Lock to Constant Filter off ----------

// Reference output recorded from Cool Edit's FFT Filter, with Lock to Constant Filter off. Inputs and outputs are
// 16-bit.
interface VariableCase {
  label: string
  preset: string
  sampleRate: number
  frames: number
  inputBase64: string[]
  expectedBase64: string[]
  breakpoints: { initial: number[]; final: number[] }
  windowTableBase64?: string
}

const variableCases: VariableCase[] = JSON.parse(
  readFileSync(new URL('./fft-filter-variable-cases.json', import.meta.url), 'utf8'),
).cases

const int16s = (b64: string) => {
  const bytes = Buffer.from(b64, 'base64')
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2)
}
const float32s = (b64: string) => {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
}

test('time-variable presets keep their final curve, transition curve, Morph and precision', () => {
  const slide = parseFilterPreset(FILTER_FACTORY_PRESETS.find((s) => s.startsWith('Inharmonic Resonance Slide,'))!)
  assert.equal(slide.locked, false)
  const v = slide.params.variable!
  assert.equal(v.morph, true)
  assert.equal(v.precision, 4096)
  assert.ok(v.finalPoints.length >= 2)
  assert.ok(v.transitionPoints.length >= 2)
  assert.equal(parseFilterPreset(ONHOLD_EQ).params.variable, undefined)
})

test('an unlocked preset refuses a precision outside 1 to half the FFT size', () => {
  const unlocked = ONHOLD_EQ.replace(',1,0,1024,1,2,', ',1,0,1024,0,2,')
  assert.equal(parseFilterPreset(unlocked).params.variable!.precision, 1024)
  assert.throws(() => parseFilterPreset(unlocked.replace(',1,0,1024,0,2,', ',1,0,0,0,2,')), /Precision/)
  assert.throws(() => parseFilterPreset(unlocked.replace(',1,0,1024,0,2,', ',1,0,1025,0,2,')), /Precision/)
})

test('window tables match Cool Edit', () => {
  for (const c of variableCases.filter((w) => w.windowTableBase64)) {
    const p = parseFilterPreset(c.preset).params
    const want = float32s(c.windowTableBase64!)
    const got = variableWindowTable(p.window, p.fftSize)
    assert.equal(got.length, want.length, c.label)
    for (let i = 0; i < want.length; i++) assert.equal(got[i], want[i], `${c.label} [${i}]`)
  }
})

test('Morph breakpoints match Cool Edit', () => {
  for (const c of variableCases) {
    const p = parseFilterPreset(c.preset).params
    const { initial, final } = morphBreakpoints(p)
    assert.deepEqual(Array.from(initial), c.breakpoints.initial, `${c.label} initial`)
    assert.deepEqual(Array.from(final), c.breakpoints.final, `${c.label} final`)
  }
})

// The host FFT rounds to float32 in a different order than Cool Edit's FFT, so a sample that lands near a
// truncation step can come out one 16-bit step off.
test('time-variable output matches Cool Edit within one 16-bit step', () => {
  for (const c of variableCases) {
    const p = parseFilterPreset(c.preset).params
    const input = c.inputBase64.map((b) => Float32Array.from(int16s(b), (v) => v / 32768))
    const out = applyFftFilterVariable(input, p)
    let misses = 0
    for (const [ch, b] of c.expectedBase64.entries()) {
      const want = int16s(b)
      assert.equal(out[ch].length, want.length, c.label)
      for (let i = 0; i < want.length; i++) {
        const d = Math.abs(out[ch][i] * 32768 - want[i])
        assert.ok(d <= 1, `${c.label} ch ${ch} [${i}]: ${out[ch][i] * 32768} vs ${want[i]}`)
        if (d) misses++
      }
    }
    assert.ok(misses <= c.frames * c.expectedBase64.length * 0.002, `${c.label}: ${misses} misses`)
  }
})

test('processChain runs an unlocked preset on the time-variable path', async () => {
  const c = variableCases.find((v) => v.label === 'Inharmonic Resonance Slide')!
  const p = parseFilterPreset(c.preset).params
  const input = c.inputBase64.map((b) => Float32Array.from(int16s(b), (v) => v / 32768))
  const [got] = await processChain(input, c.sampleRate, [{ effect: 'fft-filter', params: p }], directConvolve)
  assert.deepEqual(got, applyFftFilterVariable(input, p)[0])
})

const responseSettings = (morph: boolean): FftFilterSettings => ({
  ...fftFilterDefaults,
  mode: 'logarithmic',
  min: -30,
  max: 6,
  fftSize: 128,
  spline: false,
  logScale: false,
  points: [
    { x: 0, y: 20 },
    { x: 4096, y: 20 },
  ],
  variable: {
    finalPoints: [
      { x: 0, y: 80 },
      { x: 2048, y: 40 },
      { x: 4096, y: 40 },
    ],
    transitionPoints: [
      { x: 0, y: 0 },
      { x: 1000, y: 100 },
    ],
    morph,
    precision: 64,
  },
})

test('the transition response at mix 0 is the initial curve through the Passive range, highest frequency first', () => {
  const r = transitionResponse(responseSettings(false), { min: 0, max: 100 }, 0)
  assert.equal(r.length, 64)
  for (const v of r) assert.ok(Math.abs(v - 0.2) < 1e-6)
})

test('the transition response at mix 1 without Morph is the final curve, as a gain of the Passive formula', () => {
  const r = transitionResponse(responseSettings(false), { min: 0, max: 200 }, 1)
  // The final curve is 40 % of the graph at the top, so (40 * 0.01 * 200) % = 0.8.
  assert.ok(Math.abs(r[0] - 0.8) < 1e-6)
  // Lowest bin, at DC: 80 % of the graph, 1.6.
  assert.ok(Math.abs(r[63] - 1.6) < 1e-6)
})

test('without Morph the transition response mixes each bin between the curves', () => {
  const r = transitionResponse(responseSettings(false), { min: 0, max: 100 }, 0.5)
  assert.ok(Math.abs(r[0] - 0.3) < 1e-6)
})

test('with Morph the transition response is the graph fraction of the moved parts, skipping uncovered bins', () => {
  const p = responseSettings(true)
  const r = transitionResponse(p, { min: 0, max: 200 }, 1)
  const { final } = morphBreakpoints({ ...p, mode: 'passive', min: 0, max: 200 })
  for (let j = 0; j < r.length; j++) {
    if (j < final[0] || j >= final[21]) assert.ok(Number.isNaN(r[j]), `bin ${j}`)
  }
  // The top bin sits on the flat part of the final curve: 40 % of the graph.
  assert.ok(Math.abs(r[0] - 0.4) < 1e-6)
  assert.ok(r.some((v) => Number.isFinite(v)))
})
