import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BAND_IDS,
  DB_SPEC,
  GAIN_SLIDER_SPEC,
  HZ_SPEC,
  WIDTH_SPEC,
  bandFreqSpec,
  highShelfSpec,
  lowShelfSpec,
  readoutDecimals,
  responseCurve,
  steps,
  widthUnit,
  withBand,
  withConstantQ,
} from '../../../src/presentation/dialogs/para.ts'
import {
  parametricEqualizerDefaults,
  parametricEqualizerResponseDb,
} from '../../../src/domain/effects/parametric-equalizer.ts'
import { sliderToValue, textToValue, valueToSlider, sliderRange } from '../../../src/presentation/dialogs/common.ts'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('there are five band rows', () => {
  assert.equal(BAND_IDS.length, 5)
  assert.equal(BAND_IDS.length, parametricEqualizerDefaults.bands.length)
})

test('the shelf sliders run 1 Hz to a quarter of the rate and 1 kHz to Nyquist, on a log scale', () => {
  assert.deepEqual(lowShelfSpec(48000), {
    min: 1,
    max: 12000,
    scale: 'log',
    decimals: 3,
    slider: { min: 0, max: 10000 },
  })
  assert.deepEqual(highShelfSpec(48000), {
    min: 1000,
    max: 24000,
    scale: 'log',
    decimals: 3,
    slider: { min: 0, max: 10000 },
  })
  close(sliderToValue(50, lowShelfSpec(40000)), 100, 1e-3)
})

test('the band sliders run 20 Hz to Nyquist on a log scale', () => {
  const s = bandFreqSpec(44100)
  assert.equal(s.min, 20)
  assert.equal(s.max, 22050)
  close(valueToSlider(20 * Math.sqrt(22050 / 20), s), 50, 1e-9)
})

test('the gain sliders cover ±48 dB', () => {
  assert.equal(GAIN_SLIDER_SPEC.min, -48)
  assert.equal(GAIN_SLIDER_SPEC.max, 48)
})

test('slider readouts keep fewer decimals as the number grows', () => {
  assert.equal(readoutDecimals(12.3456), 3)
  assert.equal(readoutDecimals(-99.9), 3)
  assert.equal(readoutDecimals(250), 2)
  assert.equal(readoutDecimals(5000), 1)
  assert.equal(readoutDecimals(15000), 0)
})

test('fields take any number and never give NaN', () => {
  assert.equal(textToValue('abc', DB_SPEC), null)
  assert.equal(textToValue('-60 dB', DB_SPEC), -60)
  assert.equal(textToValue('1e9', HZ_SPEC), HZ_SPEC.max)
  assert.equal(textToValue('-3', WIDTH_SPEC), 0)
})

test('the width unit follows the radio', () => {
  assert.equal(widthUnit(true), 'Q')
  assert.equal(widthUnit(false), 'Hz')
})

test('switching to Constant Width turns each Q into Hz, and back', () => {
  const p = withBand(structuredClone(parametricEqualizerDefaults), 1, { frequencyHz: 1000, width: 4 })
  const w = withConstantQ(p, false)
  assert.equal(w.constantQ, false)
  assert.equal(w.bands[1].width, 250)
  assert.equal(w.bands[0].width, 25)
  const q = withConstantQ(w, true)
  assert.equal(q.bands[1].width, 4)
  assert.equal(p.bands[1].width, 4)
})

test('switching holds the old width to 0.0001..10000 first', () => {
  const p = withBand(structuredClone(parametricEqualizerDefaults), 0, { frequencyHz: 100, width: 0 })
  assert.equal(withConstantQ(p, false).bands[0].width, 100 / 0.0001)
  const big = withBand(p, 0, { width: 1e9 })
  assert.equal(withConstantQ(big, false).bands[0].width, 100 / 10000)
})

test('switching to the mode already on changes nothing', () => {
  const p = structuredClone(parametricEqualizerDefaults)
  assert.equal(withConstantQ(p, true), p)
})

test('withBand changes one band and leaves the input alone', () => {
  const p = structuredClone(parametricEqualizerDefaults)
  const q = withBand(p, 2, { enabled: true, gainDb: 6 })
  assert.deepEqual(q.bands[2], { ...p.bands[2], enabled: true, gainDb: 6 })
  assert.deepEqual(q.bands[1], p.bands[1])
  assert.equal(p.bands[2].enabled, false)
})

test('the response curve samples the equalizer from 20 Hz to Nyquist', () => {
  const p = withBand(structuredClone(parametricEqualizerDefaults), 2, { enabled: true, gainDb: 12 })
  const c = responseCurve(p, 48000, 100)
  assert.equal(c.length, 100)
  close(c[0].x, 20, 1e-6)
  close(c[99].x, 24000, 1e-6)
  for (const pt of c) close(pt.y, parametricEqualizerResponseDb(p, pt.x, 48000))
})

test('the curve holds to the graph and stays finite', () => {
  const p = { ...structuredClone(parametricEqualizerDefaults), masterGainDb: 500 }
  for (const pt of responseCurve(p, 48000, 10)) assert.equal(pt.y, 48)
})

test('steps runs the Parametric Equalizer on a copy of the settings', () => {
  const p = structuredClone(parametricEqualizerDefaults)
  const s = steps(p)
  assert.equal(s.length, 1)
  assert.equal(s[0].effect, 'parametric-equalizer')
  assert.deepEqual(s[0].params, p)
  assert.notEqual(s[0].params, p)
})

test('the gain sliders step 0.1 dB and the frequency sliders run 0..10000 on a log scale', () => {
  assert.deepEqual(sliderRange(GAIN_SLIDER_SPEC), { min: -480, max: 480 })
  assert.equal(valueToSlider(-12, GAIN_SLIDER_SPEC, sliderRange(GAIN_SLIDER_SPEC)), -120)
  const hz = bandFreqSpec(48000)
  assert.deepEqual(sliderRange(hz), { min: 0, max: 10000 })
  assert.equal(Math.round(valueToSlider(Math.sqrt(20 * 24000), hz, sliderRange(hz))), 5000)
})
