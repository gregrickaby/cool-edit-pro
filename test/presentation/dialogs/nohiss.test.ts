import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HISS_REDUCTION_FFT_SIZES, hissReductionDefaults } from '../../../src/domain/effects/hiss-reduction.ts'
import {
  FFT_SIZE_OPTIONS,
  addFloorPoint,
  dbAtY,
  dbTicks,
  floorKey,
  frequencyTicks,
  hzAtX,
  moveFloorPoint,
  removeFloorPoint,
  resetFloor,
  sampleFloor,
  steps,
  withCapturedFloor,
  withReset,
  ADJUST_DB,
} from '../../../src/presentation/dialogs/nohiss.ts'
import { sliderRange, valueToSlider } from '../../../src/presentation/dialogs/common.ts'

const d = hissReductionDefaults

test('the FFT Size list is the domain’s sizes', () => {
  assert.deepEqual(FFT_SIZE_OPTIONS, HISS_REDUCTION_FFT_SIZES.map(String))
})

test('Hi, Med and Low set both graphs flat at 7000, 5000 and 3000', () => {
  assert.deepEqual(resetFloor('high'), [
    { x: 0, y: 7000 },
    { x: 4096, y: 7000 },
  ])
  const p = withReset(d, 'low')
  assert.deepEqual(p.leftFloor, resetFloor('low'))
  assert.deepEqual(p.rightFloor, resetFloor('low'))
  assert.deepEqual(d.leftFloor, resetFloor('medium'))
})

test('the right graph is viewed only on a stereo file', () => {
  assert.equal(floorKey(true, 2), 'rightFloor')
  assert.equal(floorKey(true, 1), 'leftFloor')
  assert.equal(floorKey(false, 2), 'leftFloor')
})

test('the axes read in Hz and in dB from -120 to -40', () => {
  assert.equal(hzAtX(2048, 24000), 12000)
  assert.equal(dbAtY(0), -120)
  assert.equal(dbAtY(8000), -40)
  assert.equal(dbAtY(5000), -70)
  const y = dbTicks()
  assert.ok(y.length > 2 && y.every((v) => v >= 0 && v <= 8000))
  const x = frequencyTicks(24000)
  assert.ok(x.length > 2 && x.every((v) => v >= 0 && v <= 4096))
})

test('moving a point rounds and clamps it, and the ends keep x 0 and 4096', () => {
  const pts = [
    { x: 0, y: 5000 },
    { x: 2000, y: 5000 },
    { x: 4096, y: 5000 },
  ]
  assert.deepEqual(moveFloorPoint(pts, 0, { x: 300, y: 9000 }).points[0], { x: 0, y: 8000 })
  assert.deepEqual(moveFloorPoint(pts, 2, { x: 10, y: -5 }).points[2], { x: 4096, y: 0 })
  const r = moveFloorPoint(pts, 1, { x: 1000.6, y: 900.2 })
  assert.deepEqual(r.points[r.index], { x: 1001, y: 900 })
})

test('points are added between the ends and the ends can’t be removed', () => {
  const pts = resetFloor('medium')
  const r = addFloorPoint(pts, { x: 1000, y: 4000 })
  assert.equal(r.points.length, 3)
  assert.deepEqual(r.points[r.index], { x: 1000, y: 4000 })
  assert.equal(addFloorPoint(pts, { x: 4096, y: 1 }).index, -1)
  assert.deepEqual(removeFloorPoint(r.points, 0), r.points)
  assert.deepEqual(removeFloorPoint(r.points, 1), pts)
})

test('the drawn curve is flat for a flat floor and spans the graph', () => {
  const c = sampleFloor(resetFloor('high'), 50)
  assert.equal(c.length, 50)
  assert.equal(c[0].x, 0)
  assert.equal(c[49].x, 4096)
  assert.ok(c.every((p) => Math.abs(p.y - 7000) < 1e-9))
})

test('steps copy the settings', () => {
  const s = steps(d)
  assert.equal(s[0].effect, 'hiss-reduction')
  assert.deepEqual(s[0].params, d)
  assert.notEqual(s[0].params, d)
})

const noise = (seed: number) => Float32Array.from({ length: 40000 }, (_, i) => Math.sin(i * seed) * 0.01)

test('Get Noise Floor sets both graphs from the audio, or the left one only on mono', () => {
  const stereo = withCapturedFloor(d, [noise(1), noise(3)])
  assert.ok(stereo)
  assert.equal(stereo.leftFloor.length, d.noiseFloorPoints + 1)
  assert.notDeepEqual(stereo.leftFloor, stereo.rightFloor)
  const mono = withCapturedFloor(d, [noise(1)])
  assert.ok(mono)
  assert.deepEqual(mono.rightFloor, d.rightFloor)
  assert.equal(mono.noiseFloorPoints, d.noiseFloorPoints)
})

test('Get Noise Floor gives null on a selection too short to measure', () => {
  assert.equal(withCapturedFloor(d, [new Float32Array(100)]), null)
})

test('the Noise Floor Adjust slider runs 0..8000 for -40..40 dB', () => {
  const bar = sliderRange(ADJUST_DB)
  assert.deepEqual(bar, { min: 0, max: 8000 })
  assert.equal(valueToSlider(10, ADJUST_DB, bar), 5000)
})
