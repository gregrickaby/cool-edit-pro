import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addEnvelopePoint,
  envelopeEnds,
  moveEnvelopePoint,
  removeEnvelopePoint,
} from '../../src/domain/multitrack-envelope.ts'

test('envelopeEnds gives a flat envelope the two points a new block has, at its first and last frame', () => {
  assert.deepEqual(envelopeEnds([], 101, 1), [
    { frame: 0, y: 1 },
    { frame: 100, y: 1 },
  ])
  const pts = [
    { frame: 0, y: 0.5 },
    { frame: 100, y: 0.2 },
  ]
  assert.equal(envelopeEnds(pts, 101, 1), pts)
})

test('addEnvelopePoint puts a point in frame order between the ends, held to 0..1', () => {
  const ends = envelopeEnds([], 101, 1)
  const a = addEnvelopePoint(ends, 40.6, 0.25)
  assert.equal(a?.index, 1)
  assert.deepEqual(a?.points[1], { frame: 41, y: 0.25 })
  const b = addEnvelopePoint(a?.points ?? [], 10, 2)
  assert.equal(b?.index, 1)
  assert.deepEqual(b?.points[1], { frame: 10, y: 1 })
  assert.equal(b?.points.length, 4)
  assert.equal(ends.length, 2)
})

test('addEnvelopePoint refuses the end frames, frames past them and a frame that has a point', () => {
  const ends = envelopeEnds([], 101, 1)
  assert.equal(addEnvelopePoint(ends, 0, 0.5), null)
  assert.equal(addEnvelopePoint(ends, 100, 0.5), null)
  assert.equal(addEnvelopePoint(ends, 120, 0.5), null)
  const a = addEnvelopePoint(ends, 40, 0.5)
  assert.equal(addEnvelopePoint(a?.points ?? [], 40.2, 0.1), null)
})

test('moveEnvelopePoint keeps the end points at their frames and an inner point between its neighbours', () => {
  const pts = [
    { frame: 0, y: 1 },
    { frame: 30, y: 0.5 },
    { frame: 60, y: 0.5 },
    { frame: 100, y: 1 },
  ]
  assert.deepEqual(moveEnvelopePoint(pts, 0, 50, 0.4)[0], { frame: 0, y: 0.4 })
  assert.deepEqual(moveEnvelopePoint(pts, 3, 50, -1)[3], { frame: 100, y: 0 })
  assert.deepEqual(moveEnvelopePoint(pts, 1, 45.2, 0.7)[1], { frame: 45, y: 0.7 })
  assert.deepEqual(moveEnvelopePoint(pts, 1, 80, 0.7)[1], { frame: 59, y: 0.7 })
  assert.deepEqual(moveEnvelopePoint(pts, 2, 5, 0.7)[2], { frame: 31, y: 0.7 })
  assert.equal(pts[1].frame, 30)
})

test('removeEnvelopePoint drops an inner point but never an end point', () => {
  const pts = [
    { frame: 0, y: 1 },
    { frame: 30, y: 0.5 },
    { frame: 100, y: 1 },
  ]
  assert.deepEqual(removeEnvelopePoint(pts, 1), [pts[0], pts[2]])
  assert.equal(removeEnvelopePoint(pts, 0), pts)
  assert.equal(removeEnvelopePoint(pts, 2), pts)
})
