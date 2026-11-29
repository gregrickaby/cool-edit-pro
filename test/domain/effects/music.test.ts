import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resampleTapCode, stretchDefaults } from '../../../src/domain/effects/stretch.ts'
import {
  MUSIC_CHORDS,
  MUSIC_FACTORY_SONGS,
  MUSIC_KEYS,
  MUSIC_OCTAVES,
  MUSIC_MAX_NOTES,
  MUSIC_MAX_SECONDS,
  MUSIC_TOO_LONG,
  clampMusic,
  detectPitch,
  exactTuneBase,
  musicDefaults,
  musicLength,
  musicSemitones,
  semitoneRatio,
  musicSongParams,
  parseSongsIni,
  renderMusic,
  type MusicNote,
  type MusicSettings,
  type Repitch,
} from '../../../src/domain/effects/music.ts'

interface Tone {
  hz: number
  partials: [number, number, number][]
}

interface VoiceSpec {
  name: string
  sampleRate: number
  frames: number
  tones: Tone[]
}

type CaseSettings = Omit<MusicSettings, 'chordVoices'>

interface LengthCase {
  name: string
  settings: CaseSettings
  notes: MusicNote[]
  sampleRate: number
  selectionFrames: number
  frames: number
  ratios: number[]
}

interface DetectorCase extends VoiceSpec {
  detections: [number, number, number][]
  detections1024: [number, number, number][]
  bases: [number, number][]
}

interface SongCase {
  name: string
  taps: number
  settings: CaseSettings
  notes: MusicNote[]
  voice: VoiceSpec
  frames: number
  ratios: number[]
  expectedBase64: string[]
}

// Reference output of Cool Edit: the length and ratio routine, the pitch detector and the Exact Tune base called
// directly, and whole songs built from Stretch's Resample run per voice and added in float32 at each note's start.
const doc: { lengths: LengthCase[]; detector: DetectorCase[]; songs: SongCase[] } = JSON.parse(
  readFileSync(new URL('./music-cases.json', import.meta.url), 'utf8'),
)

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

/** The generator's tones: floor(32767 * sum(a sin(2 pi k f i / rate + p)) + 0.5) / 32768. */
function voice(spec: VoiceSpec): Float32Array[] {
  return spec.tones.map((t) => {
    const out = new Float32Array(spec.frames)
    for (let i = 0; i < spec.frames; i++) {
      let s = 0
      for (const [k, a, p] of t.partials) s += a * Math.sin((2 * Math.PI * k * t.hz * i) / spec.sampleRate + p)
      out[i] = Math.floor(32767 * s + 0.5) / 32768
    }
    return out
  })
}

const settings = (s: CaseSettings): MusicSettings => ({ ...musicDefaults, ...s })

const near = (actual: number, expected: number, rel: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= rel * Math.abs(expected), `${what}: ${actual} vs ${expected}`)

for (const c of doc.lengths) {
  test(`Music length matches Cool Edit: ${c.name}`, () => {
    const r = musicLength(settings(c.settings), c.notes, c.sampleRate, c.selectionFrames)
    assert.equal(r.frames, c.frames)
    // Constant Duration takes another path that the generator's ratio hook doesn't see.
    if (c.settings.constantDuration) return
    assert.equal(r.ratios.length, c.ratios.length)
    // Cool Edit raises 2 to a power in extended precision; 2 ** in V8 lands within a few ulps.
    c.ratios.forEach((x, i) => near(r.ratios[i], x, 2e-15, `ratio ${i}`))
  })
}

for (const c of doc.detector) {
  test(`Music pitch detector matches Cool Edit: ${c.name}`, () => {
    const ch = voice(c)[0]
    // The host FFT runs in float32, and hostFft rounds only its input and output to float32. Each
    // bin's phase is off by about a float32 step, which moves the frequency a few millionths.
    for (const [s, e, hz] of c.detections) near(detectPitch(ch, s, e, c.sampleRate), hz, 5e-6, `${s}..${e}`)
    for (const [s, e, hz] of c.detections1024) near(detectPitch(ch, s, e, c.sampleRate, 1024), hz, 5e-6, 'N 1024')
    // The base averages 4 of those detections, so it lands closer.
    for (const [octave, base] of c.bases) {
      near(exactTuneBase(ch, 0, c.frames - 1, c.sampleRate) * 2 ** octave, base, 1e-6, `octave ${octave}`)
    }
  })
}

for (const c of doc.songs) {
  // Music runs Stretch with tap code 5 (80 taps); the 64-tap cases run it at tap code 4.
  test(`Music song matches Cool Edit: ${c.name}, ${c.taps} taps`, () => {
    const ch = voice(c.voice)
    const repitch: Repitch | undefined =
      c.taps === 80
        ? undefined
        : (v, ratio) =>
            resampleTapCode(
              v,
              { ...stretchDefaults, mode: 'resample', initialRatio: ratio, finalRatio: ratio },
              c.taps / 16,
            )
    const out = renderMusic(ch, c.notes, settings(c.settings), c.voice.sampleRate, repitch)
    // Exact Tune's base carries the detector's error into every ratio, which shifts Resample's read points.
    // Constant Duration's pitch shift matches with no tolerance.
    const tol = c.settings.exactTune ? 1e-5 : 0
    c.expectedBase64.forEach((b64, k) => {
      const exp = floats(b64)
      assert.equal(out[k].length, exp.length)
      let worst = 0
      for (let i = 0; i < exp.length; i++) worst = Math.max(worst, Math.abs(out[k][i] - exp[i]))
      assert.ok(worst <= tol, `channel ${k}: ${worst}`)
    })
  })
}

test('Music forms its ratios as Cool Edit does: two octaves up is just under 4', () => {
  assert.equal(semitoneRatio(12, 2), 3.9999999999999996)
  assert.equal(semitoneRatio(24), 3.9999999999999996)
  assert.equal(semitoneRatio(0), 1)
})

const semi = (key: number, step: number) => musicSemitones(key, { step, duration: 4, accidental: 0, mask: 1 }, 0)

test('Music keys and octaves follow the dialog: Key in fifths from Db, Octave +3 first at field -3', () => {
  assert.deepEqual(MUSIC_KEYS, ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#'])
  assert.deepEqual(MUSIC_OCTAVES, ['+3', '+2', '+1', 'C', '-1', '-2', '-3'])
  // Key 6 (G) sharpens F; key 4 (F) flattens B.
  assert.equal(semi(6, 11) - semi(5, 11), -1)
  assert.equal(semi(4, 8) - semi(5, 8), 1)
})

test('Music key 5 is C: the reference line is A, a sixth above', () => {
  assert.equal(musicSemitones(5, { step: 14, duration: 4, accidental: 0, mask: 1 }, 0), 9)
  assert.equal(musicSemitones(5, { step: 9, duration: 4, accidental: 0, mask: 1 }, 0), 0)
  assert.equal(musicSemitones(5, { step: 9, duration: 4, accidental: 0, mask: 1 }, 4), -4)
})

test('clampMusic holds every field to its range', () => {
  const p = clampMusic({
    key: 40,
    tempo: 0,
    octave: -9,
    exactTune: 1 as unknown as boolean,
    constantDuration: true,
    chordType: Number.NaN,
    chordVoices: 7,
  })
  assert.deepEqual(p, {
    key: 11,
    tempo: 1,
    octave: -3,
    exactTune: false,
    constantDuration: true,
    chordType: musicDefaults.chordType,
    chordVoices: 4,
  })
  assert.deepEqual(clampMusic(musicDefaults), musicDefaults)
})

test('musicLength caps the song at 256 notes and reads voice bits 0..29 only', () => {
  const notes = Array.from({ length: 300 }, () => ({ step: 9, duration: 4, accidental: 0, mask: 0xffffffff }))
  const r = musicLength({ ...musicDefaults, exactTune: false }, notes, 48000, 10)
  assert.equal(r.ratios.length, MUSIC_MAX_NOTES * 30)
  assert.equal(r.frames, MUSIC_MAX_NOTES * 12000)
})

test('renderMusic adds voices without normalizing', () => {
  const one = new Float32Array([0.5, 0.5])
  const note = { step: 9, duration: 4, accidental: 0, mask: 1 }
  const out = renderMusic([one], [note, { ...note, duration: 14 }], { ...musicDefaults, exactTune: false }, 1, (v) =>
    v.map((c) => c.slice()),
  )
  // Cool Edit's estimate for a ratio of 1 is the selection plus one frame, which stays silent.
  assert.deepEqual(Array.from(out[0]), [0.5, 0.5, 0])
  const chord = renderMusic([one], [{ ...note, mask: 0x11 }], { ...musicDefaults, exactTune: false }, 1, (v) =>
    v.map((c) => c.slice()),
  )
  assert.deepEqual(Array.from(chord[0]), [1, 1, 0])
})

test('renderMusic refuses a song over an hour before it repitches anything', () => {
  // At tempo 1 a whole note is 4 minutes, so 16 of them run 64 minutes.
  const notes = Array.from({ length: 16 }, () => ({ step: 9, duration: 0, accidental: 0, mask: 1 }))
  const p = { ...musicDefaults, exactTune: false, tempo: 1 }
  let calls = 0
  const repitch: Repitch = (v) => {
    calls++
    return v.map((c) => c.slice())
  }
  assert.throws(() => renderMusic([new Float32Array(10)], notes, p, 100, repitch), { message: MUSIC_TOO_LONG })
  assert.equal(calls, 0)
  assert.equal(MUSIC_MAX_SECONDS, 3600)
  // 15 whole notes are 60 minutes, which is allowed.
  const out = renderMusic([new Float32Array(10)], notes.slice(0, 15), p, 100, repitch)
  assert.equal(out[0].length, 100 * 3600)
})

test('the chord masks match the chord names', () => {
  for (const { name, mask } of MUSIC_CHORDS) {
    const bits = name.split(' ')[1].split('-').map(Number)
    assert.equal(
      mask,
      bits.reduce((m, b) => m | (1 << b), 0),
      name,
    )
  }
})

test('parseSongsIni reads titles, key, tempo and notes, with bounds', () => {
  const text = [
    '[Titles]',
    'SONG1=Tune',
    'SONG2=Missing',
    'SONG3=Wild',
    '[Tune]',
    'Key=3',
    'Tempo=120',
    'NOTE1=14 4 0 1',
    'NOTE2=12 6 -1 145',
    'NOTE4=9 4 0 1',
    '[Wild]',
    'Key=99',
    'Tempo=-5',
    'NOTE1=99999 40 1 4294967295',
    'NOTE2=x y z w',
  ].join('\r\n')
  assert.deepEqual(parseSongsIni(text), [
    {
      title: 'Tune',
      key: 3,
      tempo: 120,
      notes: [
        { step: 14, duration: 4, accidental: 0, mask: 1 },
        { step: 12, duration: 6, accidental: -1, mask: 145 },
      ],
    },
    {
      title: 'Wild',
      key: 11,
      tempo: 1,
      notes: [
        { step: -31073, duration: 14, accidental: 1, mask: 0x3fffffff },
        { step: 0, duration: 0, accidental: 0, mask: 0 },
      ],
    },
  ])
})

test('parseSongsIni stops at 256 notes and ignores files without titles', () => {
  const lines = ['[Titles]', 'SONG1=Long', '[Long]']
  for (let i = 1; i <= 400; i++) lines.push(`NOTE${i}=14 4 0 1`)
  assert.equal(parseSongsIni(lines.join('\n'))[0].notes.length, MUSIC_MAX_NOTES)
  assert.deepEqual(parseSongsIni('[Long]\nKey=1'), [])
})

test('the factory songs are the three from Cool Edit’s song list', () => {
  const songs = parseSongsIni(MUSIC_FACTORY_SONGS)
  assert.deepEqual(
    songs.map((s) => [s.title, s.key, s.tempo, s.notes.length]),
    [
      ['Twinkle, Twinkle', 5, 90, 14],
      ['BossaNova', 9, 60, 8],
      ['Bach', 5, 60, 16],
    ],
  )
  assert.deepEqual(songs[2].notes[12], { step: 4, duration: 8, accidental: 1, mask: 1 })
})

test('musicSongParams sets the song’s key, tempo and notes over the defaults', () => {
  const [song] = parseSongsIni(MUSIC_FACTORY_SONGS)
  const p = musicSongParams(song)
  assert.deepEqual(p, { ...musicDefaults, key: 5, tempo: 90, notes: song.notes })
  p.notes[0].step = 0
  assert.equal(song.notes[0].step, 14)
})
