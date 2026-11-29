import assert from 'node:assert/strict'
import { test } from 'node:test'

import { MUSIC_DURATIONS, MUSIC_KEYS, type MusicNote, musicSemitones } from '../../src/domain/effects/music.ts'
import {
  createMusicMidiPlayer,
  musicMidiEvents,
  musicMidiNote,
  musicMidiSetup,
  parseInstrument,
} from '../../src/domain/music-midi.ts'

const note = (patch: Partial<MusicNote> = {}): MusicNote => ({
  step: 14,
  duration: 4,
  accidental: 0,
  mask: 1,
  ...patch,
})
const settings = { key: 5, tempo: 240, octave: 0 }
const on = (n: number) => [
  [0x9c, n, 80],
  [0x90, n, 80],
]
const off = (n: number) => [
  [0x8c, n, 0],
  [0x80, n, 0],
]

test('setup sends program and volume on channels 13 and 1, with two-byte program changes', () => {
  assert.deepEqual(musicMidiSetup(5), [
    [0xcc, 5],
    [0xbc, 7, 100],
    [0xc0, 5],
    [0xb0, 7, 100],
  ])
})

test('parseInstrument reads leading digits and clamps to 0..127', () => {
  assert.equal(parseInstrument('12'), 12)
  assert.equal(parseInstrument(' 7abc'), 7)
  assert.equal(parseInstrument('abc'), 0)
  assert.equal(parseInstrument(''), 0)
  assert.equal(parseInstrument('-4'), 0)
  assert.equal(parseInstrument('999'), 127)
})

test('the step 14 is MIDI note 60 in C, and the octave moves it by 12', () => {
  assert.equal(musicMidiNote(5, note({ step: 14 }), 0, 0), 60)
  assert.equal(musicMidiNote(5, note({ step: 14 }), 0, -1), 72)
  assert.equal(musicMidiNote(5, note({ step: 14 }), 0, 1), 48)
  assert.equal(musicMidiNote(5, note({ step: 14 }), 2, 0), 62)
})

test('notes outside 0..127 are null', () => {
  assert.equal(musicMidiNote(5, note({ step: -40 }), 0, -3), null)
  assert.equal(musicMidiNote(5, note({ step: 60 }), 0, 3), null)
})

test('musicMidiNote matches Cool Edit’s arithmetic over every step, key, accidental, octave and bit', () => {
  for (let step = -20; step <= 50; step++) {
    for (let key = 0; key < MUSIC_KEYS.length; key++) {
      for (const acc of [-2, -1, 0, 1, 2]) {
        for (let oct = -3; oct <= 3; oct++) {
          for (let bit = 0; bit < 30; bit++) {
            const draw = 14 - step
            let degree = draw % 7
            let semis = 12 * Math.trunc(draw / 7) - 12 * oct
            if (degree < 0) {
              degree += 7
              semis -= 12
            }
            const midi = 0x45 - (Math.trunc((key + 60) / 7) - Math.trunc((key + 12 * degree) / 7) - acc - semis - bit)
            const n = note({ step, accidental: acc })
            assert.equal(musicSemitones(key, n, bit) + 12 * oct, 69 - midi)
            const got = musicMidiNote(key, n, bit, oct)
            if (midi >= 0 && midi <= 127) assert.equal(got, midi)
            else assert.equal(got, null)
          }
        }
      }
    }
  }
})

test('each note waits trunc(beats * 80 * 750 / tempo), at every tempo and duration', () => {
  for (const tempo of [60, 100, 240, 777, 5000]) {
    for (let d = 0; d < MUSIC_DURATIONS.length; d++) {
      const p = createMusicMidiPlayer({ ...settings, tempo }, [note({ duration: d })])
      const want = Math.trunc((MUSIC_DURATIONS[d] * 80 * 750) / tempo)
      assert.equal(p.tick(100).waitMs, Math.max(10, want))
    }
  }
})

test('a wait under 10 ms becomes 10', () => {
  const p = createMusicMidiPlayer({ ...settings, tempo: 9999 }, [note({ duration: 10 })])
  assert.equal(p.tick(100).waitMs, 10)
})

test('the wait wraps at 16 bits', () => {
  const p = createMusicMidiPlayer({ ...settings, tempo: 1 }, [note({ duration: 0 })])
  assert.equal(p.tick(100).waitMs, Math.max(10, (4 * 80 * 750) & 0xffff))
})

test('a note sends channel 13 then channel 1, and holds trunc(90000 * beats / tempo) ms', () => {
  const p = createMusicMidiPlayer(settings, [note(), note({ step: 13 })])
  assert.deepEqual(p.tick(100).messages, on(60))
  // hold = 90000 * 1 / 240 = 375, so the note ends after 475
  assert.deepEqual(p.tick(475).messages, on(62))
})

test('a note is released only when its off time is strictly past', () => {
  const p = createMusicMidiPlayer(settings, [note(), note({ step: 13 })])
  p.tick(100)
  assert.deepEqual(p.tick(476).messages, [...off(60), ...on(62)])
})

test('a chord plays one note per set bit', () => {
  const p = createMusicMidiPlayer(settings, [note({ mask: 0b10101 })])
  assert.deepEqual(p.tick(100).messages, [...on(60), ...on(62), ...on(64)])
})

test('a rest plays nothing but still waits its length', () => {
  const p = createMusicMidiPlayer(settings, [note({ duration: 11 })])
  const t = p.tick(100)
  assert.deepEqual(t.messages, [])
  assert.equal(t.waitMs, Math.trunc((4 * 80 * 750) / 240))
})

test('after the last note the next tick releases what is left and finishes', () => {
  const p = createMusicMidiPlayer(settings, [note({ duration: 0 })])
  p.tick(100)
  const end = p.tick(200)
  assert.deepEqual(end.messages, off(60))
  assert.equal(end.waitMs, null)
})

test('a repeated pitch gets a second on, and the first off cuts it short', () => {
  const p = createMusicMidiPlayer(settings, [note({ duration: 0 }), note({ duration: 0 }), note({ duration: 0 })])
  p.tick(100)
  assert.deepEqual(p.tick(200).messages, on(60))
  // the first note ends after 100 + 1500
  assert.deepEqual(p.tick(1601).messages, [...off(60), ...on(60)])
})

test('with 16 notes sounding, the next cuts slot 0 first and reuses it with the new off time', () => {
  const wide = Array.from({ length: 18 }, (_, i) => note({ step: i, duration: 0 }))
  const p = createMusicMidiPlayer({ ...settings, tempo: 60 }, wide)
  // hold = 90000 * 4 / 60 = 6000 ms
  for (let i = 0; i < 16; i++) p.tick(100 + i)
  const steal = p.tick(116).messages
  assert.deepEqual(steal.slice(0, 2), off(69 - musicSemitones(5, wide[0], 0)))
  assert.equal(steal.length, 4)
  assert.equal(steal[2][0], 0x9c)
  // slot 0's off time is now 116 + 6000; the other notes end by 6115
  const stolen = steal[2][1]
  const isOff = (m: number[]) => m[0] === 0x8c && m[1] === stolen
  assert.equal(p.tick(6116).messages.some(isOff), false)
  assert.equal(p.tick(6117).messages.some(isOff), true)
})

test('out-of-range notes are skipped', () => {
  const p = createMusicMidiPlayer({ ...settings, octave: -3 }, [note({ step: -40 })])
  assert.deepEqual(p.tick(100).messages, [])
})

test('release sends offs for every sounding note once', () => {
  const p = createMusicMidiPlayer(settings, [note({ mask: 0b11 })])
  p.tick(100)
  assert.deepEqual(p.release(), [...off(60), ...off(61)])
  assert.deepEqual(p.release(), [])
})

test('musicMidiEvents runs the whole song: setup, ticks from 100 ms, and a final release', () => {
  const ev = musicMidiEvents(settings, [note(), note({ step: 13 })], 5)
  assert.deepEqual(
    ev.slice(0, 4).map((e) => e.atMs),
    [0, 0, 0, 0],
  )
  assert.deepEqual(ev[4], { atMs: 100, data: [0x9c, 60, 80] })
  const wait = Math.trunc((1 * 80 * 750) / 240)
  assert.equal(ev.find((e) => e.data[1] === 62)?.atMs, 100 + wait)
  const last = ev[ev.length - 1]
  assert.deepEqual(last.data, [0x80, 62, 0])
  assert.equal(last.atMs, 100 + 2 * wait)
})
