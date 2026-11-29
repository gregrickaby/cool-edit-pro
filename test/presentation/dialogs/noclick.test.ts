import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLICK_POP_ELIMINATOR_DEFAULTS, clickFftSize } from '../../../src/domain/effects/click-pop-eliminator.ts'
import { findClickThresholdLevels } from '../../../src/domain/effects/click-pop-detector.ts'
import { fillSingleClick } from '../../../src/domain/effects/click-pop-fill-single.ts'
import { autoFindClickLevels } from '../../../src/domain/effects/click-pop-autofind.ts'
import {
  BIG_POPS_SPEC,
  DISCRIMINATION_SPEC,
  FFT_SPEC,
  LEVEL_DB_SPEC,
  PASSES_SPEC,
  SENSITIVITY_SPEC,
  THRESHOLD_SPEC,
  canFillSingle,
  controlState,
  fillSingle,
  settingsError,
  steps,
  thresholdCurves,
  withAutoFoundLevels,
  withFoundLevels,
} from '../../../src/presentation/dialogs/noclick.ts'

const at = (pts: { x: number; y: number }[], x: number) => pts.find((q) => q.x === x)?.y ?? Number.NaN

const defaults = () => structuredClone(CLICK_POP_ELIMINATOR_DEFAULTS)

test('the boxes hold the limits Cool Edit clamps them to', () => {
  assert.deepEqual([THRESHOLD_SPEC.min, THRESHOLD_SPEC.max], [1, 150])
  assert.deepEqual([LEVEL_DB_SPEC.min, LEVEL_DB_SPEC.max], [-120, 10])
  assert.deepEqual([SENSITIVITY_SPEC.min, SENSITIVITY_SPEC.max], [4, 50])
  assert.deepEqual([DISCRIMINATION_SPEC.min, DISCRIMINATION_SPEC.max], [2, 100])
  assert.deepEqual([BIG_POPS_SPEC.min, BIG_POPS_SPEC.max], [30, 200])
  assert.deepEqual([PASSES_SPEC.min, PASSES_SPEC.max], [1, 32])
  assert.deepEqual([FFT_SPEC.min, FFT_SPEC.max], [8, 4096])
})

test('the reject column, big pops, passes, and FFT size follow their check boxes', () => {
  const p = defaults()
  assert.deepEqual(controlState(p), { reject: true, bigPops: true, passes: true, fftSize: false })
  p.secondLevel = false
  p.bigPops = false
  p.multiplePass = false
  p.fftAuto = false
  assert.deepEqual(controlState(p), { reject: false, bigPops: false, passes: false, fftSize: true })
})

test('threshold levels that would divide by zero give an error, not a throw', () => {
  assert.equal(settingsError(defaults()), '')
  assert.match(settingsError({ ...defaults(), maxThresholdDb: -24 }), /must differ/)
  assert.match(settingsError({ ...defaults(), minThresholdDb: -24 }), /must differ/)
  assert.match(settingsError({ ...defaults(), minThresholdDb: -120 }), /must differ/)
})

test('the graph curves run near each level and rise from min to max', () => {
  const { detect, reject } = thresholdCurves(defaults())
  assert.equal(detect[0].x, -80)
  assert.equal(detect[detect.length - 1].x, 0)
  assert.ok(Math.abs(at(detect, -24) - 15) < 2)
  assert.ok(Math.abs(at(reject, -24) - 28) < 2)
  assert.ok(at(detect, -12) > at(detect, -50))
})

test('steps runs the effect on a copy of the settings', () => {
  const p = defaults()
  const s = steps(p)
  assert.equal(s[0].effect, 'click-pop-eliminator')
  assert.deepEqual(s[0].params, p)
  assert.notEqual(s[0].params, p)
})

test('Find Threshold Levels Only fills the three threshold dB boxes and leaves the rest', () => {
  const tone = new Float32Array(4800).map((_, i) => 0.5 * Math.sin(i / 10))
  const next = withFoundLevels(defaults(), [tone], 48000)
  assert.ok(next)
  const levels = findClickThresholdLevels([tone], 48000)
  assert.deepEqual(
    [next.maxThresholdDb, next.minThresholdDb, next.avgThresholdDb],
    [levels?.maxDb, levels?.minDb, levels?.avgDb],
  )
  assert.deepEqual(
    { ...next, maxThresholdDb: 0, minThresholdDb: 0, avgThresholdDb: 0 },
    {
      ...defaults(),
      maxThresholdDb: 0,
      minThresholdDb: 0,
      avgThresholdDb: 0,
    },
  )
})

test('Find Threshold Levels Only needs two frames', () => {
  assert.equal(withFoundLevels(defaults(), [new Float32Array(1)], 48000), null)
})

test('Auto Find All Levels fills the three threshold dB boxes and the six thresholds, and leaves the rest', () => {
  const tone = new Float32Array(6000).map((_, i) => 0.3 * Math.sin(i / 10) + (i % 700 === 150 ? 0.5 : 0))
  const got = autoFindClickLevels([tone], 48000, defaults())
  const next = withAutoFoundLevels(defaults(), [tone], 48000)
  assert.deepEqual(next, {
    ...defaults(),
    maxThresholdDb: got.maxDb,
    minThresholdDb: got.minDb,
    avgThresholdDb: got.avgDb,
    maxDetect: got.maxDetect,
    avgDetect: got.avgDetect,
    minDetect: got.minDetect,
    maxReject: got.maxReject,
    avgReject: got.avgReject,
    minReject: got.minReject,
  })
})

test('Fill Single Click Now needs a selection under 5000 frames and a file it can edit', () => {
  assert.equal(canFillSingle({ hasSelection: true, selectionSamples: 4999, canRun: true }), true)
  assert.equal(canFillSingle({ hasSelection: true, selectionSamples: 5000, canRun: true }), false)
  assert.equal(canFillSingle({ hasSelection: false, selectionSamples: 100, canRun: true }), false)
  assert.equal(canFillSingle({ hasSelection: true, selectionSamples: 0, canRun: true }), false)
  assert.equal(canFillSingle({ hasSelection: true, selectionSamples: 100, canRun: false }), false)
})

test('fillSingle fills the selection with the dialog FFT settings', () => {
  const ch = new Float32Array(4000).map((_, i) => Math.sin(i * 0.05) * 0.5)
  ch[2000] = 1
  const p = { ...CLICK_POP_ELIMINATOR_DEFAULTS, fftAuto: false, fftSize: 100 }
  const out = fillSingle([ch], 1998, 5, p)
  assert.deepEqual(out, fillSingleClick([ch], 1998, 2002, { fftSize: clickFftSize(100), fftAuto: false }))
  assert.notEqual(out[0][2000], 1)
})
