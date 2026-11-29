import { test } from 'node:test'
import assert from 'node:assert/strict'
import { echoDefaults } from '../../../src/domain/effects/echo.ts'
import {
  BANDS,
  DECAY_PERCENT,
  DELAY_MS,
  EQ_SLIDER_MAX,
  MONO_DISABLED,
  MONO_HIDDEN,
  VOLUME_PERCENT,
  bandLabel,
  bandText,
  eqToSlider,
  lockPairs,
  pairsDiffer,
  setSide,
  sliderToEq,
} from '../../../src/presentation/dialogs/echo.ts'

test('decay and initial volume run 0..100 %, the delay 0..2000 ms', () => {
  assert.deepEqual([DECAY_PERCENT.min, DECAY_PERCENT.max], [0, 100])
  assert.deepEqual([VOLUME_PERCENT.min, VOLUME_PERCENT.max], [0, 100])
  assert.deepEqual([DELAY_MS.min, DELAY_MS.max], [0, 2000])
})

test('an EQ slider runs 0..150 from the top for 0..-15 dB in 0.1 dB steps', () => {
  assert.equal(EQ_SLIDER_MAX, 150)
  assert.equal(eqToSlider(0), 150)
  assert.equal(eqToSlider(-15), 0)
  assert.equal(eqToSlider(-4.3), 107)
  assert.equal(eqToSlider(-4.35), 107)
  assert.equal(eqToSlider(-20), 0)
  assert.equal(eqToSlider(3), 150)
  assert.equal(sliderToEq(150), 0)
  assert.equal(sliderToEq(107), -4.3)
  assert.equal(sliderToEq(0), -15)
  assert.equal(bandText(-4.3), '-4.3')
  assert.equal(bandText(0), '0')
})

test('band labels are fractions of the sample rate, in whole Hz under 1 kHz and K above', () => {
  const at48 = BANDS.map((b) => bandLabel(48000, b.fraction))
  assert.deepEqual(at48, ['24K', '8K', '3.2K', '1.5K', '750', '375', '187', '93'])
  assert.deepEqual(
    BANDS.map((b) => bandLabel(44100, b.fraction)),
    ['22K', '7.3K', '2.9K', '1.3K', '689', '344', '172', '86'],
  )
})

test('band 0 is the top band, on slider 129', () => {
  assert.deepEqual(
    BANDS.map((b) => b.slider),
    [129, 130, 138, 139, 140, 141, 142, 143],
  )
  assert.deepEqual(
    BANDS.map((b) => b.value),
    [150, 131, 132, 133, 134, 135, 136, 137],
  )
  assert.deepEqual(
    BANDS.map((b) => b.name),
    [153, 154, 155, 156, 157, 158, 159, 160],
  )
})

test('Lock copies left to right, and a locked side moves both', () => {
  const p = lockPairs({ ...echoDefaults, lockLeftRight: true })
  assert.equal(p.rightDelayMs, p.leftDelayMs)
  assert.equal(p.rightDecayPercent, p.leftDecayPercent)
  assert.equal(p.rightInitialPercent, p.leftInitialPercent)
  const q = setSide(p, 'delay', 1, 50)
  assert.deepEqual([q.leftDelayMs, q.rightDelayMs], [50, 50])
  const r = setSide({ ...echoDefaults, lockLeftRight: false }, 'decay', 1, 10)
  assert.deepEqual([r.leftDecayPercent, r.rightDecayPercent], [64, 10])
})

test('pairs that differ turn Lock off', () => {
  assert.equal(pairsDiffer(echoDefaults), true)
  assert.equal(pairsDiffer(lockPairs(echoDefaults)), false)
})

test('a mono file hides the right channel and Lock, and disables Echo Bounce', () => {
  for (const id of [213, 214, 217, 219, 221, 225, 104]) assert.ok(MONO_HIDDEN.includes(id))
  assert.deepEqual(MONO_DISABLED, [212])
})
