import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TEMPO,
  NEW_SESSION_TEMPO,
  addTap,
  barsRulerLabel,
  beatFrames,
  bpmFromTaps,
  clampTempo,
  extractBpm,
  extractedStartMs,
  formatBars,
  formatBarsLength,
  highlightedCount,
  parseBars,
  parseTempo,
  startFrames,
  startMsForBeatAt,
  type Tempo,
} from '../../src/domain/tempo.ts'

const rate = 48000
const t = DEFAULT_TEMPO

test('defaults are Cool Edit’s preferences and the new-session tempo', () => {
  assert.deepEqual(DEFAULT_TEMPO, { bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  assert.equal(NEW_SESSION_TEMPO.bpm, 145)
})

test('a position reads bar:beat.tick from 1', () => {
  assert.equal(formatBars(0, rate, t), '1:1.00')
  assert.equal(formatBars(24000, rate, t), '1:2.00')
  assert.equal(formatBars(72000, rate, t), '1:4.00')
  assert.equal(formatBars(96000, rate, t), '2:1.00')
  assert.equal(formatBars(12000, rate, t), '1:1.08')
})

test('a tick that rounds up to the next beat carries', () => {
  assert.equal(formatBars(23999, rate, t), '1:2.00')
  assert.equal(formatBars(95999, rate, t), '2:1.00')
})

test('the tick takes as many digits as the ticks per beat need', () => {
  assert.equal(formatBars(12000, rate, { ...t, ticksPerBeat: 2 }), '1:1.1')
  assert.equal(formatBars(12000, rate, { ...t, ticksPerBeat: 10 }), '1:1.5')
  assert.equal(formatBars(12000, rate, { ...t, ticksPerBeat: 100 }), '1:1.50')
  assert.equal(formatBars(12000, rate, { ...t, ticksPerBeat: 1000 }), '1:1.500')
  assert.equal(formatBars(12000, rate, { ...t, ticksPerBeat: 3600 }), '1:1.1800')
})

test('the beat length scales the beats: an eighth note beat is half as long', () => {
  const eighth = { ...t, beatLength: 8 }
  assert.equal(beatFrames(rate, eighth), 12000)
  assert.equal(formatBars(12000, rate, eighth), '1:2.00')
  assert.equal(formatBars(48000, rate, eighth), '2:1.00')
  assert.equal(formatBars(24000, rate, { ...t, beatLength: 2 }), '1:1.16'.replace('16', '08'))
})

test('other sample rates and beats per bar', () => {
  assert.equal(formatBars(22050, 44100, t), '1:2.00')
  assert.equal(formatBars(66150, 44100, { ...t, beatsPerBar: 3 }), '2:1.00')
  assert.equal(formatBars(66150, 44100, { ...t, beatsPerBar: 7 }), '1:4.00')
})

test('the song start moves bar 1 beat 1, and a position before it counts back from bar 0', () => {
  const late = { ...t, startMs: 500 }
  assert.equal(startFrames(rate, late), 24000)
  assert.equal(formatBars(24000, rate, late), '1:1.00')
  assert.equal(formatBars(48000, rate, late), '1:2.00')
  assert.equal(formatBars(0, rate, late), '0:4.00')
  assert.equal(formatBars(24000 - 96000, rate, late), '0:1.00')
  assert.equal(formatBars(0, rate, { ...t, startMs: 2000 }), '0:1.00')
})

test('a length counts from 0 and ignores the song start', () => {
  assert.equal(formatBarsLength(0, rate, t), '0:0.00')
  assert.equal(formatBarsLength(96000, rate, { ...t, startMs: 700 }), '1:0.00')
  assert.equal(formatBarsLength(24000 + 12000, rate, t), '0:1.08')
})

test('typed text parses back to the frame', () => {
  assert.equal(parseBars('1:1', rate, t), 0)
  assert.equal(parseBars('1:1.00', rate, t), 0)
  assert.equal(parseBars('2:1.00', rate, t), 96000)
  assert.equal(parseBars('1:2', rate, t), 24000)
  assert.equal(parseBars('1:1.08', rate, t), 12000)
  assert.equal(parseBars('3', rate, t), 192000)
  assert.equal(parseBars(' 2:3.04 ', rate, t), 96000 + 48000 + 6000)
  assert.equal(parseBars('1:2', rate, { ...t, startMs: 500 }), 48000)
})

test('a length parses from 0', () => {
  assert.equal(parseBars('1:0.00', rate, t, false), 96000)
  assert.equal(parseBars('0:1', rate, t, false), 24000)
})

test('text that is not a position, or lands before frame 0, is refused', () => {
  for (const bad of ['', 'x', '1:', ':1', '1:1:1', '-1:1', '1.5.5', '0:1', '1:1 beat'])
    assert.equal(parseBars(bad, rate, t), null, bad)
  assert.equal(parseBars('1:1', rate, { ...t, startMs: 500 }), 24000)
})

test('formatting and parsing agree on every tick of a bar', () => {
  const tempo: Tempo = { bpm: 133, beatsPerBar: 3, beatLength: 4, ticksPerBeat: 24, startMs: 120 }
  for (let f = 0; f < 6 * rate; f += 997) {
    const text = formatBars(f, rate, tempo)
    const back = parseBars(text, rate, tempo)
    assert.ok(back !== null)
    assert.equal(formatBars(back, rate, tempo), text)
  }
})

test('Extract fits the count to the selection', () => {
  assert.equal(extractBpm(96000, rate, 4, 'beats', 4), 120)
  assert.equal(extractBpm(96000, rate, 1, 'bars', 4), 120)
  assert.equal(extractBpm(96000, rate, 8, 'beats', 4), 240)
  assert.equal(extractBpm(100000, rate, 4, 'beats', 4), 115.2)
  assert.equal(extractBpm(0, rate, 1, 'beats', 4) > 0, true)
  assert.equal(extractBpm(96000, rate, 4, 'beats', 0), 120)
})

test('Highlighted counts the beats or bars in the selection', () => {
  assert.equal(highlightedCount(96000, rate, t, 'beats'), 4)
  assert.equal(highlightedCount(96000, rate, t, 'bars'), 1)
  assert.equal(highlightedCount(48000, rate, { ...t, bpm: 100 }, 'beats'), 2)
})

test('Extract starts the song at the bar line before the selection', () => {
  assert.ok(Math.abs(extractedStartMs(100000, rate, 120, 4) - 83.33) < 1e-9)
  assert.equal(extractedStartMs(96000, rate, 120, 4), 0)
  assert.equal(extractedStartMs(0, rate, 120, 4), 0)
})

test('Current Beat At sets the song start so the cursor reads it', () => {
  assert.equal(startMsForBeatAt('1:1.00', 48000, rate, t), 1000)
  assert.equal(startMsForBeatAt('2:1', 120000, rate, t), 500)
  assert.equal(startMsForBeatAt('nope', 0, rate, t), null)
  const ms = startMsForBeatAt('3:2.00', 200000, rate, t)
  assert.ok(ms !== null)
  assert.equal(formatBars(200000, rate, { ...t, startMs: ms }), '3:2.00')
})

test('the ruler label drops the tick from a step of a beat or more', () => {
  assert.equal(barsRulerLabel(24000, rate, t, 24000), '1:2')
  assert.equal(barsRulerLabel(96000, rate, t, 96000), '2:1')
  assert.equal(barsRulerLabel(12000, rate, t, 12000), '1:1.08')
})

test('clampTempo holds each field to the dialog limits and cuts whole numbers', () => {
  assert.deepEqual(clampTempo({ bpm: 5000, beatsPerBar: 99, beatLength: 0, ticksPerBeat: 1, startMs: 3 }), {
    bpm: 1280,
    beatsPerBar: 64,
    beatLength: 1,
    ticksPerBeat: 2,
    startMs: 3,
  })
  assert.deepEqual(clampTempo({ bpm: 1, beatsPerBar: 4.9, beatLength: 4.2, ticksPerBeat: 9999, startMs: NaN }), {
    bpm: 2,
    beatsPerBar: 4,
    beatLength: 4,
    ticksPerBeat: 3600,
    startMs: 0,
  })
  assert.deepEqual(clampTempo({ ...t, bpm: NaN }).bpm, 120)
})

test('parseTempo accepts only a tempo in range', () => {
  assert.deepEqual(parseTempo({ ...t }), t)
  assert.equal(parseTempo(null), null)
  assert.equal(parseTempo({ ...t, bpm: 1 }), null)
  assert.equal(parseTempo({ ...t, bpm: '120' }), null)
  assert.equal(parseTempo({ ...t, beatsPerBar: 4.5 }), null)
  assert.equal(parseTempo({ ...t, ticksPerBeat: 1 }), null)
  assert.equal(parseTempo({ ...t, startMs: Infinity }), null)
  assert.equal(parseTempo({ bpm: 120 }), null)
})

test('taps average the gaps, restart after a pause and keep the last few', () => {
  let taps: number[] = []
  assert.equal(bpmFromTaps(taps), null)
  taps = addTap(taps, 1000)
  assert.equal(bpmFromTaps(taps), null)
  taps = addTap(taps, 1500)
  assert.equal(bpmFromTaps(taps), 120)
  taps = addTap(taps, 2000)
  taps = addTap(taps, 2510)
  assert.equal(bpmFromTaps(taps), 119.21)
  taps = addTap(taps, 2510 + 2001)
  assert.deepEqual(taps, [4511])
  assert.equal(bpmFromTaps(taps), null)
  for (let i = 0; i < 30; i++) taps = addTap(taps, 5000 + i * 600)
  assert.equal(taps.length, 9)
  assert.equal(bpmFromTaps(taps), 100)
})

test('tapped tempos are held to the BPM limits', () => {
  assert.equal(bpmFromTaps([0, 10]), 1280)
  assert.equal(bpmFromTaps([0, 1999]), 30.02)
  assert.equal(bpmFromTaps([5, 5]), null)
  assert.equal(addTap([5000], 4000).length, 1)
})
