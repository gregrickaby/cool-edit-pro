import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HUE_RANGE,
  PAN_RANGE,
  VOLUME_RANGE,
  panFromScroll,
  panScroll,
  readHue,
  readNumber,
  volumeFromScroll,
  volumeScroll,
} from '../../../src/presentation/multitrack/wave-block-props-model.ts'

test('the volume bar runs from -48 dB at the bottom to +20 dB at the top, in hundredths of a dB', () => {
  assert.deepEqual(VOLUME_RANGE, { min: -4800, max: 2000 })
  assert.equal(volumeScroll(0), 0)
  assert.equal(volumeScroll(-6.5), -650)
  assert.equal(volumeScroll(30), 2000)
  assert.equal(volumeScroll(-90), -4800)
  assert.equal(volumeFromScroll(-650), -6.5)
  assert.equal(volumeFromScroll(2000), 20)
})

test('the pan bar runs from left 100 to right 100, in tenths', () => {
  assert.deepEqual(PAN_RANGE, { min: -1000, max: 1000 })
  assert.equal(panScroll(-25.5), -255)
  assert.equal(panScroll(120), 1000)
  assert.equal(panFromScroll(-255), -25.5)
})

test('the hue box takes a whole number from 0 to 255', () => {
  assert.deepEqual(HUE_RANGE, { min: 0, max: 255 })
  assert.equal(readHue('140'), 140)
  assert.equal(readHue(' 7 '), 7)
  assert.equal(readHue('256'), null)
  assert.equal(readHue('-1'), null)
  assert.equal(readHue('abc'), null)
})

test('readNumber reads a typed number, or null', () => {
  assert.equal(readNumber('-3.25'), -3.25)
  assert.equal(readNumber(' 4 '), 4)
  assert.equal(readNumber(''), null)
  assert.equal(readNumber('x'), null)
  assert.equal(readNumber('Infinity'), null)
})

test('readNumber reads decimal numbers only, as atof would not read hex or binary', () => {
  assert.equal(readNumber('0x10'), null)
  assert.equal(readNumber('0b11'), null)
  assert.equal(readNumber('1,5'), null)
  assert.equal(readNumber(' -12.5 '), -12.5)
  assert.equal(readNumber('.5'), 0.5)
  assert.equal(readNumber('+3.'), 3)
  assert.equal(readNumber('1e2'), 100)
  assert.equal(readNumber('1e999'), null)
})
