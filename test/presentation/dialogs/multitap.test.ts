import { test } from 'node:test'
import assert from 'node:assert/strict'
import { multitapDelayDefaults } from '../../../src/domain/effects/multitap-delay.ts'
import {
  CHANNEL_MODES,
  MAX_UNITS,
  addUnit,
  laneY,
  monoDisabledChannels,
  removeUnit,
  stateFor,
  timeSpan,
  unitLabel,
  updateUnit,
  DELAY_SLIDER_MS,
  FEEDBACK_SLIDER,
  OFFSET_SLIDER_MS,
} from '../../../src/presentation/dialogs/multitap.ts'
import { sliderRange, valueToSlider } from '../../../src/presentation/dialogs/common.ts'

test('the dialog opens on the default settings with the first unit selected', () => {
  const s = stateFor(multitapDelayDefaults)
  assert.deepEqual(s.params, multitapDelayDefaults)
  assert.notEqual(s.params, multitapDelayDefaults)
  assert.equal(s.selected, 0)
  assert.equal(stateFor({ ...multitapDelayDefaults, taps: [] }).selected, -1)
})

test('the channel buttons map to the settings in the dialog order', () => {
  assert.deepEqual(CHANNEL_MODES, ['left', 'right', 'stereo', 'swap', 'leftToRight', 'rightToLeft', 'centerToSurround'])
  assert.deepEqual(monoDisabledChannels(), [1047, 1048, 1049, 1050, 1051])
})

test('a unit reads as "n. Delay d ms at o ms (f%)", ms rounded, % cut off', () => {
  const tap = { ...multitapDelayDefaults.taps[0], offsetMs: 214.3, delayMs: 213.6, feedback: 0.3851 }
  assert.equal(unitLabel(0, tap), '1. Delay 214 ms at 214 ms (38%)')
})

test('Add New copies the selected unit, selects the copy, and stops at 10 units', () => {
  let s = stateFor(multitapDelayDefaults)
  const n = s.params.taps.length
  s = addUnit(s)
  assert.equal(s.params.taps.length, n + 1)
  assert.equal(s.selected, n)
  assert.deepEqual(s.params.taps[n], s.params.taps[0])
  while (s.params.taps.length < MAX_UNITS) s = addUnit(s)
  assert.equal(addUnit(s), s)
  const empty = addUnit(stateFor({ ...multitapDelayDefaults, taps: [] }))
  assert.equal(empty.params.taps.length, 1)
  assert.equal(empty.selected, 0)
})

test('Delete drops the selected unit and selects the one before it', () => {
  let s = stateFor({ ...multitapDelayDefaults, taps: multitapDelayDefaults.taps.slice(0, 2) })
  s = { ...s, selected: 1 }
  s = removeUnit(s)
  assert.equal(s.params.taps.length, 1)
  assert.equal(s.selected, 0)
  s = removeUnit(s)
  assert.equal(s.params.taps.length, 0)
  assert.equal(s.selected, -1)
  assert.equal(removeUnit(s), s)
})

test('updating a unit changes only the selected one and leaves the input alone', () => {
  const s = stateFor({ ...multitapDelayDefaults, taps: multitapDelayDefaults.taps.slice(0, 2) })
  const t = updateUnit(s, { delayMs: 100, channels: 'swap' })
  assert.equal(t.params.taps[0].delayMs, 100)
  assert.equal(t.params.taps[0].channels, 'swap')
  assert.deepEqual(t.params.taps[1], s.params.taps[1])
  assert.equal(s.params.taps[0].delayMs, multitapDelayDefaults.taps[0].delayMs)
  const none = { ...s, selected: -1 }
  assert.equal(updateUnit(none, { delayMs: 1 }), none)
})

test('the chart spans one and a half times the last offset, and at least 100 ms', () => {
  const tap = multitapDelayDefaults.taps[0]
  assert.equal(timeSpan([{ ...tap, offsetMs: 338 }]), 507)
  assert.equal(timeSpan([{ ...tap, offsetMs: 10 }]), 100)
})

test('each unit has its own height on the chart', () => {
  assert.equal(laneY(0, 1), 0.75)
  assert.ok(laneY(0, 3) > laneY(1, 3) && laneY(1, 3) > laneY(2, 3))
  assert.ok(laneY(2, 3) > 0 && laneY(0, 3) < 1)
})

test('the sliders step 0.1 ms and 0.01 %', () => {
  assert.deepEqual(sliderRange(OFFSET_SLIDER_MS), { min: 1, max: 5000 })
  assert.deepEqual(sliderRange(DELAY_SLIDER_MS), { min: 1, max: 5000 })
  assert.equal(valueToSlider(250, DELAY_SLIDER_MS, sliderRange(DELAY_SLIDER_MS)), 2500)
  assert.deepEqual(sliderRange(FEEDBACK_SLIDER), { min: 0, max: 20000 })
})
