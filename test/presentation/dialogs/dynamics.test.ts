import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compressor } from '../../../src/domain/settings.ts'
import {
  addDynamicsPoint,
  describeCurve,
  flatten,
  moveDynamicsPoint,
  readoutText,
  removeDynamicsPoint,
  sampleCurve,
  withKnee,
} from '../../../src/presentation/dialogs/dynamics.ts'

const { name: _name, ...preset } = compressor

test('the Rickaby preset holds the three default points', () => {
  assert.deepEqual(preset.points, [
    { x: 0, y: 0 },
    { x: 800, y: 800 },
    { x: 1000, y: 900 },
  ])
})

test('moving a point rounds it, keeps the order, and leaves the end points at their x', () => {
  const knee = moveDynamicsPoint(preset, 1, { x: 640.4, y: 612.6 })
  assert.equal(knee.index, 1)
  assert.deepEqual(knee.params.points[1], { x: 640, y: 613 })
  const end = moveDynamicsPoint(preset, 2, { x: 500, y: 950 })
  assert.deepEqual(end.params.points[2], { x: 1000, y: 950 })
  const past = moveDynamicsPoint(preset, 1, { x: 1200, y: 2000 })
  assert.deepEqual(past.params.points.at(-2), { x: 1000, y: 1000 })
  assert.equal(past.params.points.length, 3)
})

test('adding a point works between the end points only', () => {
  const added = addDynamicsPoint(preset, { x: 400.2, y: 390 })
  assert.equal(added.index, 1)
  assert.deepEqual(
    added.params.points.map((p) => p.x),
    [0, 400, 800, 1000],
  )
  assert.equal(addDynamicsPoint(preset, { x: 1000, y: 10 }).index, -1)
  assert.equal(addDynamicsPoint(preset, { x: 0, y: 10 }).params, preset)
})

test('removing a point keeps the end points', () => {
  assert.equal(removeDynamicsPoint(preset, 1).points.length, 2)
  assert.equal(removeDynamicsPoint(preset, 0), preset)
  assert.equal(removeDynamicsPoint(preset, 2), preset)
})

test('Flat makes a straight 1:1 line', () => {
  assert.deepEqual(flatten(preset).points, [
    { x: 0, y: 0 },
    { x: 1000, y: 1000 },
  ])
  assert.equal(flatten(preset).attackMs, preset.attackMs)
})

test('the drawn curve is the host curve: 1000 units wide with the 999 factor', () => {
  const curve = sampleCurve(preset, 11)
  assert.equal(curve.length, 11)
  assert.deepEqual(curve[0], { x: 0, y: 0 })
  assert.ok(Math.abs(curve[10].y - 899.5) < 1e-9)
  assert.ok(Math.abs(curve[5].y - 499.5) < 1e-9)
})

test('the Traditional page edits one knee and replaces another shape with it', () => {
  assert.deepEqual(withKnee(preset, { thresholdDb: -34 }).points, [
    { x: 0, y: 0 },
    { x: 660, y: 660 },
    { x: 1000, y: 830 },
  ])
  assert.deepEqual(withKnee(preset, { ratio: 4 }).points, [
    { x: 0, y: 0 },
    { x: 800, y: 800 },
    { x: 1000, y: 850 },
  ])
  assert.deepEqual(withKnee(preset, { ratio: 1000 }).points[2], { x: 1000, y: 802 })
  const bent = { ...preset, points: [...preset.points.slice(0, 2), { x: 900, y: 880 }, preset.points[2]] }
  assert.deepEqual(withKnee(bent, { ratio: 2 }).points, preset.points)
})

test('the settings box lists one line per section, loudest first', () => {
  assert.equal(describeCurve(preset.points), 'cmp  2 : 1  -20 to 0 dB\nflat  1 : 1  -100 to -20 dB')
  assert.equal(
    describeCurve([
      { x: 0, y: 0 },
      { x: 500, y: 250 },
      { x: 800, y: 800 },
      { x: 1000, y: 800 },
    ]),
    'cmp  inf : 1  -20 to 0 dB\nexp  1 : 1.83  -50 to -20 dB\ncmp  2 : 1  -100 to -50 dB',
  )
})

test('the readout names the level in and the level out from the curve', () => {
  assert.equal(readoutText(preset, null), '')
  assert.equal(readoutText(preset, { x: 1000, y: 0 }), '0 dB in, -10.1 dB out')
  assert.equal(readoutText(preset, { x: 500, y: 0 }), '-50 dB in, -50 dB out')
})
