import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChannelStatistics, Statistics } from '../../../src/domain/effects/statistics.ts'
import {
  HISTOGRAM_X,
  HISTOGRAM_Y,
  RMS_WINDOW_SPEC,
  arrowTargets,
  bitDepthText,
  defaultStats,
  formatStatDc,
  formatStatLevel,
  formatStatNumber,
  histogramColumnPercents,
  statsClipboardText,
  statsReadings,
} from '../../../src/presentation/dialogs/stats.ts'
import { textToValue } from '../../../src/presentation/dialogs/common.ts'

const chan = (o: Partial<ChannelStatistics> = {}): ChannelStatistics => ({
  minSample: -16384,
  maxSample: 12000.5,
  minSampleAt: 10,
  maxSampleAt: 20,
  peakDb: -6.0206,
  clipped: 0,
  firstClipAt: -1,
  dcPercent: 0.01234,
  minRmsDb: -40.126,
  maxRmsDb: -9.994,
  minRmsAt: 30,
  maxRmsAt: 40,
  averageRmsDb: -20.5,
  totalRmsDb: -18.25,
  histogram: new Uint32Array(2600),
  ...o,
})

const stats = (channels: ChannelStatistics[], bitDepth = 16): Statistics => ({ channels, bitDepth, histogramMax: 1 })

test('the defaults match the dialog: square-wave reference, account for DC, 50 ms window, left channel', () => {
  assert.deepEqual(defaultStats(), { square: true, accountForDc: true, windowMs: 50, channel: 0 })
})

test('the RMS window is whole milliseconds from 1 up', () => {
  assert.equal(textToValue('0', RMS_WINDOW_SPEC), 1)
  assert.equal(textToValue('12.6', RMS_WINDOW_SPEC), 13)
})

test('numbers show up to 9 truncated decimals with trailing zeros dropped', () => {
  assert.equal(formatStatNumber(0), '0')
  assert.equal(formatStatNumber(-16384), '-16384')
  assert.equal(formatStatNumber(12000.5), '12000.5')
  assert.equal(formatStatNumber(1 / 3), '0.333333333')
  assert.equal(formatStatNumber(-90.13), '-90.13')
})

test('levels round half up to hundredths, truncating toward zero, and show -inf at or under -294 dB', () => {
  assert.equal(formatStatLevel(-44), '-43.99 dB')
  assert.equal(formatStatLevel(-90.1399), '-90.13 dB')
  assert.equal(formatStatLevel(-6.0206), '-6.01 dB')
  assert.equal(formatStatLevel(3.0149), '3.01 dB')
  assert.equal(formatStatLevel(3.016), '3.02 dB')
  assert.equal(formatStatLevel(0), '0 dB')
  assert.equal(formatStatLevel(-294), '-inf dB')
  assert.equal(formatStatLevel(-303.0103), '-inf dB')
})

test('DC offset shows thousandths of a percent', () => {
  assert.equal(formatStatDc(0.01234), '0.012 %')
  assert.equal(formatStatDc(0.0126), '0.013 %')
  assert.equal(formatStatDc(0), '0 %')
})

test('bit depth is blank before measuring, float at 32 and a count otherwise', () => {
  assert.equal(bitDepthText(0), '')
  assert.equal(bitDepthText(32), 'float')
  assert.equal(bitDepthText(16), '16')
})

test('readings fill both columns for stereo', () => {
  const r = statsReadings(stats([chan(), chan({ clipped: 3, minSample: -1 })]), 2)
  assert.equal(r.get(1035), '-16384')
  assert.equal(r.get(1036), '12000.5')
  assert.equal(r.get(1037), '-6.01 dB')
  assert.equal(r.get(1042), '0')
  assert.equal(r.get(1043), '3')
  assert.equal(r.get(1047), '-1')
  assert.equal(r.get(1050), '0.012 %')
  assert.equal(r.get(1038), '-40.12 dB')
  assert.equal(r.get(1040), '-9.98 dB')
  assert.equal(r.get(1066), '-20.49 dB')
  assert.equal(r.get(1045), '-18.24 dB')
  assert.equal(r.get(1069), '16')
})

test('mono fills only the left column', () => {
  const r = statsReadings(stats([chan()]), 1)
  assert.equal(r.get(1035), '-16384')
  assert.equal(r.has(1047), false)
  assert.equal(r.has(1067), false)
})

test('a selection no longer than the window shows dashes for the RMS range and total', () => {
  const short = chan({ minRmsDb: 1000, maxRmsDb: -1000, minRmsAt: -1, maxRmsAt: -1 })
  const r = statsReadings(stats([short, short]), 2)
  for (const id of [1038, 1039, 1040, 1041, 1045, 1046]) assert.equal(r.get(id), '-', String(id))
})

test('the right average shows -inf when the left one does, as in Cool Edit', () => {
  const r = statsReadings(stats([chan({ averageRmsDb: -300 }), chan()]), 2)
  assert.equal(r.get(1066), '-inf dB')
  assert.equal(r.get(1067), '-inf dB')
})

test('the arrows go to each figure’s frame, the peak to the larger swing, and turn off with nothing to show', () => {
  const t = arrowTargets(stats([chan(), chan({ minSample: -100, maxSample: 200, clipped: 1, firstClipAt: 7 })]), 2)
  assert.equal(t.get(1051), 10)
  assert.equal(t.get(1054), 20)
  assert.equal(t.get(1064), 10)
  assert.equal(t.get(1065), 20)
  assert.equal(t.get(1062), null)
  assert.equal(t.get(1063), 7)
  assert.equal(t.get(1056), 30)
  assert.equal(t.get(1059), 40)
  const none = arrowTargets(stats([chan({ minRmsAt: -1 }), chan()]), 2)
  for (const id of [1056, 1057, 1058, 1059]) assert.equal(none.get(id), null)
})

test('Copy Data to Clipboard writes a tab-separated table and the window', () => {
  const text = statsClipboardText(stats([chan(), chan({ clipped: 2 })]), 2, 50)
  const lines = text.split('\r\n')
  assert.equal(lines[0], '\tLeft\tRight')
  assert.equal(lines[1], 'Min Sample Value:\t-16384\t-16384')
  assert.equal(lines[2], 'Max Sample Value:\t12000.5\t12000.5')
  assert.equal(lines[3], 'Peak Amplitude:\t-6.02 dB\t-6.02 dB')
  assert.equal(lines[4], 'Possibly Clipped:\t0\t2')
  assert.equal(lines[5], 'DC Offset:\t0.012 %\t0.012 %')
  assert.equal(lines[6], 'Minimum RMS Power:\t-40.13 dB\t-40.13 dB')
  assert.equal(lines[10], 'Actual Bit Depth:\t16 Bits\t16 Bits')
  assert.equal(lines[11], '')
  assert.equal(lines[12], 'Using RMS Window of 50 ms')
  assert.ok(text.endsWith(' ms\r\n'))
  assert.equal(statsClipboardText(stats([chan()]), 1, 50).split('\r\n')[1], 'Min Sample Value:\t-16384')
})

test('histogram columns show the busiest bin under each, as a percent of the busiest overall', () => {
  const hist = new Uint32Array(2600)
  hist[(-60 + 120) * 20] = 4
  hist[(-30 + 120) * 20 + 3] = 8
  const cols = histogramColumnPercents(hist, 8, -90, 0, 0, 9)
  assert.equal(cols.length, 9)
  assert.equal(cols[3], 50)
  assert.equal(cols[6], 100)
  assert.equal(cols[0], 0)
  const shifted = histogramColumnPercents(hist, 8, -93, -3, 3, 9)
  assert.deepEqual([...shifted], [...cols])
})

test('the histogram axes start at -120..10 dB across and run 0..100 percent up', () => {
  assert.deepEqual([HISTOGRAM_X.min, HISTOGRAM_X.max], [-120, 10])
  assert.deepEqual([HISTOGRAM_Y.min, HISTOGRAM_Y.max], [0, 100])
})
