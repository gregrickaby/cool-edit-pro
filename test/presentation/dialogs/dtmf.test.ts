import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AMPLITUDE_SPEC,
  DTMF_COLS,
  DTMF_ROWS,
  HZ_SPEC,
  TONE_SPEC,
  TWIST_SPEC,
  dtmfPreviewStep,
  dtmfStep,
  keypadTones,
  resetToDtmf,
  usableCharacters,
} from '../../../src/presentation/dialogs/dtmf.ts'
import { dtmfDefaults, dtmfFrames } from '../../../src/domain/effects/dtmf.ts'

test('the fields hold the dialog limits', () => {
  assert.deepEqual([TONE_SPEC.min, TONE_SPEC.max], [1, 10000])
  assert.deepEqual([AMPLITUDE_SPEC.min, AMPLITUDE_SPEC.max], [0, 200])
  assert.deepEqual([TWIST_SPEC.min, TWIST_SPEC.max], [-100, 100])
  assert.deepEqual([HZ_SPEC.min, HZ_SPEC.max], [0, 50000])
})

test('the usable characters follow the signal type and the pause character', () => {
  assert.equal(usableCharacters('dtmf', ','), '1234567890*#abcd,')
  assert.equal(usableCharacters('custom', ','), '1234567890*#abcd,')
  assert.equal(usableCharacters('mf', ','), '1234567890*#abc,')
  assert.equal(usableCharacters('dtmf', ''), '1234567890*#abcd')
})

test('the keypad shows the standard tones, the custom ones, or none for MF', () => {
  const custom = { ...dtmfDefaults, signals: 'custom' as const, lowHz: [1, 2, 3, 4], highHz: [5, 6, 7, 8] }
  assert.deepEqual(keypadTones(custom), { low: [1, 2, 3, 4], high: [5, 6, 7, 8] })
  assert.deepEqual(keypadTones({ ...custom, signals: 'dtmf' }), { low: [...DTMF_ROWS], high: [...DTMF_COLS] })
  assert.deepEqual(keypadTones({ ...custom, signals: 'mf' }).low, [null, null, null, null])
})

test('Reset to DTMF puts back the standard tones', () => {
  const p = resetToDtmf({ ...dtmfDefaults, lowHz: [1, 1, 1, 1], highHz: [1, 1, 1, 1] })
  assert.deepEqual(p.lowHz, [...DTMF_ROWS])
  assert.deepEqual(p.highHz, [...DTMF_COLS])
})

test('the step carries a copy of the settings', () => {
  const p = { ...dtmfDefaults, dialString: '911' }
  const step = dtmfStep(p)
  assert.deepEqual(step, { effect: 'dtmf', params: p })
  if (step.effect === 'dtmf') assert.notEqual(step.params.lowHz, p.lowHz)
})

test('Preview plays at most 30 s of the dial string', () => {
  const rate = 48000
  const long = { ...dtmfDefaults, dialString: '1'.repeat(255), toneSeconds: 5, breakSeconds: 5 }
  const step = dtmfPreviewStep(long, rate)
  assert.equal(step.effect, 'dtmf')
  if (step.effect !== 'dtmf') return
  assert.ok(step.params.dialString.length >= 1 && step.params.dialString.length < 255)
  assert.ok(dtmfFrames(step.params, rate) <= 30 * rate || step.params.dialString.length === 1)
  const short = { ...dtmfDefaults, dialString: '123' }
  const same = dtmfPreviewStep(short, rate)
  assert.deepEqual(same, dtmfStep(short))
})
