import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sliderToValue, textToValue, valueToSlider, sliderRange } from '../../../src/presentation/dialogs/common.ts'
import { DECAY_MS, PERCENT, ROOM, highCutHz, lowCutHz } from '../../../src/presentation/dialogs/litverb.ts'

test('the edit boxes clamp as Cool Edit does', () => {
  assert.equal(textToValue('0', ROOM.edit), 1)
  assert.equal(textToValue('500', ROOM.edit), 100)
  assert.equal(textToValue('10', DECAY_MS.edit), 20)
  assert.equal(textToValue('9000', DECAY_MS.edit), 6000)
  assert.equal(textToValue('150', PERCENT.edit), 100)
  assert.equal(textToValue('-5', PERCENT.edit), 0)
})

test('the cutoff sliders stop at Nyquist, or at 20 kHz and 4 kHz', () => {
  assert.equal(sliderToValue(100, highCutHz(48000).slider), 20000)
  assert.equal(sliderToValue(100, highCutHz(22050).slider), 11025)
  assert.equal(sliderToValue(100, lowCutHz(48000).slider), 4000)
  assert.equal(sliderToValue(100, lowCutHz(6000).slider), 3000)
  assert.equal(sliderToValue(0, lowCutHz(48000).slider), 20)
})

test('a cutoff box takes values past its slider, which stays at its end', () => {
  assert.equal(textToValue('10000', lowCutHz(48000).edit), 10000)
  assert.equal(valueToSlider(10000, lowCutHz(48000).slider), 100)
})

test('the room size slider runs 1..100', () => {
  assert.deepEqual(sliderRange(ROOM.slider), { min: 1, max: 100 })
  assert.equal(valueToSlider(40, ROOM.slider, sliderRange(ROOM.slider)), 40)
})
