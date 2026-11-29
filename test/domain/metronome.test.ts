import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILT_IN_SIGNATURES,
  DEFAULT_METRONOME,
  SOUND_SETS,
  beatFrame,
  beatFrames,
  clampMetronome,
  parseMetronome,
  parsePattern,
  renderMetronome,
  type Metronome,
} from '../../src/domain/metronome.ts'
import { DEFAULT_TEMPO } from '../../src/domain/tempo.ts'

const on: Metronome = { ...DEFAULT_METRONOME, enabled: true }
const tempo = { ...DEFAULT_TEMPO, bpm: 120 }
const peak = (a: Float32Array) => a.reduce((p, x) => Math.max(p, Math.abs(x)), 0)

test('parsePattern reads digits, caps them at 3 and skips other characters', () => {
  assert.deepEqual(parsePattern('1 3 3 3'), [1, 3, 3, 3])
  assert.deepEqual(parsePattern('1,0x9'), [1, 0, 3])
  assert.deepEqual(parsePattern(''), [1, 3, 3, 3])
  assert.deepEqual(parsePattern('abc'), [1, 3, 3, 3])
})

test('the built-in signatures have patterns that match their beats per bar', () => {
  assert.equal(BUILT_IN_SIGNATURES.length, 9)
  for (const s of BUILT_IN_SIGNATURES) assert.equal(parsePattern(s.pattern).length, s.beatsPerBar, s.name)
})

test('beatFrames counts a quarter-note tempo, and an eighth beat takes half as long', () => {
  assert.equal(beatFrames(48000, 120, 4), 24000)
  assert.equal(beatFrames(48000, 120, 8), 12000)
  assert.equal(beatFrame(3, 48000, 120, 4, 0), 72000)
  assert.equal(beatFrame(0, 48000, 120, 4, 500), 24000)
})

test('a disabled metronome is silent', () => {
  assert.ok(renderMetronome(DEFAULT_METRONOME, tempo, 48000, 0, 1000).every((x) => x === 0))
})

test('clicks fall on the beats and start at the song start', () => {
  const out = renderMetronome(on, { ...tempo, startMs: 500 }, 48000, 0, 60000)
  assert.ok(out.subarray(0, 24000).every((x) => x === 0))
  assert.notEqual(out[24001], 0)
  assert.notEqual(out[48001], 0)
})

test('a silent step still takes a beat', () => {
  const m = { ...on, pattern: '1 0 3' }
  const out = renderMetronome(m, tempo, 48000, 0, 72000)
  assert.notEqual(out[1], 0)
  assert.ok(out.subarray(24000 + 2, 48000).every((x) => x === 0))
  assert.notEqual(out[48001], 0)
})

test('the down beat sounds different from a regular beat', () => {
  const out = renderMetronome(on, tempo, 48000, 0, 48000)
  const diff = Array.from({ length: 200 }, (_, i) => out[i] - out[24000 + i]).some((d) => Math.abs(d) > 1e-3)
  assert.ok(diff)
})

test('volume scales the clicks', () => {
  const loud = renderMetronome({ ...on, volumeDb: 0 }, tempo, 48000, 0, 4800)
  const quiet = renderMetronome({ ...on, volumeDb: -20 }, tempo, 48000, 0, 4800)
  assert.ok(Math.abs(peak(quiet) / peak(loud) - 0.1) < 1e-6)
})

test('chunks join into the same samples as one call, even through a click', () => {
  const whole = renderMetronome(on, tempo, 44100, 0, 100000)
  for (const cut of [1, 1234, 22050, 22051, 60000]) {
    const a = renderMetronome(on, tempo, 44100, 0, cut)
    const b = renderMetronome(on, tempo, 44100, cut, 100000 - cut)
    assert.deepEqual([...a, ...b], [...whole], `cut at ${cut}`)
  }
})

test('every sound set makes three distinct clicks', () => {
  for (let set = 0; set < SOUND_SETS.length; set++) {
    const peaks = [1, 2, 3].map((kind) => {
      const out = renderMetronome({ ...on, soundSet: set, pattern: String(kind) }, tempo, 48000, 0, 4800)
      assert.ok(out.some((x) => x !== 0))
      return out.join(',')
    })
    assert.equal(new Set(peaks).size, 3, SOUND_SETS[set])
  }
})

test('clampMetronome and parseMetronome hold the fields', () => {
  const c = clampMetronome({ ...on, soundSet: 99, volumeDb: -500, noteLen: 0, outDev: 0 })
  assert.equal(c.soundSet, 9)
  assert.equal(c.volumeDb, -100)
  assert.equal(c.noteLen, 1)
  assert.equal(c.outDev, 1)
  assert.deepEqual(parseMetronome(DEFAULT_METRONOME), DEFAULT_METRONOME)
  assert.equal(parseMetronome({ ...DEFAULT_METRONOME, soundSet: 10 }), null)
  assert.equal(parseMetronome({ ...DEFAULT_METRONOME, enabled: 1 }), null)
  assert.equal(parseMetronome({ ...DEFAULT_METRONOME, pattern: 'x'.repeat(300) }), null)
  assert.equal(parseMetronome(null), null)
})
