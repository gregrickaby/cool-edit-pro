import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  curveSamplesBetween,
  curveValue,
  insertPoint,
  linearTicks,
  movePoint,
  nearestIndex,
  octaveTicks,
  pxToValue,
  removePoint,
  rescaleX,
  valueToPx,
} from '../../../src/presentation/dialogs/graph-math.ts'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('linear axis maps value to px and back, with y inverted', () => {
  const axis = { min: -100, max: 0, scale: 'linear' as const }
  close(valueToPx(axis, -100, 10, 200), 10)
  close(valueToPx(axis, 0, 10, 200), 210)
  close(valueToPx(axis, -100, 10, 200, true), 210)
  close(pxToValue(axis, 110, 10, 200), -50)
  close(pxToValue(axis, 110, 10, 200, true), -50)
})

test('log axis puts a geometric mean in the middle', () => {
  const axis = { min: 20, max: 20000, scale: 'log' as const }
  close(valueToPx(axis, 20, 0, 300), 0)
  close(valueToPx(axis, 20000, 0, 300), 300)
  close(valueToPx(axis, Math.sqrt(20 * 20000), 0, 300), 150)
  close(pxToValue(axis, 150, 0, 300), Math.sqrt(20 * 20000), 1e-6)
})

test('octaveTicks starts at the base and doubles inside the range', () => {
  assert.deepEqual(octaveTicks(20, 24000, 55), [55, 110, 220, 440, 880, 1760, 3520, 7040, 14080])
})

test('linearTicks gives round steps inside the range', () => {
  assert.deepEqual(linearTicks(-100, 0, 10), [-100, -90, -80, -70, -60, -50, -40, -30, -20, -10, 0])
  const t = linearTicks(0, 24000, 6)
  assert.equal(t[0], 0)
  assert.ok(t.every((v) => v >= 0 && v <= 24000))
  assert.ok(t.length >= 4 && t.length <= 10)
})

test('nearestIndex finds the closest point inside the radius only', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 50, y: 50 },
  ]
  assert.equal(nearestIndex(pts, 48, 53, 6), 1)
  assert.equal(nearestIndex(pts, 20, 20, 6), -1)
})

test('movePoint keeps order, clamps y, and locks the end x values', () => {
  const pts = [
    { x: 0, y: 1 },
    { x: 10, y: 1 },
    { x: 20, y: 1 },
  ]
  const bounds = { xMin: 0, xMax: 20, yMin: 0, yMax: 1, lockEnds: true }
  const a = movePoint(pts, 1, { x: 50, y: 5 }, bounds)
  assert.equal(a.points[1].x, 20)
  assert.equal(a.points[1].y, 1)
  assert.equal(a.index, 1)
  const b = movePoint(pts, 0, { x: 7, y: -2 }, bounds)
  assert.deepEqual(b.points[0], { x: 0, y: 0 })
  assert.equal(pts[1].x, 10)
})

test('movePoint can pass a neighbour and reports the new index', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
    { x: 30, y: 0 },
  ]
  const r = movePoint(pts, 1, { x: 25, y: 0 }, { xMin: 0, xMax: 30, yMin: 0, yMax: 1, lockEnds: true })
  assert.deepEqual(
    r.points.map((p) => p.x),
    [0, 20, 25, 30],
  )
  assert.equal(r.index, 2)
})

test('insertPoint and removePoint keep at least two points', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ]
  const ins = insertPoint(pts, { x: 5, y: 1 })
  assert.equal(ins.index, 1)
  assert.equal(ins.points.length, 3)
  assert.equal(removePoint(ins.points, 1).length, 2)
  assert.equal(removePoint(pts, 0).length, 2)
})

const line = [
  { x: 0, y: 0 },
  { x: 10, y: -360 },
]

test('a linear curve interpolates between points and holds the ends', () => {
  assert.equal(curveValue(line, 5, false), -180)
  assert.equal(curveValue(line, -3, false), 0)
  assert.equal(curveValue(line, 12, false), -360)
  assert.equal(curveValue([{ x: 0, y: 7 }], 3, false), 7)
})

test('a spline curve passes through its points and stays smooth between them', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 2, y: 10 },
    { x: 4, y: 0 },
    { x: 6, y: 10 },
  ]
  for (const p of pts) assert.ok(Math.abs(curveValue(pts, p.x, true) - p.y) < 1e-9)
  assert.ok(curveValue(pts, 1, true) !== curveValue(pts, 1, false))
})

test('samples run from the first point to the last', () => {
  const s = curveSamplesBetween(line, false, 0, 10, 5)
  assert.equal(s.length, 5)
  assert.deepEqual(s[0], { x: 0, y: 0 })
  assert.deepEqual(s[4], { x: 10, y: -360 })
})

test('rescaling stretches x and keeps y', () => {
  assert.deepEqual(rescaleX(line, 10, 20), [
    { x: 0, y: 0 },
    { x: 20, y: -360 },
  ])
  assert.deepEqual(rescaleX(line, 0, 20), line)
})
