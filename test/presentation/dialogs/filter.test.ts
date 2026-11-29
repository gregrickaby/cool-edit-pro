import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fftCurve } from '../../../src/domain/settings.ts'
import type { FftParams } from '../../../src/domain/settings.ts'
import {
  addFftPoint,
  flatten,
  hzToX,
  moveFftPoint,
  readoutText,
  removeFftPoint,
  sampleResponse,
  setLogScale,
  unityY,
  valueToY,
  xGridTicks,
  xToHz,
  yGridTicks,
  yToValue,
} from '../../../src/presentation/dialogs/filter.ts'

const { name: _name, ...preset } = fftCurve
const params: FftParams = structuredClone(preset)
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)
const NYQUIST = 24000

test('y converts to the mode’s unit and back', () => {
  const log = { min: -15, max: 15 }
  assert.equal(yToValue(log, 50), 0)
  assert.equal(yToValue(log, 100), 15)
  assert.equal(valueToY(log, -15), 0)
  close(valueToY(log, yToValue(log, 37)), 37)
  assert.equal(yToValue({ min: 0, max: 200 }, 50), 100)
})

test('x converts to Hz of the open file, linear or log-spaced', () => {
  close(xToHz(0, false, NYQUIST), 0)
  close(xToHz(4095, false, NYQUIST), NYQUIST)
  close(xToHz(4, true, NYQUIST), (4 / 4095) * NYQUIST, 1e-9)
  for (const log of [false, true])
    for (const hz of [60, 1000, 8000]) close(xToHz(hzToX(hz, log, NYQUIST), log, NYQUIST), hz, 1e-6)
  // The same x is a different frequency at another sample rate.
  close(xToHz(2000, false, 22050), xToHz(2000, false, NYQUIST) * (22050 / NYQUIST), 1e-9)
})

test('dragging a point rounds it, keeps the end x values, and leaves the input alone', () => {
  const r = moveFftPoint(params, 0, { x: 9000, y: 99.6 })
  assert.equal(r.params.points[0].x, 3)
  assert.equal(r.params.points[0].y, 100)
  assert.equal(params.points[0].y, 19)
  const last = params.points.length - 1
  assert.equal(moveFftPoint(params, last, { x: 1, y: 50 }).params.points[last].x, 4096)
  assert.equal(moveFftPoint(params, 1, { x: 100.4, y: -5 }).params.points.find((p) => p.x === 100)?.y, 0)
})

test('a middle point stays between the end x values and in order', () => {
  const r = moveFftPoint(params, 1, { x: 100000, y: 50 })
  const xs = r.params.points.map((p) => p.x)
  assert.deepEqual(
    xs,
    [...xs].toSorted((a, b) => a - b),
  )
  assert.equal(xs[xs.length - 1], 4096)
  assert.equal(r.params.points.length, params.points.length)
})

test('add and remove keep the end points', () => {
  const added = addFftPoint(params, { x: 1000.2, y: 80 })
  assert.equal(added.params.points.length, params.points.length + 1)
  assert.deepEqual(added.params.points[added.index], { x: 1000, y: 80 })
  assert.equal(addFftPoint(params, { x: 1, y: 80 }).index, -1)
  assert.equal(removeFftPoint(params, 0), params)
  assert.equal(removeFftPoint(params, params.points.length - 1), params)
  assert.equal(removeFftPoint(params, 2).points.length, params.points.length - 1)
})

test('Flat leaves two points at the level of no change: 100 % or 0 dB', () => {
  assert.deepEqual(flatten(params).points, [
    { x: 0, y: 50 },
    { x: 4096, y: 50 },
  ])
  const passive = { ...params, mode: 'passive' as const, min: 0, max: 100 }
  assert.deepEqual(
    flatten(passive).points.map((p) => p.y),
    [100, 100],
  )
  assert.equal(unityY({ mode: 'passive', min: 0, max: 200 }), 50)
  assert.equal(unityY({ mode: 'logarithmic', min: -45, max: 15 }), 75)
})

test('Log Scale re-spaces the inner points and keeps the ends', () => {
  const linear = { ...params, logScale: false }
  const log = setLogScale(linear, true)
  assert.equal(log.logScale, true)
  assert.equal(log.points[0].x, linear.points[0].x)
  assert.equal(log.points[log.points.length - 1].x, 4096)
  // x = 1024 is 8 of the 10 octaves above 4.
  const mid = setLogScale(
    {
      ...linear,
      points: [
        { x: 0, y: 1 },
        { x: 1024, y: 2 },
        { x: 4096, y: 3 },
      ],
    },
    true,
  )
  assert.equal(mid.points[1].x, Math.round(4096 * 0.8))
  const back = setLogScale(mid, false)
  assert.ok(Math.abs(back.points[1].x - 1024) <= 1)
  assert.equal(setLogScale(linear, false), linear)
})

test('the sampled response fills the x axis and agrees with the end points', () => {
  const r = sampleResponse(params, 50)
  assert.equal(r.length, 50)
  assert.equal(r[0].x, 0)
  assert.equal(r[49].x, 4096)
  assert.equal(r[0].y, params.points[0].y)
  close(r[49].y, params.points[params.points.length - 1].y, 1e-9)
})

test('grid lines: x at frequencies of the file, y at round values', () => {
  const xs = xGridTicks(false, NYQUIST)
  assert.ok(xs.length >= 4)
  close(
    xToHz(xs[1], false, NYQUIST) - xToHz(xs[0], false, NYQUIST),
    xToHz(xs[2], false, NYQUIST) - xToHz(xs[1], false, NYQUIST),
    1e-6,
  )
  const octaves = xGridTicks(true, NYQUIST).map((x) => xToHz(x, true, NYQUIST))
  close(octaves[1] / octaves[0], 2, 1e-9)
  const ys = yGridTicks({ min: -15, max: 15 })
  assert.ok(ys.includes(50))
  assert.deepEqual(yGridTicks({ min: 5, max: 5 }), [])
})

test('the readout names the frequency and the value with its unit', () => {
  assert.equal(readoutText({ ...params, logScale: false }, NYQUIST, { x: 2047.5, y: 75 }), '12000 Hz  7.5 dB')
  assert.equal(readoutText(params, NYQUIST, null), '')
  assert.match(readoutText({ ...params, mode: 'passive', min: 0, max: 100 }, NYQUIST, { x: 0, y: 40 }), /40 %$/)
})
