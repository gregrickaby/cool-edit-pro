import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONVOLUTION_MAX_IMPULSE_FRAMES,
  addConvolutionEcho,
  convolutionDefaults,
  emptyImpulse,
  type ConvolutionImpulse,
} from '../../../src/domain/effects/convolution.ts'
import {
  IMPULSE_FILE_MAX_BYTES,
  addEcho,
  canAddSelection,
  defaultFields,
  defaultScaledBy,
  impulsePeak,
  impulseSummary,
  impulseToData,
  impulseTrace,
  minDelayText,
  steps,
  viewScale,
} from '../../../src/presentation/dialogs/convolve.ts'

const imp = (channels: 1 | 2, values: number[]): ConvolutionImpulse => ({
  channels,
  samples: Float64Array.from(values),
})

test('Scaled by opens at the selection over 192 plus 1, and Add Sel. stops at 220000 frames', () => {
  assert.equal(defaultScaledBy(0), 1)
  assert.equal(defaultScaledBy(1920), 11)
  assert.equal(canAddSelection(220_000), true)
  assert.equal(canAddSelection(220_001), false)
})

test('the summary uses Cool Edit strings', () => {
  assert.equal(impulseSummary(emptyImpulse(1), ''), 'No Impulse Loaded (No Impulse File)')
  assert.equal(impulseSummary(imp(2, [1, 0, 0, 1]), 'a.imp'), '2-point Stereo Impulse Loaded Impulse File: a.imp')
  assert.equal(impulseSummary(imp(1, [1, 0, 0]), ''), '3-point Mono Impulse Loaded (No Impulse File)')
})

test('Normalized View scales by 1 over the peak and labels it', () => {
  assert.deepEqual(viewScale(0.25, false), { gain: 1, text: '1:1' })
  assert.equal(viewScale(0.25, true).text, '4:1')
  assert.equal(viewScale(2.5, true).text, '1:2.5')
  assert.equal(viewScale(3, true).text, '1:3')
  assert.equal(impulsePeak(imp(2, [0.1, -0.9, 0.2, 0]), false), 0.2)
  assert.equal(impulsePeak(imp(2, [0.1, -0.9, 0.2, 0]), true), 0.9)
})

test('the FIR hint follows the size', () => {
  assert.equal(minDelayText(128, 44100), '(use delay > 1 ms)')
  assert.equal(minDelayText(4410, 44100), '(use delay > 50 ms)')
})

test('Add Echo is the domain echo, with no right gain on a mono impulse', () => {
  const f = { ...defaultFields, delayMs: 10, maxHz: 22050, left: 50, right: 80 }
  const want = addConvolutionEcho(
    emptyImpulse(1),
    { delayFrames: 441, firSize: 128, minHz: 0, maxHz: 22050, left: 0.5, right: 0 },
    44100,
  )
  assert.deepEqual(addEcho(emptyImpulse(1), f, 44100), want)
})

test('steps carry the impulse as numbers, cut to the most frames, and none without one', () => {
  assert.deepEqual(steps(convolutionDefaults, impulseToData(emptyImpulse(1))), [])
  const data = impulseToData(imp(1, [0.5, 0.25]))
  assert.deepEqual(steps(convolutionDefaults, data), [
    { effect: 'convolution', params: { ...convolutionDefaults, impulse: { channels: 1, samples: [0.5, 0.25] } } },
  ])
  const big = impulseToData({ channels: 1, samples: new Float64Array(CONVOLUTION_MAX_IMPULSE_FRAMES + 5) })
  assert.equal(big?.samples.length, CONVOLUTION_MAX_IMPULSE_FRAMES)
  assert.ok(IMPULSE_FILE_MAX_BYTES >= CONVOLUTION_MAX_IMPULSE_FRAMES * 16)
})

test('the trace draws min and max per column in %', () => {
  const pts = impulseTrace(imp(2, [1, -0.5, 0, 0.5]), 1, 1, 1000, 10)
  assert.deepEqual(
    pts.map((p) => p.y),
    [-50, -50, 50, 50],
  )
})
