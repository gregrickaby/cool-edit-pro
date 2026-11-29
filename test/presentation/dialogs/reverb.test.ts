import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reverbDefaults } from '../../../src/domain/effects/reverb.ts'
import { sliderToValue, textToValue, valueToSlider, sliderRange } from '../../../src/presentation/dialogs/common.ts'
import {
  ABSORPTION_MS,
  ATTACK_MS,
  DRY_PERCENT,
  PERCEPTION,
  TOTAL_MS,
  WET_PERCENT,
  reverbStep,
} from '../../../src/presentation/dialogs/reverb.ts'

test('the edit boxes clamp as Cool Edit does', () => {
  assert.equal(textToValue('20000', TOTAL_MS.edit), 10000)
  assert.equal(textToValue('1', ATTACK_MS.edit), 2)
  assert.equal(textToValue('12.34', ATTACK_MS.edit), 12.3)
  assert.equal(textToValue('5', ABSORPTION_MS.edit), 10)
  assert.equal(textToValue('5000', ABSORPTION_MS.edit), 4000)
  assert.equal(textToValue('300', PERCEPTION.edit), 200)
  assert.equal(textToValue('300', DRY_PERCENT.edit), 200)
  assert.equal(textToValue('600', WET_PERCENT.edit), 500)
})

test('the sliders run over their own ranges', () => {
  assert.equal(sliderToValue(0, TOTAL_MS.slider), 20)
  assert.equal(sliderToValue(100, TOTAL_MS.slider), 6000)
  assert.equal(sliderToValue(100, ATTACK_MS.slider), 200)
  assert.equal(valueToSlider(9000, TOTAL_MS.slider), 100)
})

test('the step turns Combine off on mono files', () => {
  assert.equal(reverbStep(reverbDefaults, 2).params.combine, true)
  assert.equal(reverbStep(reverbDefaults, 1).params.combine, false)
  assert.equal(reverbStep({ ...reverbDefaults, combine: false }, 2).params.combine, false)
})

test('the attack slider steps 0.1 ms', () => {
  assert.deepEqual(sliderRange(ATTACK_MS.slider), { min: 0, max: 2000 })
})
