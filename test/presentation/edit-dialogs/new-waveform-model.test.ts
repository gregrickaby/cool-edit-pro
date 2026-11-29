import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_NEW_FORMAT,
  MAX_RATE_HZ,
  MIN_RATE_HZ,
  SAMPLE_RATES,
  parseSampleRate,
  parseStoredFormat,
  serializeFormat,
} from '../../../src/presentation/edit-dialogs/new-waveform-model.ts'

test('the rate list is the help order', () => {
  assert.deepEqual(SAMPLE_RATES, [11025, 22050, 32000, 44100, 48000, 96000])
})

test('a typed rate is a whole number of hertz inside the limits', () => {
  assert.equal(parseSampleRate('44100'), 44100)
  assert.equal(parseSampleRate(' 8000 '), 8000)
  assert.equal(parseSampleRate(String(MIN_RATE_HZ)), MIN_RATE_HZ)
  assert.equal(parseSampleRate(String(MAX_RATE_HZ)), MAX_RATE_HZ)
  for (const bad of [
    '',
    'abc',
    '44.1',
    '44100.5',
    '-48000',
    String(MIN_RATE_HZ - 1),
    String(MAX_RATE_HZ + 1),
    '1e4',
    '0x10',
  ])
    assert.equal(parseSampleRate(bad), null, bad)
})

test('the default format is 48 kHz 32-bit stereo', () => {
  assert.deepEqual(DEFAULT_NEW_FORMAT, { sampleRate: 48000, bits: 32, channels: 2 })
})

test('a stored format round-trips', () => {
  const f = { sampleRate: 22050, bits: 16, channels: 1 } as const
  assert.deepEqual(parseStoredFormat(serializeFormat(f)), f)
})

test('bad or missing stored values fall back to the default', () => {
  for (const raw of [
    null,
    '',
    'nope',
    '[]',
    'null',
    '{}',
    '{"sampleRate":"48000","bits":16,"channels":1}',
    '{"sampleRate":10,"bits":16,"channels":1}',
    '{"sampleRate":44100,"bits":24,"channels":1}',
    '{"sampleRate":44100,"bits":16,"channels":3}',
  ])
    assert.deepEqual(parseStoredFormat(raw), DEFAULT_NEW_FORMAT, String(raw))
})
