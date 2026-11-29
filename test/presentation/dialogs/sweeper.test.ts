import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sweepingPhaserDefaults } from '../../../src/domain/effects/sweeping-phaser.ts'
import { sliderToValue, textToValue, valueToSlider, sliderRange } from '../../../src/presentation/dialogs/common.ts'
import {
  DEPTH,
  MASTER_GAIN_DB,
  RATE_HZ,
  RESONANCE_Q,
  STEPPING_HZ,
  STEREO_PHASE,
  SWEEPS,
  SWEEP_GAIN_DB,
  centerRange,
  periodMs,
  rateFromPeriodMs,
  rateFromTempoBpm,
  sweeperStep,
  tempoBpm,
} from '../../../src/presentation/dialogs/sweeper.ts'

test('the sliders run over Cool Edit’s ranges', () => {
  assert.equal(sliderToValue(0, SWEEP_GAIN_DB.slider), -30)
  assert.equal(sliderToValue(100, SWEEP_GAIN_DB.slider), 30)
  assert.equal(sliderToValue(100, RESONANCE_Q.slider), 15)
  assert.equal(sliderToValue(100, DEPTH.slider), 10)
  assert.equal(sliderToValue(0, RATE_HZ.slider), 0.01)
  assert.equal(sliderToValue(100, RATE_HZ.slider), 100)
  assert.equal(sliderToValue(50, RATE_HZ.slider), 1)
  const center = centerRange(48000)
  assert.equal(sliderToValue(0, center.slider), 20)
  assert.equal(sliderToValue(100, center.slider), 24000)
  assert.equal(centerRange(44100).slider.max, 22050)
})

test('the boxes take values past the sliders, as presets hold them', () => {
  assert.equal(textToValue('36.1', SWEEP_GAIN_DB.edit), 36.1)
  assert.equal(valueToSlider(36.1, SWEEP_GAIN_DB.slider), 100)
  assert.equal(textToValue('-200', MASTER_GAIN_DB), -100)
  assert.equal(textToValue('315', STEREO_PHASE), 315)
  assert.equal(textToValue('0.1', STEPPING_HZ), 0.5)
  assert.equal(textToValue('0', RATE_HZ.edit), 0)
})

test('the period and tempo follow the rate, and set it back', () => {
  assert.equal(periodMs(0.15).toFixed(2), '6666.67')
  assert.equal(tempoBpm(0.15), 9)
  assert.ok(Math.abs(rateFromPeriodMs(200) - 5) < 1e-9)
  assert.ok(Math.abs(rateFromTempoBpm(120) - 2) < 1e-9)
  assert.equal(rateFromPeriodMs(0), RATE_HZ.edit.max)
  assert.equal(rateFromTempoBpm(-5), 0)
})

test('the sweep radios map to the three modes', () => {
  assert.deepEqual(SWEEPS, ['log', 'linear', 'steppedLog'])
})

test('the step is a copy of the settings', () => {
  const step = sweeperStep(sweepingPhaserDefaults)
  assert.equal(step.effect, 'sweeping-phaser')
  assert.deepEqual(step.params, sweepingPhaserDefaults)
  assert.notEqual(step.params, sweepingPhaserDefaults)
})

test('the sliders take the scroll ranges Cool Edit sets', () => {
  assert.deepEqual(sliderRange(SWEEP_GAIN_DB.slider), { min: -300, max: 300 })
  assert.deepEqual(sliderRange(RESONANCE_Q.slider), { min: 0, max: 1500 })
  assert.deepEqual(sliderRange(DEPTH.slider), { min: 0, max: 1000 })
  assert.deepEqual(sliderRange(RATE_HZ.slider), { min: 0, max: 30000 })
  assert.equal(Math.round(valueToSlider(1, RATE_HZ.slider, sliderRange(RATE_HZ.slider))), 15000)
  assert.deepEqual(sliderRange(centerRange(44100).slider), { min: 0, max: 10000 })
})
