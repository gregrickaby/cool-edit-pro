import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DELAY_SPEC,
  DURATION_SPEC,
  INTENSITY_SLIDER_SPEC,
  INTENSITY_SPEC,
  NOISE_STYLES,
  defaultNoise,
  initialNoise,
  noiseStep,
  usesDelay,
} from '../../../src/presentation/dialogs/noise.ts'
import { sliderToValue, textToValue, valueToSlider, sliderRange } from '../../../src/presentation/dialogs/common.ts'

test('the defaults match the dialog: brown, spatial stereo at 500 µs, intensity 12, 10 seconds', () => {
  assert.deepEqual(defaultNoise(), { color: 0, style: 0, delayUs: 500, intensity: 12, durationSec: 10 })
})

test('the intensity field takes 1 and up, capped at 1000; the slider runs from 2 to 40', () => {
  assert.equal(textToValue('0.5', INTENSITY_SPEC), 1)
  assert.equal(textToValue('99', INTENSITY_SPEC), 99)
  assert.equal(textToValue('5000', INTENSITY_SPEC), 1000)
  assert.equal(sliderToValue(0, INTENSITY_SLIDER_SPEC), 2)
  assert.equal(sliderToValue(100, INTENSITY_SLIDER_SPEC), 40)
  assert.equal(Math.round(valueToSlider(21, INTENSITY_SLIDER_SPEC)), 50)
})

test('a mono file opens on Mono, and a selection sets the duration', () => {
  assert.equal(initialNoise(1, null).style, 2)
  assert.equal(initialNoise(2, null).style, 0)
  assert.equal(initialNoise(2, null).durationSec, 10)
  assert.equal(initialNoise(2, 1.5).durationSec, 1.5)
})

test('the step carries the chosen color and style', () => {
  assert.deepEqual(noiseStep({ color: 1, style: 3, delayUs: 250, intensity: 7, durationSec: 2 }), {
    effect: 'noise',
    params: { color: 'pink', style: 'inverse', intensity: 7, durationSeconds: 2, spatialDelayUs: 250 },
  })
})

test('only spatial stereo uses the delay', () => {
  assert.deepEqual(
    NOISE_STYLES.map((_, i) => usesDelay(i)),
    [true, false, false, false],
  )
})

test('delay and duration reject negative values', () => {
  assert.equal(textToValue('-4', DELAY_SPEC), 0)
  assert.equal(textToValue('-4', DURATION_SPEC), 0)
  assert.equal(textToValue('2.5', DURATION_SPEC), 2.5)
})

test('the intensity slider runs 20..400 for 2..40', () => {
  const bar = sliderRange(INTENSITY_SLIDER_SPEC)
  assert.deepEqual(bar, { min: 20, max: 400 })
  assert.equal(valueToSlider(10, INTENSITY_SLIDER_SPEC, bar), 100)
})
