import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clamp,
  dbToFraction,
  formatNumber,
  fractionToDb,
  loopTimes,
  parseNumber,
  percentOf,
  radioIndex,
  selectionSeconds,
  sliderRange,
  sliderToValue,
  textToValue,
  valueToSlider,
  valueToText,
} from '../../../src/presentation/dialogs/common.ts'

test('clamp keeps a value in range and passes NaN to the minimum', () => {
  assert.equal(clamp(5, 0, 3), 3)
  assert.equal(clamp(-1, 0, 3), 0)
  assert.equal(clamp(2, 0, 3), 2)
  assert.equal(clamp(Number.NaN, 0, 3), 0)
})

test('parseNumber reads plain numbers, a comma decimal, and a trailing unit', () => {
  assert.equal(parseNumber('12.5'), 12.5)
  assert.equal(parseNumber(' -3 dB '), -3)
  assert.equal(parseNumber('70,7%'), 70.7)
  assert.equal(parseNumber('1e2'), 100)
  assert.equal(parseNumber(''), null)
  assert.equal(parseNumber('abc'), null)
  assert.equal(parseNumber('-'), null)
})

test('formatNumber trims trailing zeros and never writes -0', () => {
  assert.equal(formatNumber(70.7, 2), '70.7')
  assert.equal(formatNumber(100, 2), '100')
  assert.equal(formatNumber(-3.0129, 2), '-3.01')
  assert.equal(formatNumber(-0.001, 2), '0')
})

test('the linear slider maps both ways and clamps', () => {
  const spec = { min: -100, max: 0 }
  assert.equal(valueToSlider(-100, spec), 0)
  assert.equal(valueToSlider(0, spec), 100)
  assert.equal(valueToSlider(-50, spec), 50)
  assert.equal(valueToSlider(50, spec), 100)
  assert.equal(sliderToValue(25, spec), -75)
  assert.equal(sliderToValue(250, spec), 0)
})

test('the log slider puts the geometric middle at 50', () => {
  const spec = { min: 10, max: 1000, scale: 'log' as const }
  assert.ok(Math.abs(valueToSlider(100, spec) - 50) < 1e-9)
  assert.ok(Math.abs(sliderToValue(50, spec) - 100) < 1e-6)
})

test('sliderToValue rounds to the spec decimals', () => {
  assert.equal(sliderToValue(33.333, { min: 0, max: 10, decimals: 1 }), 3.3)
})

test('text and value convert both ways with a clamp', () => {
  const spec = { min: 0, max: 100, decimals: 1 }
  assert.equal(textToValue('70.7', spec), 70.7)
  assert.equal(textToValue('250', spec), 100)
  assert.equal(textToValue('-4', spec), 0)
  assert.equal(textToValue('nope', spec), null)
  assert.equal(valueToText(70.70001, spec), '70.7')
})

test('radioIndex returns the checked position, or -1', () => {
  assert.equal(radioIndex([false, true, false]), 1)
  assert.equal(radioIndex([false, false]), -1)
})

test('fraction and dB convert with amplitude math', () => {
  assert.ok(Math.abs(fractionToDb(0.707) - -3.0123) < 1e-3)
  assert.ok(Math.abs(dbToFraction(-3) - 0.70795) < 1e-4)
  assert.equal(fractionToDb(1), 0)
})

test('percentOf takes a share of the selection and rounds to whole samples', () => {
  assert.equal(percentOf(50, 48000), 24000)
  assert.equal(percentOf(33.3333, 100), 33)
})

test('loop times follow from frequency, period, or total cycles', () => {
  assert.deepEqual(loopTimes('period', 10, 8.75), { frequency: 0.1, period: 10, cycles: 0.875 })
  assert.deepEqual(loopTimes('frequency', 0.1, 8.75), { frequency: 0.1, period: 10, cycles: 0.875 })
  const c = loopTimes('cycles', 0.875, 8.75)
  assert.ok(Math.abs(c.period - 10) < 1e-9)
  assert.ok(Number.isFinite(loopTimes('frequency', 0, 5).period))
})

test('the graph length is the selection, or ten seconds with none', () => {
  assert.equal(selectionSeconds(48000, 48000), 1)
  assert.equal(selectionSeconds(0, 48000), 10)
})

test('sliderRange steps whole field units when the range spans 100 or more', () => {
  assert.deepEqual(sliderRange({ min: -5000, max: 5000, decimals: 3 }), { min: -5000, max: 5000 })
  assert.deepEqual(sliderRange({ min: -100, max: 100 }), { min: -100, max: 100 })
  assert.deepEqual(sliderRange({ min: 0, max: 100 }), { min: 0, max: 100 })
  assert.deepEqual(sliderRange({ min: -40, max: 40 }), { min: 0, max: 100 })
  assert.deepEqual(sliderRange({ min: 0.01, max: 30 }), { min: 0, max: 100 })
  assert.deepEqual(sliderRange({ min: 10, max: 1000, scale: 'log' }), { min: 0, max: 100 })
  assert.deepEqual(sliderRange({ min: 0, max: 5000, slider: { min: 0, max: 8000 } }), { min: 0, max: 8000 })
})

test('a slider range maps the value to its own units', () => {
  const spec = { min: -5000, max: 5000, decimals: 3 }
  const range = sliderRange(spec)
  assert.equal(valueToSlider(-1, spec, range), -1)
  assert.equal(sliderToValue(1234, spec, range), 1234)
  assert.equal(sliderToValue(9999, spec, range), 5000)
  const scaled = { min: -40, max: 40, slider: { min: 0, max: 8000 } }
  assert.equal(valueToSlider(0, scaled, scaled.slider), 4000)
  assert.equal(sliderToValue(4001, scaled, scaled.slider), 0.01)
})
