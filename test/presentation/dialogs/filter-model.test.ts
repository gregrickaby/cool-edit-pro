import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fftFilterDefaults } from '../../../src/domain/effects/fft-filter.ts'
import {
  DEFAULT_TRANSITION,
  FLAT_TRANSITION,
  addTransitionPoint,
  factorFromPrecision,
  filterSettings,
  moveTransitionPoint,
  precisionFromFactor,
  previewAllowed,
  removeTransitionPoint,
  responseTrace,
  variableState,
} from '../../../src/presentation/dialogs/filter-model.ts'

test('the Precision Factor turns into a hop of trunc(fftSize / factor) samples', () => {
  assert.equal(precisionFromFactor(2048, 2), 1024)
  assert.equal(precisionFromFactor(2048, 3), 682)
  assert.equal(precisionFromFactor(8192, 128), 64)
  assert.equal(precisionFromFactor(2048, 1), 1024)
  assert.equal(precisionFromFactor(2048, 500), 16)
  assert.equal(precisionFromFactor(128, 128), 1)
})

test('a hop reads back as its Precision Factor, held to 2..128', () => {
  assert.equal(factorFromPrecision(8192, 4096), 2)
  assert.equal(factorFromPrecision(2048, 682), 3)
  assert.equal(factorFromPrecision(2048, 1), 128)
  assert.equal(factorFromPrecision(2048, 2048), 2)
})

test('locked settings carry no variable part', () => {
  const state = variableState(fftFilterDefaults)
  const p = filterSettings(fftFilterDefaults, { ...state, locked: true })
  assert.equal('variable' in p, false)
})

test('unlocked settings carry the final and transition curves, Morph and the hop', () => {
  const state = { ...variableState(fftFilterDefaults), locked: false, morph: true, factor: 4 }
  const p = filterSettings({ ...fftFilterDefaults, fftSize: 4096 }, state)
  assert.deepEqual(p.variable, {
    finalPoints: state.finalPoints,
    transitionPoints: DEFAULT_TRANSITION,
    morph: true,
    precision: 1024,
  })
})

test('the state of locked settings starts with a flat final curve and the default transition', () => {
  const s = variableState({
    ...fftFilterDefaults,
    points: [
      { x: 0, y: 10 },
      { x: 4096, y: 90 },
    ],
  })
  assert.equal(s.locked, true)
  assert.equal(s.morph, false)
  assert.equal(s.factor, 2)
  assert.deepEqual(s.finalPoints, fftFilterDefaults.points)
  assert.deepEqual(s.transitionPoints, DEFAULT_TRANSITION)
})

test('the state of unlocked settings reads their variable part back', () => {
  const variable = {
    finalPoints: [
      { x: 0, y: 1 },
      { x: 4096, y: 2 },
    ],
    transitionPoints: [
      { x: 0, y: 100 },
      { x: 1000, y: 0 },
    ],
    morph: true,
    precision: 4096,
  }
  const s = variableState({ ...fftFilterDefaults, fftSize: 8192, variable })
  assert.deepEqual(s, {
    locked: false,
    finalPoints: variable.finalPoints,
    transitionPoints: variable.transitionPoints,
    morph: true,
    factor: 2,
  })
})

test('transition points move within 0..1000 and 0..100, with the ends held at x 0 and 1000', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 500, y: 50 },
    { x: 1000, y: 100 },
  ]
  assert.deepEqual(moveTransitionPoint(pts, 0, { x: 300, y: 120 }).points[0], { x: 0, y: 100 })
  assert.deepEqual(moveTransitionPoint(pts, 1, { x: 700.4, y: 20.6 }).points[1], { x: 700, y: 21 })
  const added = addTransitionPoint(pts, { x: 250, y: 30 })
  assert.equal(added.index, 1)
  assert.equal(added.points.length, 4)
  assert.equal(addTransitionPoint(pts, { x: 1000, y: 30 }).index, -1)
  assert.equal(removeTransitionPoint(pts, 1).length, 2)
  assert.equal(removeTransitionPoint(pts, 0).length, 3)
})

test('the Transition Curve Flat is a straight line from the initial to the final filter', () => {
  assert.deepEqual(FLAT_TRANSITION, [
    { x: 0, y: 0 },
    { x: 1000, y: 100 },
  ])
})

test('Preview is allowed only while Lock to Constant Filter is on', () => {
  const vs = variableState(fftFilterDefaults)
  assert.equal(previewAllowed({ ...vs, locked: true }), true)
  assert.equal(previewAllowed({ ...vs, locked: false }), false)
})

test('the response trace runs from low to high frequency, left to right, and skips NaN bins', () => {
  const values = Float64Array.from([0.5, Number.NaN, 0.25, 1])
  assert.deepEqual(responseTrace(values, false), [
    { x: 1, y: 0.5 },
    { x: 0.5, y: 0.25 },
    { x: 0.25, y: 1 },
  ])
})

test('with Log Scale the response trace spreads 10 octaves across the box', () => {
  const values = new Float64Array(512).fill(1)
  const t = responseTrace(values, true)
  assert.equal(t[0].x, 1)
  // Bin 256 sits an octave under the top: 9/10 of the way across, to the bin.
  assert.ok(Math.abs(t[256].x - 0.9) <= 1 / 512)
  // The lowest bin, 1/512 of Nyquist, is 9 octaves down: a tenth of the way across.
  assert.ok(Math.abs(t[511].x - 0.1) <= 1 / 512)
})
