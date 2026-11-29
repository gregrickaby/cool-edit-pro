import { test } from 'node:test'
import assert from 'node:assert/strict'
import { designScientificFilter, scientificFiltersDefaults } from '../../../src/domain/effects/scientific-filters.ts'
import type { ScientificFiltersSettings } from '../../../src/domain/effects/scientific-filters.ts'
import {
  FILTER_MODES,
  FILTER_TYPES,
  controlState,
  dbToGain,
  edgeFields,
  floorFor,
  gainToDb,
  isExtended,
  responseCurve,
  secondaryCurve,
  steps,
  tryDesign,
  withEdgeFields,
  withMode,
} from '../../../src/presentation/dialogs/scifilt.ts'

const RATE = 44100
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)
const make = (over: Partial<ScientificFiltersSettings>): ScientificFiltersSettings => ({
  ...structuredClone(scientificFiltersDefaults),
  ...over,
})

test('the tabs follow Cool Edit', () => {
  assert.deepEqual(
    FILTER_TYPES.map((t) => t.label),
    ['Bessel', 'Butterworth', 'Chebychev 1', 'Chebychev 2'],
  )
  assert.deepEqual(
    FILTER_MODES.map((t) => t.label),
    ['Low Pass', 'High Pass', 'Band Pass', 'Band Stop'],
  )
})

test('edgeFields reads the cutoffs and widths in Hz for each mode', () => {
  const e: [number, number, number, number] = [0.01, 0.02, 0.03, 0.05]
  const hz = (mode: ScientificFiltersSettings['mode']) => edgeFields(make({ mode, edgeFractions: e }), 1000)
  assert.deepEqual(hz('lowPass'), { cutoffHz: 10, transitionHz: 10, highCutoffHz: 30, highWidthHz: 20 })
  assert.equal(hz('highPass').cutoffHz, 20)
  assert.deepEqual(hz('bandPass'), { cutoffHz: 20, transitionHz: 10, highCutoffHz: 30, highWidthHz: 20 })
  assert.deepEqual(hz('bandStop'), { cutoffHz: 10, transitionHz: 10, highCutoffHz: 50, highWidthHz: 20 })
})

test('in Order mode the widths are 0.125 of their cutoff', () => {
  const lp = withEdgeFields(
    make({ mode: 'lowPass' }),
    { cutoffHz: 10000, transitionHz: 1, highCutoffHz: 0, highWidthHz: 0 },
    RATE,
  )
  close(lp.edgeFractions[0] * RATE, 10000)
  close(lp.edgeFractions[1] * RATE, 11250)
  const hp = withEdgeFields(
    make({ mode: 'highPass' }),
    { cutoffHz: 250, transitionHz: 1, highCutoffHz: 0, highWidthHz: 0 },
    RATE,
  )
  close(hp.edgeFractions[0] * RATE, 218.75)
  close(hp.edgeFractions[1] * RATE, 250)
})

test('in Transition Bandwidth mode the widths are the typed ones', () => {
  const p = make({ mode: 'bandPass', fixedOrder: false })
  const q = withEdgeFields(p, { cutoffHz: 500, transitionHz: 50, highCutoffHz: 1500, highWidthHz: 20 }, RATE)
  assert.deepEqual(
    q.edgeFractions.map((e) => Math.round(e * RATE * 1e6) / 1e6),
    [450, 500, 1500, 1520],
  )
})

test('a band high cutoff at or below the low one moves to 100 Hz above it', () => {
  const p = withEdgeFields(
    make({ mode: 'bandStop' }),
    { cutoffHz: 1000, transitionHz: 0, highCutoffHz: 900, highWidthHz: 0 },
    RATE,
  )
  close(edgeFields(p, RATE).highCutoffHz, 1100)
})

test('edges stay inside (0, 0.5) of the rate', () => {
  const p = withEdgeFields(
    make({ mode: 'lowPass' }),
    { cutoffHz: 30000, transitionHz: 0, highCutoffHz: 0, highWidthHz: 0 },
    RATE,
  )
  for (const e of p.edgeFractions) assert.ok(e > 0 && e < 0.5)
})

test('withMode keeps the cutoff the dialog shows', () => {
  const lp = make({ mode: 'lowPass', edgeFractions: [0.02, 0.0225, 0.05, 0.06] })
  const hp = withMode(lp, 'highPass', RATE)
  close(edgeFields(hp, RATE).cutoffHz, 0.02 * RATE)
  close(designScientificFilter(hp).sections.length, designScientificFilter(lp).sections.length)
})

test('gains are shown in dB and stored linear', () => {
  close(dbToGain(3), 1.41254, 1e-5)
  close(gainToDb(1.41254), 3, 1e-4)
  close(gainToDb(1), 0)
})

test('Extended Range is a graph floor under -50 dB', () => {
  assert.equal(isExtended(make({ graphFloorDb: -50 })), false)
  assert.equal(isExtended(make({ graphFloorDb: -120 })), true)
  assert.equal(isExtended(make({ graphFloorDb: floorFor(true) })), true)
  assert.equal(isExtended(make({ graphFloorDb: floorFor(false) })), false)
})

test('controlState enables the fields Cool Edit does', () => {
  const bessel = controlState(make({ type: 'bessel', fixedOrder: false }))
  assert.equal(bessel.transitionChoice, false)
  assert.equal(bessel.order, true)
  assert.equal(bessel.stopAttn, false)
  assert.equal(bessel.passRipple, false)
  const butterOrder = controlState(make({ type: 'butterworth', fixedOrder: true }))
  assert.equal(butterOrder.stopAttn, false)
  const butterWidth = controlState(make({ type: 'butterworth', fixedOrder: false, mode: 'bandPass' }))
  assert.equal(butterWidth.order, false)
  assert.equal(butterWidth.transition, true)
  assert.equal(butterWidth.stopAttn, true)
  assert.equal(butterWidth.highWidth, true)
  assert.equal(controlState(make({ type: 'chebyshev2', fixedOrder: true })).stopAttn, true)
  assert.equal(controlState(make({ type: 'chebyshev1' })).actualRipple, true)
  assert.equal(controlState(make({ mode: 'lowPass' })).bandRows, false)
})

test('tryDesign gives the capped order, or the design error', () => {
  const r = tryDesign(make({ type: 'butterworth', order: 80 }))
  assert.ok('design' in r && r.design.order === 66)
  const bad = tryDesign(make({ mode: 'bandPass', edgeFractions: [0.1, 0.3, 0.2, 0.4] }))
  assert.ok('error' in bad && /Scientific Filters/.test(bad.error))
})

test('the curves come from the domain design', () => {
  const d = designScientificFilter(make({ type: 'butterworth', mode: 'lowPass', order: 6 }))
  const axis = { min: 13.75, max: RATE / 2, scale: 'log' as const }
  const curve = responseCurve(d, RATE, axis, 64)
  assert.equal(curve.length, 64)
  assert.ok(Math.abs(curve[0].y) < 0.01)
  assert.ok(curve[63].y < -60)
  const phase = secondaryCurve(d, RATE, axis, 'phase', 64)
  assert.ok(phase[63].y < -180, 'phase is unwrapped past -180')
  const delay = secondaryCurve(d, RATE, axis, 'delay', 64)
  assert.ok(delay[0].y > 0)
})

test('steps runs Scientific Filters with a copy of the settings', () => {
  const p = make({ order: 4 })
  const s = steps(p)
  assert.deepEqual(s, [{ effect: 'scientific-filters', params: p }])
  assert.notEqual(s[0].params, p)
})
