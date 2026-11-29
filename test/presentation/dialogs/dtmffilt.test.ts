import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DB_SPEC,
  HZ_SPEC,
  TONE_IDS,
  WIDTH_LABELS,
  steps,
  toneDbShown,
  widthAt,
  withTone,
} from '../../../src/presentation/dialogs/dtmffilt.ts'
import { notchFilterDefaults } from '../../../src/domain/effects/notch-filter.ts'
import { textToValue } from '../../../src/presentation/dialogs/common.ts'

test('the Notch Width list maps to the domain widths', () => {
  assert.deepEqual(WIDTH_LABELS, ['Narrow', 'Very Narrow', 'Super Narrow'])
  assert.equal(widthAt(0), 'narrow')
  assert.equal(widthAt(1), 'veryNarrow')
  assert.equal(widthAt(2), 'superNarrow')
  assert.equal(widthAt(-1), null)
  assert.equal(widthAt(3), null)
})

test('there are six tone rows', () => {
  assert.equal(TONE_IDS.length, 6)
  assert.equal(TONE_IDS.length, notchFilterDefaults.tones.length)
})

test('the tone dB fields show the fixed value while Fix Attenuations is on', () => {
  const p = structuredClone(notchFilterDefaults)
  assert.equal(toneDbShown(p, 0), 25)
  assert.equal(toneDbShown({ ...p, fixAttenuation: true, fixedAttenuationDb: 40 }, 0), 40)
})

test('withTone changes one tone and leaves the input alone', () => {
  const p = structuredClone(notchFilterDefaults)
  const q = withTone(p, 2, { frequencyHz: 1000, enabled: false })
  assert.deepEqual(q.tones[2], { enabled: false, frequencyHz: 1000, attenuationDb: 12 })
  assert.deepEqual(q.tones[1], p.tones[1])
  assert.equal(p.tones[2].frequencyHz, 300)
})

test('fields take any number and never give NaN', () => {
  assert.equal(textToValue('abc', DB_SPEC), null)
  assert.equal(textToValue('-12.5 dB', DB_SPEC), -12.5)
  assert.equal(textToValue('1e9', DB_SPEC), 1e6)
  assert.equal(textToValue('0', HZ_SPEC), HZ_SPEC.min)
  assert.equal(textToValue('1209.5Hz', HZ_SPEC), 1209.5)
  assert.ok(HZ_SPEC.min > 0)
})

test('steps runs the Notch Filter on a copy of the settings', () => {
  const p = structuredClone(notchFilterDefaults)
  const s = steps(p)
  assert.equal(s.length, 1)
  assert.equal(s[0].effect, 'notch-filter')
  assert.deepEqual(s[0].params, p)
  assert.notEqual(s[0].params, p)
})
