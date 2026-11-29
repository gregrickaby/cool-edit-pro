import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CLIP_RESTORATION_DEFAULTS } from '../../../src/domain/effects/clip-restoration.ts'
import {
  ATTENUATION_DB,
  FFT_SIZE,
  MIN_RUN,
  OVERHEAD_PERCENT,
  STATS_IDS,
  statisticsText,
  steps,
} from '../../../src/presentation/dialogs/noclip.ts'

const stereo = () => [new Float32Array([1, 1, 0, -1, 0]), new Float32Array([0.25, -0.5, 0.5, -0.25, 0])]

test('the boxes hold the limits the effect clamps them to', () => {
  assert.deepEqual([ATTENUATION_DB.min, ATTENUATION_DB.max], [-100, 100])
  assert.deepEqual([OVERHEAD_PERCENT.min, OVERHEAD_PERCENT.max], [0, 50])
  assert.deepEqual([MIN_RUN.min, MIN_RUN.max, MIN_RUN.decimals], [1, 20, 0])
  assert.deepEqual([FFT_SIZE.min, FFT_SIZE.max, FFT_SIZE.decimals], [8, 128, 0])
})

test('the statistics boxes are the left column then the right, as Cool Edit fills them', () => {
  assert.deepEqual(STATS_IDS, [
    { min: 1027, max: 1029, percent: 1031 },
    { min: 1028, max: 1030, percent: 1032 },
  ])
})

test('statistics show min and max on the 16-bit scale and the percent clipped, per channel', () => {
  // The last frame isn't scanned, so four frames count. Left: 1, 1 and -1 sit at the peaks; right: 0.5 and -0.5.
  assert.deepEqual(statisticsText(stereo(), 1), [
    { min: '-32768', max: '32768', percent: '75 %' },
    { min: '-16384', max: '16384', percent: '50 %' },
  ])
})

test('statistics use the overhead they are given', () => {
  // A 50 % overhead of the right channel's 0.5 peak takes in all four frames.
  assert.equal(statisticsText(stereo(), 50)?.[1].percent, '100 %')
})

test('a mono file fills only the left column', () => {
  assert.equal(statisticsText([stereo()[0]], 1)?.length, 1)
})

test('a selection too short to measure leaves the boxes as they were', () => {
  assert.equal(statisticsText([new Float32Array([1, -1])], 1), undefined)
})

test('steps runs the effect on a copy of the settings', () => {
  const p = structuredClone(CLIP_RESTORATION_DEFAULTS)
  const s = steps(p)
  assert.deepEqual(s, [{ effect: 'clip-restoration', params: p }])
  p.useFft = true
  assert.equal((s[0].params as typeof p).useFft, false)
})
