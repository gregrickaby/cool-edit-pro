import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CENTERING,
  FREQUENCY_HZ,
  INTENSITY,
  addSyncPoint,
  brainwaveName,
  flatSync,
  syncCurve,
  moveSyncPoint,
  removeSyncPoint,
  syncSteps,
} from '../../../src/presentation/dialogs/wavesync.ts'
import {
  BRAINWAVE_SYNCHRONIZER_LIMITS,
  brainwaveSynchronizerDefaults,
} from '../../../src/domain/effects/brainwave-synchronizer.ts'
import { sliderRange, valueToSlider } from '../../../src/presentation/dialogs/common.ts'

const three = [
  { x: 0, y: 0 },
  { x: 500, y: 40 },
  { x: 1000, y: 100 },
]

test('the sliders use the effect limits: 0.01 to 30 Hz, intensity 0 to 100, centering -100 to 100', () => {
  const L = BRAINWAVE_SYNCHRONIZER_LIMITS
  assert.deepEqual(
    [FREQUENCY_HZ.min, FREQUENCY_HZ.max, FREQUENCY_HZ.decimals],
    [L.frequencyHz.min, L.frequencyHz.max, 2],
  )
  assert.deepEqual([INTENSITY.min, INTENSITY.max], [L.intensity.min, L.intensity.max])
  assert.deepEqual([CENTERING.min, CENTERING.max], [L.centering.min, L.centering.max])
})

test('a frequency is named for its brainwave band', () => {
  assert.equal(brainwaveName(7), 'Theta')
  assert.equal(brainwaveName(2), 'Delta')
  assert.equal(brainwaveName(10), 'Alpha')
  assert.equal(brainwaveName(18), 'Beta')
  assert.equal(brainwaveName(30), 'Gamma')
  assert.equal(brainwaveName(0.5), 'Low Delta')
})

test('dragging rounds to graph units, keeps the ends in place and the level on the graph', () => {
  const first = moveSyncPoint(three, 0, { x: 400.4, y: 130 })
  assert.deepEqual(first.points[0], { x: 0, y: 100 })
  const mid = moveSyncPoint(three, 1, { x: 249.6, y: -3 })
  assert.deepEqual(mid.points[mid.index], { x: 250, y: 0 })
})

test('points are added between the ends and only inner points are removed', () => {
  const r = addSyncPoint(three, { x: 750.2, y: 20.7 })
  assert.deepEqual(r.points[r.index], { x: 750, y: 21 })
  assert.equal(addSyncPoint(three, { x: 1000, y: 5 }).index, -1)
  assert.equal(removeSyncPoint(three, 0).length, 3)
  assert.equal(removeSyncPoint(three, 1).length, 2)
})

test('flat puts two points at the middle', () => {
  assert.deepEqual(flatSync(), [
    { x: 0, y: 50 },
    { x: 1000, y: 50 },
  ])
})

test('the curve runs across the graph through the end points', () => {
  const c = syncCurve(three, false, 11)
  assert.equal(c.length, 11)
  assert.deepEqual(c[0], { x: 0, y: 0 })
  assert.deepEqual(c[10], { x: 1000, y: 100 })
  assert.equal(c[5].y, 40)
})

test('OK and Preview run the effect with a copy of the settings', () => {
  const p = structuredClone(brainwaveSynchronizerDefaults)
  const steps = syncSteps(p, 0)
  assert.deepEqual(steps, [{ effect: 'brainwave-synchronizer', params: { ...p, startPhase: 0 } }])
  assert.notEqual(steps[0].params, p)
})

test('the steps start at the phase the last run ended on', () => {
  const p = structuredClone(brainwaveSynchronizerDefaults)
  assert.deepEqual(syncSteps(p, 2.5), [{ effect: 'brainwave-synchronizer', params: { ...p, startPhase: 2.5 } }])
})

test('the frequency sliders run 1..3000 in hundredths of a Hz', () => {
  assert.deepEqual(sliderRange(FREQUENCY_HZ), { min: 1, max: 3000 })
  assert.ok(Math.abs(valueToSlider(7, FREQUENCY_HZ, sliderRange(FREQUENCY_HZ)) - 700) < 1e-9)
})
