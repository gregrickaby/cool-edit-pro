import { test } from 'node:test'
import assert from 'node:assert/strict'
import { envelopeDefaults, type EnvelopeSettings } from '../../../src/domain/effects/envelope.ts'
import {
  addEnvelopeGraphPoint,
  envelopeCurve,
  envelopeReadout,
  flatEnvelope,
  moveEnvelopeGraphPoint,
  removeEnvelopeGraphPoint,
} from '../../../src/presentation/dialogs/envelope.ts'

const three: EnvelopeSettings = {
  points: [
    { x: 0, y: 20 },
    { x: 500, y: 90 },
    { x: 1000, y: 50 },
  ],
  amplification: 1.5,
  spline: true,
}

test('Flat leaves two points at the top and keeps the other settings', () => {
  assert.deepEqual(flatEnvelope(three), {
    ...three,
    points: [
      { x: 0, y: 100 },
      { x: 1000, y: 100 },
    ],
  })
})

test('a moved point lands on whole graph units inside the graph', () => {
  const r = moveEnvelopeGraphPoint(three, 1, { x: 250.6, y: 140 })
  assert.deepEqual(r.params.points[1], { x: 251, y: 100 })
  assert.equal(r.index, 1)
})

test('the end points keep their x when moved', () => {
  const r = moveEnvelopeGraphPoint(three, 0, { x: 300, y: 40.2 })
  assert.deepEqual(r.params.points[0], { x: 0, y: 40 })
})

test('points are added only between the ends, and the ends cannot be removed', () => {
  const a = addEnvelopeGraphPoint(three, { x: 750.4, y: 10 })
  assert.equal(a.index, 2)
  assert.deepEqual(a.params.points[2], { x: 750, y: 10 })
  assert.equal(addEnvelopeGraphPoint(three, { x: 1000, y: 10 }).index, -1)
  assert.equal(removeEnvelopeGraphPoint(three, 0), three)
  assert.equal(removeEnvelopeGraphPoint(three, 2), three)
  assert.equal(removeEnvelopeGraphPoint(three, 1).points.length, 2)
})

test('the drawn curve follows the straight lines through the points', () => {
  const c = envelopeCurve({ ...three, spline: false }, 3)
  assert.deepEqual(c, [
    { x: 0, y: 20 },
    { x: 500, y: 90 },
    { x: 1000, y: 50 },
  ])
})

test('the drawn spline starts at the first point and stays on the graph', () => {
  const c = envelopeCurve({ ...envelopeDefaults, spline: true })
  assert.equal(c[0].y, envelopeDefaults.points[0].y)
  assert.ok(c.every((p) => p.y >= 0 && p.y <= 100))
})

test('the readout gives the time into the selection and the level scaled by the amplification', () => {
  assert.equal(envelopeReadout(three, 2, { x: 500, y: 50 }), '1 s, 75 %')
  assert.equal(envelopeReadout(three, 2, null), '')
})
