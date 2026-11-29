import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BASE_BPM,
  BPM_RANGE,
  SEMITONES,
  addBendPoint,
  bendCurve,
  bendValue,
  benderSteps,
  finalSeconds,
  flatBend,
  lengthText,
  moveBendPoint,
  removeBendPoint,
  zeroBendEnds,
} from '../../../src/presentation/dialogs/bender.ts'
import { pitchBenderDefaults, type PitchBenderSettings } from '../../../src/domain/effects/pitch-bender.ts'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)
const line = (y: number): PitchBenderSettings => ({
  ...pitchBenderDefaults,
  spline: false,
  rangeSemitones: 12,
  points: [
    { x: 0, y },
    { x: 2000, y },
  ],
})

test('the range limits match the dialog', () => {
  assert.deepEqual([SEMITONES.min, SEMITONES.max], [1, 60])
  assert.deepEqual([BPM_RANGE.min, BPM_RANGE.max], [1, 800])
  assert.equal(BASE_BPM.min, 12)
})

test('Flat sets two points at no change, and Zero Ends moves only the ends', () => {
  assert.deepEqual(flatBend(), [
    { x: 0, y: 1000 },
    { x: 2000, y: 1000 },
  ])
  assert.deepEqual(
    zeroBendEnds([
      { x: 0, y: 3 },
      { x: 500, y: 40 },
      { x: 2000, y: 1900 },
    ]),
    [
      { x: 0, y: 1000 },
      { x: 500, y: 40 },
      { x: 2000, y: 1000 },
    ],
  )
})

test('points move in whole units, keep the end x, and inner points add and drop', () => {
  const pts = flatBend()
  const m = moveBendPoint(pts, 1, { x: 1500.4, y: 2300 })
  assert.deepEqual(m.points[1], { x: 2000, y: 2000 })
  const a = addBendPoint(pts, { x: 700.6, y: 300.2 })
  assert.equal(a.index, 1)
  assert.deepEqual(a.points[1], { x: 701, y: 300 })
  assert.equal(addBendPoint(pts, { x: 0, y: 5 }).index, -1)
  assert.deepEqual(removeBendPoint(a.points, 1), pts)
  assert.deepEqual(removeBendPoint(pts, 0), pts)
})

test('the curve runs across the graph through straight lines', () => {
  const c = bendCurve(
    [
      { x: 0, y: 0 },
      { x: 2000, y: 2000 },
    ],
    false,
    3,
  )
  assert.deepEqual(
    c.map((p) => p.x),
    [0, 1000, 2000],
  )
  close(c[1].y, 1000)
})

test('graph y reads as semitones, or as BPM between the range ends', () => {
  const p = line(1000)
  assert.deepEqual(bendValue(p, 2000), { value: 12, unit: 'semi' })
  assert.deepEqual(bendValue(p, 0), { value: -12, unit: 'semi' })
  const bpm: PitchBenderSettings = { ...p, rangeMode: 'bpm', bpmRange: 40, baseBpm: 120 }
  assert.deepEqual(bendValue(bpm, 0), { value: 80, unit: 'BPM' })
  assert.deepEqual(bendValue(bpm, 1000), { value: 120, unit: 'BPM' })
  assert.deepEqual(bendValue(bpm, 2000), { value: 160, unit: 'BPM' })
})

test('Final Length doubles an octave down, halves an octave up, and stays at no change', () => {
  close(finalSeconds(line(1000), 3), 3)
  close(finalSeconds(line(0), 3), 6, 1e-9)
  close(finalSeconds(line(2000), 3), 1.5, 1e-9)
  assert.equal(finalSeconds(line(0), 0), 0)
  assert.equal(lengthText(line(0), 2), 'Length will change from 2 sec to about 4 sec')
  assert.equal(lengthText(line(0), 0), '')
})

test('the steps hold a copy of the settings', () => {
  const p = line(500)
  const [step] = benderSteps(p)
  assert.equal(step.effect, 'pitch-bender')
  assert.deepEqual(step.params, p)
  assert.notEqual(step.params, p)
})
