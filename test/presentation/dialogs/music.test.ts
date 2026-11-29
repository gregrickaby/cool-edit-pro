import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  TEMPO,
  findSong,
  loadSong,
  musicRunError,
  musicSteps,
  sameSong,
  songTitles,
} from '../../../src/presentation/dialogs/music.ts'
import {
  MUSIC_TEMPO_MAX,
  MUSIC_TEMPO_MIN,
  MUSIC_TOO_LONG,
  musicDefaults,
  type MusicSongSettings,
} from '../../../src/domain/effects/music.ts'
import type { PresetItem } from '../../../src/presentation/dialogs/types.ts'

const note = { step: 9, duration: 4, accidental: 0, mask: 1 }
const song = (patch: Partial<MusicSongSettings> = {}): MusicSongSettings => ({
  ...musicDefaults,
  notes: [note],
  ...patch,
})
const item = (name: string, builtIn: boolean, params = song()): PresetItem<MusicSongSettings> => ({
  id: `${builtIn ? 'b' : 'u'}-${name}`,
  name,
  builtIn,
  params,
})

test('the Tempo box holds whole quarter notes per minute in the effect’s range', () => {
  assert.deepEqual(TEMPO, { min: MUSIC_TEMPO_MIN, max: MUSIC_TEMPO_MAX, decimals: 0 })
})

test('songTitles lists each title once, in library order', () => {
  const items = [item('Bach', true), item('Twinkle', true), item('bach', false), item('Mine', false)]
  assert.deepEqual(songTitles(items), ['Bach', 'Twinkle', 'Mine'])
})

test('findSong matches a title ignoring case, the user’s song over the built-in one', () => {
  const mine = item('bach', false, song({ tempo: 99 }))
  const items = [item('Bach', true), item('Twinkle', true), mine]
  assert.equal(findSong(items, 'BACH'), mine)
  assert.equal(findSong(items, 'twinkle')?.name, 'Twinkle')
  assert.equal(findSong(items, 'Nope'), null)
  assert.equal(findSong(items, ''), null)
})

test('loadSong takes only the key, tempo and notes, as Cool Edit’s saved songs hold', () => {
  const current = song({ octave: -1, exactTune: false, constantDuration: true, chordType: 2, chordVoices: 4 })
  const loaded = loadSong(current, song({ key: 7, tempo: 90, octave: 2, notes: [note, { ...note, step: 10 }] }))
  assert.deepEqual(loaded, { ...current, key: 7, tempo: 90, notes: [note, { ...note, step: 10 }] })
  assert.notEqual(loaded.notes[0], note)
})

test('sameSong compares the key, tempo and notes only', () => {
  assert.equal(sameSong(song(), song({ octave: 2, exactTune: false })), true)
  assert.equal(sameSong(song(), song({ tempo: 100 })), false)
  assert.equal(sameSong(song(), song({ key: 1 })), false)
  assert.equal(sameSong(song(), song({ notes: [{ ...note, mask: 3 }] })), false)
  assert.equal(sameSong(song(), song({ notes: [] })), false)
})

test('musicRunError refuses a song over an hour at the file’s rate, and allows one under', () => {
  const whole = { ...note, duration: 0 }
  const long = song({ tempo: 1, exactTune: false, notes: Array.from({ length: 16 }, () => whole) })
  assert.equal(musicRunError(long, 100, 10, 1), MUSIC_TOO_LONG)
  assert.equal(musicRunError({ ...long, notes: long.notes.slice(0, 15) }, 100, 10, 1), null)
  // A long voice counts too: a one-hour selection an octave down runs two hours.
  assert.equal(musicRunError(song({ exactTune: false }), 100, 100 * 3600, 2), MUSIC_TOO_LONG)
})

test('musicSteps runs one music step with a copy of the song', () => {
  const p = song()
  const [step] = musicSteps(p)
  assert.equal(step.effect, 'music')
  assert.deepEqual(step.params, p)
  assert.notEqual(step.params, p)
})
