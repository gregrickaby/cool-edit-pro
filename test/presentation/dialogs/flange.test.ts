import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DELAY_MS,
  DELAY_SLIDER_MS,
  FEEDBACK,
  FEEDBACK_SLIDER,
  MIX,
  PHASING,
  ROWS,
  fromDialog,
  mixLabels,
  modeLabel,
  monoDisabledIds,
  rateFromCycles,
  rateFromFrequency,
  rateFromPeriod,
  toDialog,
} from '../../../src/presentation/dialogs/flange.ts'
import { sliderRange, valueToSlider } from '../../../src/presentation/dialogs/common.ts'

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('the sliders match Cool Edit’s scroll ranges, and the boxes are no looser than the validator', () => {
  assert.deepEqual([DELAY_SLIDER_MS.min, DELAY_SLIDER_MS.max], [0, 20])
  assert.deepEqual([DELAY_MS.min, DELAY_MS.max], [0, 200])
  assert.deepEqual([PHASING.min, PHASING.max], [0, 360])
  assert.deepEqual([FEEDBACK_SLIDER.min, FEEDBACK_SLIDER.max], [0, 100])
  assert.deepEqual([FEEDBACK.min, FEEDBACK.max], [-100, 100])
  assert.deepEqual([MIX.min, MIX.max], [0, 100])
})

test('each row drives its settings field in ms, degrees, or %', () => {
  assert.deepEqual(
    ROWS.map((r) => [r.key, r.slider, r.edit, r.scale]),
    [
      ['initialDelaySeconds', 241, 242, 1000],
      ['finalDelaySeconds', 244, 245, 1000],
      ['stereoPhaseDegrees', 247, 248, 1],
      ['feedbackFraction', 249, 253, 100],
    ],
  )
  close(toDialog(0.00416, 1000), 4.16)
  close(fromDialog(60, 100), 0.6)
})

test('the mix labels split 100 % between original and delayed', () => {
  assert.deepEqual(mixLabels(40), { original: '60 %', delayed: '40 %' })
  assert.deepEqual(mixLabels(0), { original: '100 %', delayed: '0 %' })
})

test('Special EFX on names the delayed end Expanded', () => {
  assert.equal(modeLabel(true), 'Expanded')
  assert.equal(modeLabel(false), 'Delayed')
})

test('mono disables Stereo Phasing', () => {
  assert.deepEqual(monoDisabledIds(), [247, 248])
})

test('frequency sets the period and the cycles over the selection', () => {
  const r = rateFromFrequency(30, 1.8133)
  close(r.periodS, 1 / 30)
  close(r.cycles, 54.399)
})

test('period and cycles set the other two', () => {
  const p = rateFromPeriod(0.5, 10)
  assert.deepEqual([p.frequencyHz, p.cycles], [2, 20])
  const c = rateFromCycles(20, 10)
  assert.deepEqual([c?.frequencyHz, c?.periodS], [2, 0.5])
})

test('cycles need a selection length, and rates clamp to the frequency range', () => {
  assert.equal(rateFromCycles(5, 0), null)
  assert.equal(rateFromPeriod(0, 1).frequencyHz, 1000)
  assert.equal(rateFromFrequency(-5, 1).frequencyHz, 0.001)
})

test('the delay and feedback sliders step 0.01 ms and 0.1 %', () => {
  assert.deepEqual(sliderRange(DELAY_SLIDER_MS), { min: 0, max: 2000 })
  assert.equal(valueToSlider(12.5, DELAY_SLIDER_MS, sliderRange(DELAY_SLIDER_MS)), 1250)
  assert.deepEqual(sliderRange(FEEDBACK_SLIDER), { min: 0, max: 1000 })
})
