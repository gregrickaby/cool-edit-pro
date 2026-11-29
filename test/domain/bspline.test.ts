import { test } from 'node:test'
import assert from 'node:assert/strict'
import { polynomial, splineAt, splineSegments } from '../../src/domain/bspline.ts'

const pts = [
  { x: 0, y: 0 },
  { x: 10, y: 1 },
  { x: 30, y: 0 },
]

test('splineSegments starts and ends on the end points, with one segment per pair', () => {
  const s = splineSegments(pts)
  assert.equal(s.length, 2)
  assert.ok(Math.abs(polynomial(s[0].x, 0)) < 1e-12 && Math.abs(polynomial(s[0].y, 0)) < 1e-12)
  assert.ok(Math.abs(polynomial(s[1].x, 1) - 30) < 1e-12 && Math.abs(polynomial(s[1].y, 1)) < 1e-12)
})

test('splineAt reads y at x and holds the ends', () => {
  const s = splineSegments(pts)
  assert.equal(splineAt(pts, s, -1), 0)
  assert.equal(splineAt(pts, s, 40), 0)
  // The first segment ends at the B-spline mean of its middle points: x (0 + 4 × 10 + 30) / 6, y 4 / 6.
  assert.ok(Math.abs(splineAt(pts, s, 70 / 6) - 2 / 3) < 1e-9)
})
