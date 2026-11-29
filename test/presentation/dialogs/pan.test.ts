import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EXPAND_NORMAL_Y,
  PAN_CENTER_Y,
  addGraphPoint,
  describeExpand,
  describePan,
  expandPercent,
  flatGraph,
  graphCurve,
  moveGraphPoint,
  panPercent,
  removeGraphPoint,
} from '../../../src/presentation/dialogs/pan.ts'

const three = [
  { x: 0, y: 10000 },
  { x: 500, y: 5000 },
  { x: 1000, y: 0 },
]

test('pan y maps from hard left to hard right, and expand y from mono to 300 %', () => {
  assert.equal(panPercent(10000), -100)
  assert.equal(panPercent(PAN_CENTER_Y), 0)
  assert.equal(panPercent(0), 100)
  assert.equal(expandPercent(0), 0)
  assert.equal(Math.round(expandPercent(EXPAND_NORMAL_Y)), 100)
  assert.equal(expandPercent(10000), 300)
})

test('the readouts name the setting', () => {
  assert.equal(describePan(0), 'Center')
  assert.equal(describePan(-50), 'Left 50 %')
  assert.equal(describePan(100), 'Right 100 %')
  assert.equal(describeExpand(0), 'Mono')
  assert.equal(describeExpand(100.02), 'Normal')
  assert.equal(describeExpand(150), 'Expanded 150 %')
  assert.equal(describeExpand(50), 'Narrow 50 %')
})

test('Flat puts two points at the level across the graph', () => {
  assert.deepEqual(flatGraph(PAN_CENTER_Y), [
    { x: 0, y: 5000 },
    { x: 1000, y: 5000 },
  ])
})

test('a moved point lands on whole graph units, and the ends keep their x', () => {
  assert.deepEqual(moveGraphPoint(three, 1, { x: 250.6, y: 12000 }).points[1], { x: 251, y: 10000 })
  assert.deepEqual(moveGraphPoint(three, 0, { x: 300, y: 40.2 }).points[0], { x: 0, y: 40 })
})

test('points are added only between the ends, and the ends cannot be removed', () => {
  const a = addGraphPoint(three, { x: 750.4, y: 10 })
  assert.equal(a.index, 2)
  assert.deepEqual(a.points[2], { x: 750, y: 10 })
  assert.equal(addGraphPoint(three, { x: 1000, y: 10 }).index, -1)
  assert.equal(removeGraphPoint(three, 0).length, 3)
  assert.equal(removeGraphPoint(three, 2).length, 3)
  assert.equal(removeGraphPoint(three, 1).length, 2)
})

test('the drawn curve follows the straight lines through the points', () => {
  assert.deepEqual(graphCurve(three, false, 3), three)
})
