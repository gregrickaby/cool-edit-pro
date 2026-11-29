import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fullReverbDefaults } from '../../../src/domain/effects/full-reverb.ts'
import { sliderToValue, textToValue, valueToSlider, sliderRange } from '../../../src/presentation/dialogs/common.ts'
import {
  ATTACK_MS,
  BAND_DB,
  ROOM_M3,
  TOTAL_MS,
  bandHz,
  bandPoints,
  dragBand,
  highPassHint,
  reverbFromRoom,
  roomText,
  DIMENSION,
  LOCATION,
  MIX,
} from '../../../src/presentation/dialogs/fullverb.ts'

test('the room text truncates each side to 0.1 m', () => {
  assert.equal(roomText(52351, 0.815), '41.8 x 51.3 x 24.3 m')
})

test('"Set Reverb based on Room Size" gives the Sabine length and half the sides in feet', () => {
  assert.deepEqual(reverbFromRoom(52351, 0.815), { totalLengthMs: 4760, attackTimeMs: 192 })
  const small = reverbFromRoom(60, 1)
  assert.ok(small.totalLengthMs < 1000 && small.attackTimeMs < 30)
})

test('the high-pass hint names the lowest standing wave, and is blank at 20 Hz or below', () => {
  assert.equal(highPassHint(52351, 0.815), '')
  assert.match(highPassHint(50, 1), /^\(try \d+ Hz\)$/)
})

test('a slider keeps to its range while the edit box takes the wider one', () => {
  assert.equal(valueToSlider(8000, TOTAL_MS.slider), 100)
  assert.equal(textToValue('8000', TOTAL_MS.edit), 8000)
  assert.equal(textToValue('1', ATTACK_MS.edit), 2)
  assert.equal(sliderToValue(100, ATTACK_MS.slider), 200)
  assert.equal(sliderToValue(0, ROOM_M3.slider), 20)
  assert.equal(textToValue('250000', ROOM_M3.edit), 250000)
  assert.equal(sliderToValue(100, BAND_DB.slider), 20)
  assert.equal(sliderToValue(0, BAND_DB.slider), -30)
})

test('the band sliders run on a log scale up to Nyquist, the high shelf from 1 kHz', () => {
  assert.deepEqual(bandHz(44100).slider, {
    min: 20,
    max: 22050,
    decimals: 3,
    scale: 'log',
    slider: { min: 0, max: 10000 },
  })
  assert.equal(bandHz(44100, 1000).slider.min, 1000)
  assert.equal(textToValue('0.5', bandHz(44100).edit), 1)
})

test('the graph shows one point per band', () => {
  const s = fullReverbDefaults
  assert.deepEqual(bandPoints(s), [
    { x: s.lowShelfHz, y: s.lowShelfDb },
    { x: s.midBandHz, y: s.midBandDb },
    { x: s.highShelfHz, y: s.highShelfDb },
  ])
})

test('dragging a point sets that band, kept inside its sliders', () => {
  const s = fullReverbDefaults
  const a = dragBand(s, 1, { x: 1000, y: 6 }, 44100)
  assert.deepEqual([a.midBandHz, a.midBandDb], [1000, 6])
  const b = dragBand(s, 0, { x: 5, y: -200 }, 44100)
  assert.deepEqual([b.lowShelfHz, b.lowShelfDb], [20, -30])
  const c = dragBand(s, 2, { x: 10, y: 99 }, 44100)
  assert.deepEqual([c.highShelfHz, c.highShelfDb], [1000, 20])
  assert.equal(dragBand(s, 3, { x: 1, y: 1 }, 44100), s)
})

test('the sliders take the scroll ranges Cool Edit sets', () => {
  assert.deepEqual(sliderRange(ATTACK_MS.slider), { min: 0, max: 2000 })
  assert.deepEqual(sliderRange(ROOM_M3.slider), { min: 0, max: 30000 })
  assert.deepEqual(sliderRange(DIMENSION.slider), { min: 0, max: 10000 })
  assert.deepEqual(sliderRange(LOCATION.slider), { min: 0, max: 2000 })
  assert.deepEqual(sliderRange(MIX.slider), { min: 0, max: 2000 })
  assert.deepEqual(sliderRange(BAND_DB.slider), { min: 8000, max: 13000 })
  assert.equal(valueToSlider(0, BAND_DB.slider, sliderRange(BAND_DB.slider)), 11000)
  const hz = bandHz(44100).slider
  assert.deepEqual(sliderRange(hz), { min: 0, max: 10000 })
  assert.equal(Math.round(valueToSlider(Math.sqrt(20 * 22050), hz, sliderRange(hz))), 5000)
})
