import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDopplerShifter, dopplerShifterDefaults } from '../../../src/domain/effects/doppler-shifter.ts'
import {
  dopplerLengthText,
  dopplerPosition,
  dopplerSeconds,
  dopplerSteps,
  pathPoints,
  setDopplerValue,
} from '../../../src/presentation/dialogs/doppler.ts'

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)
const base = { ...dopplerShifterDefaults }

test('values clamp to the ranges the effect holds them to', () => {
  assert.equal(setDopplerValue(base, 'velocityMps', 999).velocityMps, 355)
  assert.equal(setDopplerValue(base, 'distanceM', 0).distanceM, 0.01)
  assert.equal(setDopplerValue(base, 'angleDeg', 999).angleDeg, 360)
  assert.equal(setDopplerValue(base, 'frontM', -50).frontM, -50)
  assert.equal(base.velocityMps, dopplerShifterDefaults.velocityMps)
})

test('a straight path starts at the distance and angle and passes the pass point', () => {
  const p = { ...base, distanceM: 100, velocityMps: 10, angleDeg: 90, frontM: 0, rightM: 0 }
  const pts = pathPoints(p, 3)
  close(pts[0].x, 100)
  close(pts[0].y, 0)
  close(pts[1].x, 0)
  close(pts[2].x, -100)
  const shifted = dopplerPosition({ ...p, frontM: 25 }, 10)
  close(shifted.x, 0)
  close(shifted.y, 25)
})

test('a circular path stays at the radius around its center', () => {
  const p = { ...base, circular: true, distanceM: 60, frontM: 70, rightM: 10, angleDeg: 0 }
  for (const q of pathPoints(p, 16)) close(Math.hypot(q.x - 10, q.y - 70), 60)
})

test('moving away makes the audio longer and moving toward makes it shorter', () => {
  const toward = { ...base, distanceM: 100, velocityMps: 36, angleDeg: 0, frontM: 0, rightM: 0 }
  const away = { ...toward, angleDeg: 180, frontM: 0, distanceM: 1 }
  close(dopplerSeconds(toward, 2), 2 - 72 / 360)
  assert.ok(dopplerSeconds({ ...toward, frontM: 300, distanceM: 1, angleDeg: 180 }, 2) > 2)
  assert.ok(dopplerSeconds(away, 2) > 2)
  assert.equal(dopplerSeconds(toward, 0), 0)
  assert.equal(dopplerLengthText(toward, 0), '')
  assert.match(dopplerLengthText(toward, 2), /from 2(\.00)? sec to about 1\.8/)
})

test('the length estimate is close to what the effect returns', () => {
  const rate = 8000
  const p = { ...base, quality: 0 }
  const frames = rate * 2
  const out = applyDopplerShifter([new Float32Array(frames), new Float32Array(frames)], p, rate)
  close(dopplerSeconds(p, 2), out[0].length / rate, 0.01)
})

test('the steps carry a copy of the settings', () => {
  const p = { ...base }
  const [step] = dopplerSteps(p)
  assert.equal(step.effect, 'doppler-shifter')
  assert.deepEqual(step.params, p)
  assert.notEqual(step.params, p)
})
