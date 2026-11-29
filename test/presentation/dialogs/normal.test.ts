import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dcText, levelText, parseDc, parseLevel } from '../../../src/presentation/dialogs/normal.ts'

test('the Normalize to -3 dB favorite shows as 70.7 % and -3.012 dB', () => {
  assert.equal(levelText(0.707, false), '70.7')
  assert.equal(levelText(0.707, true), '-3.012')
  assert.equal(levelText(1, true), '0')
  assert.equal(levelText(1, false), '100')
})

test('percent shows 2 decimals and dB shows 3, with trailing zeros trimmed', () => {
  assert.equal(levelText(0.70795, false), '70.8')
  assert.equal(levelText(0.123456, false), '12.35')
  assert.equal(levelText(0.5, true), '-6.021')
  assert.equal(levelText(0, true), '-240')
})

test('typed levels become a fraction in either unit', () => {
  assert.equal(parseLevel('70.7', false), 0.707)
  assert.equal(parseLevel('100', false), 1)
  assert.ok(Math.abs(parseLevel('-3', true) - 0.70795) < 1e-4)
  assert.equal(parseLevel('0', true), 1)
})

test('OK reads back the level as the box rounds it', () => {
  assert.equal(parseLevel('70.12345', false), 0.7012)
  assert.equal(parseLevel('70.12545', false), 0.7013)
  assert.equal(parseLevel('-3.0004', true), parseLevel('-3', true))
})

test('text with no number reads as 0, and levels are not clamped', () => {
  assert.equal(parseLevel('x', false), 0)
  assert.equal(parseLevel('', false), 0)
  assert.equal(parseLevel('5000', false), 50)
  assert.equal(parseLevel('x', true), 1)
  assert.ok(Math.abs(parseLevel('20', true) - 10) < 1e-9)
})

test('the DC box shows and reads a percent of full scale', () => {
  assert.equal(dcText(0), '0')
  assert.equal(dcText(0.1), '10')
  assert.equal(dcText(-0.025), '-2.5')
  assert.equal(parseDc('10'), 0.1)
  assert.equal(parseDc('-2.5'), -0.025)
  assert.equal(parseDc('x'), 0)
})

test('the DC offset stays within full scale', () => {
  assert.equal(parseDc('250'), 1)
  assert.equal(parseDc('-250'), -1)
})
