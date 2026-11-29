import { test } from 'node:test'
import assert from 'node:assert/strict'
import { graphicPhaseShifterDefaults, phaseGraphAt } from '../../../src/domain/effects/graphic-phase-shifter.ts'
import {
  CHANNEL_KEYS,
  CHANNEL_LABELS,
  FFT_SIZE_OPTIONS,
  addShiftPoint,
  degreeTicks,
  flatPoints,
  frequencyTicks,
  hzAtGraphX,
  graphXForHz,
  isWideRange,
  moveShiftPoint,
  removeShiftPoint,
  sampleShift,
  setLogScale,
  steps,
  withRange,
} from '../../../src/presentation/dialogs/shifter.ts'

const d = graphicPhaseShifterDefaults

test('the dropdowns follow the domain: FFT sizes 1024 to 262144, channels in preset order', () => {
  assert.deepEqual(FFT_SIZE_OPTIONS[0], '1024')
  assert.deepEqual(FFT_SIZE_OPTIONS[FFT_SIZE_OPTIONS.length - 1], '262144')
  assert.deepEqual(CHANNEL_KEYS, ['left', 'right', 'both'])
  assert.equal(CHANNEL_LABELS.length, 3)
})

test('Flat is the defaults’ line at y 1800', () => {
  assert.deepEqual(flatPoints(), [
    { x: 0, y: 1800 },
    { x: 4096, y: 1800 },
  ])
})

test('the range box sets ±360 or ±180 degrees and keeps the points', () => {
  const narrow = withRange(d, false)
  assert.equal(narrow.minDegrees, -180)
  assert.equal(narrow.maxDegrees, 180)
  assert.deepEqual(narrow.points, d.points)
  assert.equal(isWideRange(narrow), false)
  assert.equal(isWideRange(withRange(narrow, true)), true)
})

test('moving a point rounds it, clamps it, and keeps the ends at x 0 and 4096', () => {
  const pts = [
    { x: 0, y: 1800 },
    { x: 2000, y: 1800 },
    { x: 4096, y: 1800 },
  ]
  assert.deepEqual(moveShiftPoint(pts, 0, { x: 300.4, y: 5000 }).points[0], { x: 0, y: 3600 })
  assert.deepEqual(moveShiftPoint(pts, 2, { x: 10, y: -5 }).points[2], { x: 4096, y: 0 })
  const r = moveShiftPoint(pts, 1, { x: 1000.6, y: 900.2 })
  assert.deepEqual(r.points[r.index], { x: 1001, y: 900 })
})

test('points are added between the ends and removed except the ends', () => {
  const pts = flatPoints()
  assert.equal(addShiftPoint(pts, { x: 0, y: 10 }).index, -1)
  const r = addShiftPoint(pts, { x: 512.3, y: 3000.7 })
  assert.deepEqual(r.points[r.index], { x: 512, y: 3001 })
  assert.equal(removeShiftPoint(r.points, 0).length, 3)
  assert.equal(removeShiftPoint(r.points, 1).length, 2)
})

test('Log Frequency Scale re-spaces inner points so each keeps its frequency', () => {
  const p = {
    ...d,
    logScale: false,
    points: [
      { x: 0, y: 0 },
      { x: 400, y: 3600 },
      { x: 4096, y: 0 },
    ],
  }
  const on = setLogScale(p, true)
  assert.equal(on.logScale, true)
  assert.equal(on.points[0].x, 0)
  assert.equal(on.points[2].x, 4096)
  const hz = hzAtGraphX(400, false, 24000)
  assert.ok(Math.abs(hzAtGraphX(on.points[1].x, true, 24000) - hz) < hz * 0.01)
  assert.deepEqual(setLogScale(on, false).points[1], p.points[1])
  assert.equal(setLogScale(p, false), p)
})

test('graph x and Hz convert both ways on each scale', () => {
  for (const log of [false, true]) {
    const x = graphXForHz(1000, log, 24000)
    assert.ok(Math.abs(hzAtGraphX(x, log, 24000) - 1000) < 1e-6)
  }
  assert.equal(hzAtGraphX(4095, false, 24000), 24000)
})

test('the drawn curve is the domain’s graph at each x', () => {
  const p = { ...d, spline: true, points: [...flatPoints().slice(0, 1), { x: 2000, y: 3000 }, flatPoints()[1]] }
  for (const pt of sampleShift(p, 24000, 50)) {
    const f = hzAtGraphX(pt.x, p.logScale, 24000) / 24000
    assert.equal(pt.y, Math.min(Math.max(phaseGraphAt(p, Math.min(f, 1)), 0), 3600))
  }
})

test('ticks sit on the graph: degrees on y, Hz on x', () => {
  const y = degreeTicks(withRange(d, false))
  assert.ok(y.includes(1800))
  assert.ok(y.every((v) => v >= 0 && v <= 3600))
  const x = frequencyTicks(true, 24000)
  assert.ok(x.length > 3)
  assert.ok(x.every((v) => v >= 0 && v <= 4096))
})

test('steps runs the Graphic Phase Shifter on a copy of the settings', () => {
  const s = steps(d)
  assert.equal(s[0].effect, 'graphic-phase-shifter')
  assert.deepEqual(s[0].params, d)
  assert.notEqual(s[0].params, d)
})
