import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateSilence, silenceDefaults, silenceFrames } from '../../../src/domain/effects/silence.ts'

test('the default is 10 seconds', () => {
  assert.equal(silenceDefaults.durationSeconds, 10)
})

test('the frame count is rate times seconds, truncated', () => {
  assert.equal(silenceFrames(1, 48000), 48000)
  assert.equal(silenceFrames(0.00001, 44100), 0)
  assert.equal(silenceFrames(1.5, 44100), 66150)
  assert.equal(silenceFrames(1 / 3, 44100), 14700)
  assert.equal(silenceFrames(0.0001, 44100), 4)
})

test('no duration, a negative one or a non-number makes nothing', () => {
  assert.equal(silenceFrames(0, 48000), 0)
  assert.equal(silenceFrames(-2, 48000), 0)
  assert.equal(silenceFrames(Number.NaN, 48000), 0)
})

test('it returns zeroed channels of the length, one per channel', () => {
  const out = generateSilence({ durationSeconds: 0.5 }, 2, 8000)
  assert.equal(out.length, 2)
  for (const ch of out) {
    assert.equal(ch.length, 4000)
    assert.ok(ch.every((v) => v === 0))
  }
  assert.equal(generateSilence({ durationSeconds: 1 }, 1, 100).length, 1)
})
