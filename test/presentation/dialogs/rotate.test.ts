import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RANGE_LABELS,
  UNIT_LABELS,
  addGraphPoint,
  convertDuration,
  describeRotation,
  durationText,
  flatGraph,
  graphCurve,
  graphSeconds,
  moveGraphPoint,
  parseDuration,
  removeGraphPoint,
  rotationDegrees,
} from '../../../src/presentation/dialogs/rotate.ts'
import { stereoFieldRotateDefaults } from '../../../src/domain/effects/stereo-field-rotate.ts'

const three = [
  { x: 0, y: 7200 },
  { x: 500, y: 3600 },
  { x: 1000, y: 0 },
]

test('the Range and unit boxes list what Cool Edit offers', () => {
  assert.deepEqual(RANGE_LABELS, ['45-degree', '90-degree', '180-degree', '360-degree'])
  assert.deepEqual(UNIT_LABELS, ['Period (sec)', 'Frequency (Hz)', 'Tempo (bpm)', 'Total Cycles'])
})

test('graph y maps to degrees within the range, and the readout names the side', () => {
  assert.equal(rotationDegrees(7200, 90), 90)
  assert.equal(rotationDegrees(3600, 90), 0)
  assert.equal(rotationDegrees(0, 360), -360)
  assert.equal(describeRotation(0.2), 'None')
  assert.equal(describeRotation(45), '45 deg Left')
  assert.equal(describeRotation(-180), '180 deg Right')
})

test('the duration box shows and reads each unit', () => {
  assert.equal(durationText(0.5, 'seconds'), '0.5')
  assert.equal(durationText(0.5, 'hz'), '2')
  assert.equal(durationText(0.5, 'bpm'), '120')
  assert.equal(durationText(4, 'cycles'), '4')
  assert.equal(parseDuration('2', 'hz'), 0.5)
  assert.equal(parseDuration('120 bpm', 'bpm'), 0.5)
  assert.equal(parseDuration('0', 'seconds'), 0.01)
  assert.equal(parseDuration('500', 'hz'), 0.01)
  assert.equal(parseDuration('fast', 'seconds'), null)
})

test('changing to or from Total Cycles converts through the selection length', () => {
  assert.equal(convertDuration(2, 'seconds', 'cycles', 10), 5)
  assert.equal(convertDuration(5, 'cycles', 'hz', 10), 2)
  assert.equal(convertDuration(2, 'seconds', 'bpm', 10), 2)
})

test('one pass of the graph is the selection, or the loop', () => {
  const p = structuredClone(stereoFieldRotateDefaults)
  assert.equal(graphSeconds(p, 8), 8)
  assert.equal(graphSeconds({ ...p, loop: true, durationUnit: 'cycles', duration: 4 }, 8), 2)
  assert.equal(graphSeconds({ ...p, loop: true, durationUnit: 'hz', duration: 0.25 }, 8), 0.25)
})

test('Flat sets no rotation across the graph', () => {
  assert.deepEqual(flatGraph(), [
    { x: 0, y: 3600 },
    { x: 1000, y: 3600 },
  ])
})

test('points land on whole graph units, inside the graph, and the ends stay', () => {
  assert.deepEqual(moveGraphPoint(three, 1, { x: 250.6, y: 9000 }).points[1], { x: 251, y: 7200 })
  assert.deepEqual(moveGraphPoint(three, 0, { x: 300, y: 40.2 }).points[0], { x: 0, y: 40 })
  assert.equal(addGraphPoint(three, { x: 750.4, y: 10 }).index, 2)
  assert.equal(addGraphPoint(three, { x: 1000, y: 10 }).index, -1)
  assert.equal(removeGraphPoint(three, 0).length, 3)
  assert.equal(removeGraphPoint(three, 1).length, 2)
})

test('the drawn curve follows the straight lines through the points', () => {
  assert.deepEqual(graphCurve(three, false, 3), three)
})
