import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_METER_OPTIONS,
  PEAK_HOLD_MS,
  ampToDb,
  clearChannel,
  meterPosition,
  meterSegments,
  newChannel,
  parseMeterOptions,
  scaleTicks,
  serializeMeterOptions,
  stepChannel,
} from '../../../src/presentation/shell/meter-model.ts'

test('ampToDb: full scale is 0 dB, half is about -6 dB, silence is -Infinity', () => {
  assert.equal(ampToDb(1), 0)
  assert.ok(Math.abs(ampToDb(0.5) + 6.0206) < 1e-3)
  assert.equal(ampToDb(0), -Infinity)
})

test('meterPosition maps amplitude onto the range, clamped to 0..1', () => {
  assert.equal(meterPosition(1, 60), 1)
  assert.equal(meterPosition(0, 60), 0)
  assert.equal(meterPosition(2, 60), 1)
  // 10^(-30/20) is -30 dB, the middle of a 60 dB range.
  assert.ok(Math.abs(meterPosition(10 ** (-30 / 20), 60) - 0.5) < 1e-9)
  assert.ok(Math.abs(meterPosition(10 ** (-15 / 20), 30) - 0.5) < 1e-9)
})

test('scaleTicks runs from the range floor to 0 dB, labelled in whole dB', () => {
  const ticks = scaleTicks(60)
  assert.equal(ticks[0].fraction, 0)
  assert.equal(ticks.at(-1)?.db, 0)
  assert.equal(ticks.at(-1)?.fraction, 1)
  assert.deepEqual(
    ticks.slice(0, 3).map((t) => t.label),
    ['dB', '-57', '-54'],
  )
  for (const range of [120, 90, 75, 60, 45, 30] as const) {
    const t = scaleTicks(range)
    assert.equal(t[0].db, -range)
    assert.ok(t.every((x) => x.fraction >= 0 && x.fraction <= 1))
  }
})

test('meterSegments: green, then yellow, then red, covering 0..1 with no gaps', () => {
  const segs = meterSegments(60)
  assert.deepEqual(
    segs.map((s) => s.color),
    ['green', 'yellow', 'red'],
  )
  assert.equal(segs[0].from, 0)
  assert.equal(segs.at(-1)?.to, 1)
  for (let i = 1; i < segs.length; i++) assert.equal(segs[i].from, segs[i - 1].to)
  assert.ok(Math.abs(segs[0].to - 54 / 60) < 1e-9)
})

test('meterSegments on a 30 dB range keeps every segment inside the bar', () => {
  const segs = meterSegments(30)
  assert.ok(segs.every((s) => s.from >= 0 && s.to <= 1 && s.to > s.from))
})

test('stepChannel follows the level and holds the peak', () => {
  let c = newChannel()
  c = stepChannel(c, 0.5, 0, 'dynamic')
  assert.equal(c.level, 0.5)
  assert.equal(c.peak, 0.5)
  c = stepChannel(c, 0.2, 100, 'dynamic')
  assert.equal(c.level, 0.2)
  assert.equal(c.peak, 0.5)
})

test('dynamic peaks reset to the current level after the hold time', () => {
  let c = stepChannel(newChannel(), 0.8, 0, 'dynamic')
  c = stepChannel(c, 0.1, PEAK_HOLD_MS - 1, 'dynamic')
  assert.equal(c.peak, 0.8)
  c = stepChannel(c, 0.1, PEAK_HOLD_MS, 'dynamic')
  assert.equal(c.peak, 0.1)
})

test('static peaks never reset on their own', () => {
  let c = stepChannel(newChannel(), 0.8, 0, 'static')
  c = stepChannel(c, 0.01, 60_000, 'static')
  assert.equal(c.peak, 0.8)
})

test('valleys track the quietest level and reset with the same hold rule', () => {
  let c = stepChannel(newChannel(), 0.5, 0, 'dynamic')
  c = stepChannel(c, 0.2, 100, 'dynamic')
  c = stepChannel(c, 0.7, 200, 'dynamic')
  assert.equal(c.valley, 0.2)
  c = stepChannel(c, 0.7, 100 + PEAK_HOLD_MS, 'dynamic')
  assert.equal(c.valley, 0.7)
})

test('a sample at full scale latches the clip flag until it is cleared', () => {
  let c = stepChannel(newChannel(), 1, 0, 'dynamic')
  assert.equal(c.clipped, true)
  c = stepChannel(c, 0.1, 10, 'dynamic')
  assert.equal(c.clipped, true)
  c = clearChannel(c)
  assert.equal(c.clipped, false)
  assert.equal(c.peak, 0)
})

test('a level just under full scale does not clip', () => {
  assert.equal(stepChannel(newChannel(), 0.999, 0, 'dynamic').clipped, false)
})

test('meter options round-trip, and bad input gives the defaults', () => {
  const opts = { ...DEFAULT_METER_OPTIONS, rangeDb: 90 as const, peakMode: 'static' as const, showValleys: true }
  assert.deepEqual(parseMeterOptions(serializeMeterOptions(opts)), opts)
  assert.deepEqual(parseMeterOptions(null), DEFAULT_METER_OPTIONS)
  assert.deepEqual(parseMeterOptions('{nope'), DEFAULT_METER_OPTIONS)
  assert.deepEqual(parseMeterOptions('{"rangeDb":7,"peakMode":"x"}'), DEFAULT_METER_OPTIONS)
})
