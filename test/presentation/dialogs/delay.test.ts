import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DELAY_CHANNELS,
  DELAY_MS,
  MIX_PERCENT,
  mixShares,
  snapDelayMs,
} from '../../../src/presentation/dialogs/delay.ts'

test('the delay slider runs -5000..5000 ms and the mix slider 0..100 %', () => {
  assert.deepEqual([DELAY_MS.min, DELAY_MS.max], [-5000, 5000])
  assert.deepEqual([MIX_PERCENT.min, MIX_PERCENT.max], [0, 100])
})

test('an edited delay snaps to a whole number of samples', () => {
  assert.equal(snapDelayMs(120, 48000), 120)
  assert.equal(snapDelayMs(0.01, 48000), 0)
  assert.equal(snapDelayMs(0.011, 48000), 1000 / 48000)
  assert.equal(snapDelayMs(-10.01, 1000), -10)
  assert.equal(snapDelayMs(1, 44100), 44000 / 44100)
})

test('the mix value is the delayed share, and the rest is the original', () => {
  assert.deepEqual(mixShares(75), { delayed: 75, original: 25 })
  assert.deepEqual(mixShares(0), { delayed: 0, original: 100 })
})

test('every control id is in the template, and the right channel lists its ids for mono', () => {
  const [left, right] = DELAY_CHANNELS
  assert.deepEqual(
    [left.delaySlider, left.delayEdit, left.mixSlider, left.mixEdit, left.invert],
    [226, 228, 227, 229, 238],
  )
  assert.deepEqual(
    [right.delaySlider, right.delayEdit, right.mixSlider, right.mixEdit, right.invert],
    [236, 234, 233, 235, 239],
  )
})
