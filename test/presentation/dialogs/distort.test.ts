import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDistortionPoint,
  copyFromPositive,
  dbTicks,
  distortionCurve,
  distortionSteps,
  graphDb,
  moveDistortionPoint,
  readoutText,
  removeDistortionPoint,
  shownGraph,
  tabLabels,
} from '../../../src/presentation/dialogs/distort.ts'
import { distortionDefaults } from '../../../src/domain/effects/distortion.ts'

const flat = () => [
  { x: 0, y: 0 },
  { x: 4096, y: 4096 },
]

test('the tabs read Positive and Negative, or (Symmetric) on both', () => {
  assert.deepEqual(tabLabels(false), ['Positive', 'Negative'])
  assert.deepEqual(tabLabels(true), ['(Symmetric)', '(Symmetric)'])
})

test('the negative tab shows the negative graph only with Symmetric off', () => {
  assert.equal(shownGraph(false, 0), 'positive')
  assert.equal(shownGraph(false, 1), 'negative')
  assert.equal(shownGraph(true, 1), 'positive')
})

test('graph units map onto -60..0 dB in 10 dB ticks', () => {
  assert.equal(graphDb(0), -60)
  assert.equal(graphDb(4096), 0)
  assert.equal(graphDb(2048), -30)
  const ticks = dbTicks()
  assert.equal(ticks.length, 7)
  assert.deepEqual(ticks.map(graphDb), [-60, -50, -40, -30, -20, -10, 0])
  assert.equal(readoutText({ x: 2048, y: 4096 }), 'Input Sample -30.0 dB, Output Sample 0.0 dB')
  assert.equal(readoutText({ x: -5, y: 5000 }), 'Input Sample -60.0 dB, Output Sample 0.0 dB')
})

test('points move in whole units, keep the end x, and inner points add and drop', () => {
  const m = moveDistortionPoint(flat(), 1, { x: 1000.4, y: 5000 })
  assert.deepEqual(m.points[1], { x: 4096, y: 4096 })
  const a = addDistortionPoint(flat(), { x: 1638.6, y: 2560.2 })
  assert.equal(a.index, 1)
  assert.deepEqual(a.points[1], { x: 1639, y: 2560 })
  assert.equal(addDistortionPoint(flat(), { x: 0, y: 5 }).index, -1)
  assert.deepEqual(removeDistortionPoint(a.points, 1), flat())
  assert.deepEqual(removeDistortionPoint(flat(), 0), flat())
})

test('the curve runs across the graph', () => {
  const c = distortionCurve(flat(), false, 3)
  assert.deepEqual(
    c.map((p) => p.x),
    [0, 2048, 4096],
  )
  assert.equal(c[2].y, 4096)
})

test('Copy from Positive copies the positive graph and its Splines box', () => {
  const p = {
    ...distortionDefaults,
    symmetric: false,
    positive: [
      { x: 0, y: 0 },
      { x: 1000, y: 3000 },
      { x: 4096, y: 4096 },
    ],
    positiveSpline: true,
  }
  const c = copyFromPositive(p)
  assert.deepEqual(c.negative, p.positive)
  assert.notEqual(c.negative, p.positive)
  assert.equal(c.negativeSpline, true)
  assert.equal(c.symmetric, false)
})

test('OK and Preview run one Distortion step with a copy of the settings', () => {
  const steps = distortionSteps(distortionDefaults)
  assert.equal(steps.length, 1)
  assert.equal(steps[0].effect, 'distortion')
  assert.deepEqual(steps[0].params, distortionDefaults)
  assert.notEqual(steps[0].params, distortionDefaults)
})
