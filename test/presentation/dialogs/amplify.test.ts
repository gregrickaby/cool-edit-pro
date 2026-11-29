import { test } from 'node:test'
import assert from 'node:assert/strict'
import { amplifyDbToGain, amplifyDefaults } from '../../../src/domain/effects/amplify.ts'
import {
  AMP_MAX_PERCENT,
  ampFromSlider,
  ampSliderPosition,
  ampSliderRange,
  ampText,
  amplifyParams,
  amplifyState,
  defaultAmplify,
  parseAmp,
  setPair,
} from '../../../src/presentation/dialogs/amplify.ts'

test('the defaults match Cool Edit: 100 % in and out, locked, linear fades, view in dB', () => {
  const s = defaultAmplify()
  assert.deepEqual(s.initial, { l: 100, r: 100 })
  assert.deepEqual(s.final, { l: 100, r: 100 })
  assert.equal(s.locked, true)
  assert.equal(s.logFades, false)
  assert.equal(s.dbView, true)
  assert.equal(s.dcAbsolute, true)
  assert.equal(s.peakPercent, 100)
})

test('the default state runs as the DSP defaults', () => {
  assert.deepEqual(amplifyParams(defaultAmplify(), false), amplifyDefaults)
})

test('amplification shows as % or dB, with 0 % at the -240 dB floor', () => {
  assert.equal(ampText(100, false), '100')
  assert.equal(ampText(100, true), '0')
  assert.equal(ampText(50, true), '-6.02')
  assert.equal(ampText(0, true), '-240')
  assert.equal(ampText(1e12, false), '16025040')
})

test('typed amplification becomes a percent in either unit and clamps to the box range', () => {
  assert.equal(parseAmp('250', false), 250)
  assert.equal(parseAmp('5000', false), 5000)
  assert.equal(parseAmp('99999999', false), AMP_MAX_PERCENT)
  assert.equal(parseAmp('-5', false), 0)
  assert.ok(Math.abs((parseAmp('-6', true) ?? 0) - 50.12) < 0.01)
  assert.ok(Math.abs((parseAmp('-300', true) ?? 0) - (parseAmp('-245', true) ?? 1)) < 1e-12)
  assert.equal(parseAmp('x', true), null)
})

test('typing 6.0206 dB uses Cool Edit’s own conversion', () => {
  assert.ok(Math.abs((parseAmp('6.0206', true) ?? 0) - 199.999726) < 1e-5)
})

test('the sliders run 0 to 300 % or -96 to +48 dB in hundredths', () => {
  assert.deepEqual(ampSliderRange(false), { min: 0, max: 30000 })
  assert.deepEqual(ampSliderRange(true), { min: -9600, max: 4800 })
  assert.equal(ampSliderPosition(300, false), 30000)
  assert.equal(ampSliderPosition(150, false), 15000)
  assert.equal(ampSliderPosition(9999, false), 30000)
  assert.equal(ampSliderPosition(0, true), -9600)
  assert.ok(Math.abs(ampSliderPosition(100, true)) < 1e-9)
  assert.equal(ampFromSlider(15000, false), 150)
  assert.equal(ampFromSlider(4800, true), amplifyDbToGain(48) * 100)
  assert.equal(ampFromSlider(-9600, true), amplifyDbToGain(-96) * 100)
})

test('a locked pair moves together and an unlocked pair moves one side', () => {
  assert.deepEqual(setPair({ l: 100, r: 100 }, 'l', 40, true), { l: 40, r: 40 })
  assert.deepEqual(setPair({ l: 100, r: 100 }, 'r', 40, true), { l: 40, r: 40 })
  assert.deepEqual(setPair({ l: 100, r: 100 }, 'r', 40, false), { l: 100, r: 40 })
})

test('a preset fills the state and the state turns back into the same settings', () => {
  const params = {
    ...amplifyDefaults,
    mode: 'fade' as const,
    initialLeft: 0,
    initialRight: 0.5,
    finalLeft: 1,
    finalRight: 2,
    lock: false,
    fadeKind: 'logarithmic' as const,
    dcAdjust: true,
    dcMode: 'differential' as const,
    dcLeft: 0.05,
    dcRight: -0.05,
  }
  const base = { ...defaultAmplify(), dbView: false }
  const s = amplifyState(params, base)
  assert.equal(s.dbView, false)
  assert.deepEqual(s.final, { l: 100, r: 200 })
  assert.deepEqual(amplifyParams(s, true), params)
})
