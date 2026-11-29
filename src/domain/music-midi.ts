// Music's MIDI Quick Preview (the Listen button), as a schedule: which MIDI messages to send at which tick. Pure, so
// the dialog only has to send the messages and run the timer. Cool Edit plays each note on channels 1 and 13 and
// walks the song from its first note.

import {
  MUSIC_DURATIONS,
  MUSIC_VOICE_MASK,
  musicSemitones,
  type MusicNote,
  type MusicSettings,
} from './effects/music.ts'

export const MUSIC_MIDI_DEFAULT_INSTRUMENT = 5
const LAST_NOTE_DURATION = 10
const SLOTS = 16
const FIRST_TICK_MS = 100
const MIN_WAIT_MS = 10
const VELOCITY = 80

/** The Instrument box's value: an integer read as atoi does (leading digits, else 0), held to 0..127. */
export function parseInstrument(text: string): number {
  const m = /^\s*([+-]?\d+)/.exec(text)
  const n = m ? Number(m[1]) : 0
  return Math.min(127, Math.max(0, n))
}

/** The messages that open playback: program and volume 100 on channels 13 and 1. A program change is 2 bytes. */
export function musicMidiSetup(instrument: number): number[][] {
  return [
    [0xcc, instrument],
    [0xbc, 7, 100],
    [0xc0, instrument],
    [0xb0, 7, 100],
  ]
}

/** The MIDI note of voice `bit` of a note, or null when it falls outside 0..127. */
export function musicMidiNote(key: number, note: MusicNote, bit: number, octave: number): number | null {
  const n = 69 - musicSemitones(key, note, bit) - 12 * octave
  return n >= 0 && n <= 127 ? n : null
}

export interface MusicMidiTick {
  messages: number[][]
  /** Milliseconds to wait for the next tick, or null when playback is finished and every note is released. */
  waitMs: number | null
}

export interface MusicMidiPlayer {
  /** Runs one tick at `nowMs` since playback started. */
  tick(nowMs: number): MusicMidiTick
  /** Note-offs for every note still sounding, which are then forgotten. */
  release(): number[][]
}

const off = (n: number): number[][] => [
  [0x8c, n, 0],
  [0x80, n, 0],
]

/**
 * Cool Edit's tick loop. Each tick releases the notes whose time has passed, then plays the next note of the song
 * (a rest plays nothing) and says how long to wait. There are 16 slots for sounding notes; when all are in use, the
 * first slot's note is cut and its slot reused.
 */
export function createMusicMidiPlayer(
  settings: Pick<MusicSettings, 'key' | 'tempo' | 'octave'>,
  notes: readonly MusicNote[],
): MusicMidiPlayer {
  const slots: ({ note: number; off: number } | null)[] = Array.from({ length: SLOTS }, () => null)
  let index = 0

  const release = (): number[][] => {
    const out: number[][] = []
    for (let i = 0; i < SLOTS; i++) {
      const s = slots[i]
      if (!s) continue
      out.push(...off(s.note))
      slots[i] = null
    }
    return out
  }

  return {
    release,
    tick(nowMs) {
      const messages: number[][] = []
      for (let i = 0; i < SLOTS; i++) {
        const s = slots[i]
        if (s && s.off < nowMs) {
          messages.push(...off(s.note))
          slots[i] = null
        }
      }
      if (index >= notes.length) {
        messages.push(...release())
        return { messages, waitMs: null }
      }
      const note = notes[index]
      const beats = MUSIC_DURATIONS[note.duration] ?? 0
      const tempo = Math.max(1, settings.tempo)
      if (note.duration <= LAST_NOTE_DURATION) {
        const hold = Math.trunc((90000 * beats) / tempo)
        for (let bit = 0; bit < 30; bit++) {
          if (!(note.mask & MUSIC_VOICE_MASK & (1 << bit))) continue
          const n = musicMidiNote(settings.key, note, bit, settings.octave)
          if (n === null) continue
          let slot = slots.indexOf(null)
          if (slot < 0) {
            slot = 0
            messages.push(...off(slots[0]!.note))
          }
          slots[slot] = { note: n, off: nowMs + hold }
          messages.push([0x9c, n, VELOCITY], [0x90, n, VELOCITY])
        }
      }
      index++
      const wait = Math.trunc((beats * 80 * 750) / tempo) & 0xffff
      return { messages, waitMs: Math.max(MIN_WAIT_MS, wait) }
    },
  }
}

/** The whole performance with each message's time in ms: the setup at 0, the first tick at 100 ms. */
export function musicMidiEvents(
  settings: Pick<MusicSettings, 'key' | 'tempo' | 'octave'>,
  notes: readonly MusicNote[],
  instrument: number,
): { atMs: number; data: number[] }[] {
  const out = musicMidiSetup(instrument).map((data) => ({ atMs: 0, data }))
  const player = createMusicMidiPlayer(settings, notes)
  let at = FIRST_TICK_MS
  for (;;) {
    const { messages, waitMs } = player.tick(at)
    for (const data of messages) out.push({ atMs: at, data })
    if (waitMs === null) return out
    at += waitMs
  }
}
