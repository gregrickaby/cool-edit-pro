import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SILENCE_TEMPLATE,
  formatSeconds,
  initialSeconds,
  parseSeconds,
  silenceStep,
} from '../../../src/presentation/edit-dialogs/silence-dialog.ts'

test('the template is Cool Edit’s Generate Silence: one seconds field, OK, Cancel and Help', () => {
  assert.equal(SILENCE_TEMPLATE.caption, 'Generate Silence')
  assert.deepEqual(
    SILENCE_TEMPLATE.controls.map((c) => [c[0], c[1]]),
    [
      ['STATIC', 65535],
      ['EDIT', 230],
      ['STATIC', 65535],
      ['PUSH', 1],
      ['PUSH', 2],
      ['PUSH', 222],
    ],
  )
})

test('the field opens on the last duration, and on 1 second when that is 0 or less', () => {
  assert.equal(initialSeconds(10), 10)
  assert.equal(initialSeconds(2.5), 2.5)
  assert.equal(initialSeconds(0), 1)
  assert.equal(initialSeconds(-3), 1)
})

test('the field shows the duration as %g does', () => {
  assert.equal(formatSeconds(10), '10')
  assert.equal(formatSeconds(1), '1')
  assert.equal(formatSeconds(0.5), '0.5')
  assert.equal(formatSeconds(1 / 3), '0.333333')
  assert.equal(formatSeconds(123456), '123456')
  assert.equal(formatSeconds(1234567), '1.23457e+06')
  assert.equal(formatSeconds(0.00001), '1e-05')
  assert.equal(formatSeconds(0.0001), '0.0001')
})

test('the field reads as atof does: the leading number, else 0', () => {
  assert.equal(parseSeconds('2.5'), 2.5)
  assert.equal(parseSeconds('  3s'), 3)
  assert.equal(parseSeconds('1e1'), 10)
  assert.equal(parseSeconds('.5'), 0.5)
  assert.equal(parseSeconds('-2'), -2)
  assert.equal(parseSeconds('abc'), 0)
  assert.equal(parseSeconds(''), 0)
})

test('OK makes a Silence step, held to 3600 seconds, and nothing for 0 or less', () => {
  assert.deepEqual(silenceStep(2), { effect: 'silence', params: { durationSeconds: 2 } })
  assert.deepEqual(silenceStep(90000), { effect: 'silence', params: { durationSeconds: 3600 } })
  assert.equal(silenceStep(0), null)
  assert.equal(silenceStep(-1), null)
})
