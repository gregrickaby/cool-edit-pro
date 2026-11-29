// The metronome (click track) of the Multitrack View, after Cool Edit Pro 2.1's metronome engine. The settings are the
// ones the session's `mtro` chunk holds. The click sounds are the app's own: short generated ticks, not Cool Edit's
// wave data.

import type { Tempo } from './tempo.ts'

/** What the Metronome tab sets, and what a session keeps. The tempo is the session's, not a field here. */
export interface Metronome {
  enabled: boolean
  /** Index into `SOUND_SETS`. */
  soundSet: number
  /** The click volume in dB. */
  volumeDb: number
  /** The Output To list's choice, 1-based. The browser has one output, so it only round-trips. */
  outDev: number
  /** The signature's name, as the Signature list shows it. */
  signature: string
  /** The beat pattern: 1 down beat, 2 secondary, 3 regular, 0 none. Other characters are ignored. */
  pattern: string
  /** The note that gets the beat: 4 quarter, 8 eighth. */
  noteLen: number
}

/** A signature in the Signature list: a name, its pattern, and the time signature it implies. */
export interface Signature {
  name: string
  pattern: string
  beatsPerBar: number
  noteLen: number
}

/** The sound sets in Cool Edit's order. */
export const SOUND_SETS: readonly string[] = [
  'African 1',
  'African 2',
  'Beeps',
  'Cymbals',
  'Kit',
  'Latin 1',
  'Latin 2',
  'Latin 3',
  'Sticks',
  'Tabla',
]

/** The nine signatures Cool Edit creates the first time it runs. */
export const BUILT_IN_SIGNATURES: readonly Signature[] = [
  { name: 'Constant', pattern: '3', beatsPerBar: 1, noteLen: 4 },
  { name: '2/4 time', pattern: '1 2', beatsPerBar: 2, noteLen: 4 },
  { name: '3/4 time', pattern: '1 3 3', beatsPerBar: 3, noteLen: 4 },
  { name: '4/4 time', pattern: '1 3 3 3', beatsPerBar: 4, noteLen: 4 },
  { name: '5/4 time', pattern: '1 2 2 3 3 ', beatsPerBar: 5, noteLen: 4 },
  { name: '6/8 time', pattern: '1 3 3 2 3 3', beatsPerBar: 6, noteLen: 8 },
  { name: '7/4 time', pattern: '1 2 2 2 1 3 3', beatsPerBar: 7, noteLen: 4 },
  { name: '9/8 time', pattern: '1 2 2 1 3 3 1 2 3', beatsPerBar: 9, noteLen: 8 },
  { name: '12/8 time', pattern: '1 3 3 2 3 3 1 2 3 1 2 3', beatsPerBar: 12, noteLen: 8 },
]

/** The signature Delete refuses to remove. */
export const SYSTEM_SIGNATURE = '4/4 time'

/** The steps a pattern with no beats in it plays. */
const FALLBACK_STEPS = [1, 3, 3, 3]

export const MAX_SIGNATURE_NAME = 64
export const MAX_PATTERN = 255
export const MAX_STEPS = 64
export const NOTE_LEN_RANGE = { min: 1, max: 64 }
export const VOLUME_RANGE = { min: -100, max: 20 }

/** What a new session holds: the values Cool Edit writes into a new `.ses`. */
export const DEFAULT_METRONOME: Metronome = {
  enabled: false,
  soundSet: 4,
  volumeDb: -6,
  outDev: 1,
  signature: SYSTEM_SIGNATURE,
  pattern: '1 3 3 3',
  noteLen: 4,
}

/** The patterns' steps: each character from '0' up is one beat, valued 0 to 3 (larger digits count as 3). */
export function parsePattern(pattern: string): number[] {
  const steps: number[] = []
  for (const ch of pattern) {
    if (ch < '0' || ch > '9') continue
    steps.push(Math.min(3, ch.charCodeAt(0) - 48))
    if (steps.length >= MAX_STEPS) break
  }
  return steps.length > 0 ? steps : [...FALLBACK_STEPS]
}

const int = (n: number, fallback: number) => (Number.isFinite(n) ? Math.trunc(n) : fallback)

const holdTo = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v))

/** A metronome with every field held to what the dialog and the `.ses` chunk allow. */
export function clampMetronome(m: Metronome): Metronome {
  return {
    enabled: m.enabled === true,
    soundSet: holdTo(int(m.soundSet, DEFAULT_METRONOME.soundSet), { min: 0, max: SOUND_SETS.length - 1 }),
    volumeDb: Number.isFinite(m.volumeDb) ? holdTo(m.volumeDb, VOLUME_RANGE) : DEFAULT_METRONOME.volumeDb,
    outDev: Math.max(1, int(m.outDev, 1)),
    signature: String(m.signature).slice(0, MAX_SIGNATURE_NAME),
    pattern: String(m.pattern).slice(0, MAX_PATTERN),
    noteLen: holdTo(int(m.noteLen, DEFAULT_METRONOME.noteLen), NOTE_LEN_RANGE),
  }
}

/** A stored metronome if every field has the right type and range, else null. */
export function parseMetronome(v: unknown): Metronome | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (typeof o.enabled !== 'boolean') return null
  if (typeof o.soundSet !== 'number' || !Number.isInteger(o.soundSet)) return null
  if (o.soundSet < 0 || o.soundSet >= SOUND_SETS.length) return null
  if (typeof o.volumeDb !== 'number' || !Number.isFinite(o.volumeDb)) return null
  if (typeof o.outDev !== 'number' || !Number.isInteger(o.outDev) || o.outDev < 1) return null
  if (typeof o.signature !== 'string' || o.signature.length > MAX_SIGNATURE_NAME) return null
  if (typeof o.pattern !== 'string' || o.pattern.length > MAX_PATTERN) return null
  if (typeof o.noteLen !== 'number' || !Number.isInteger(o.noteLen)) return null
  if (o.noteLen < NOTE_LEN_RANGE.min || o.noteLen > NOTE_LEN_RANGE.max) return null
  return clampMetronome(o as unknown as Metronome)
}

export const sameMetronome = (a: Metronome, b: Metronome): boolean =>
  a.enabled === b.enabled &&
  a.soundSet === b.soundSet &&
  a.volumeDb === b.volumeDb &&
  a.outDev === b.outDev &&
  a.signature === b.signature &&
  a.pattern === b.pattern &&
  a.noteLen === b.noteLen

/** Frames between two beats: a quarter-note tempo of `bpm`, with `noteLen` 8 putting two beats in each. */
export function beatFrames(sampleRate: number, bpm: number, noteLen: number): number {
  return (sampleRate * 60) / (bpm * noteLen * 0.25)
}

/** One kind of click: a tone and a noise burst under a decaying envelope. */
interface ClickVoice {
  hz: number
  decayMs: number
  noise: number
  gain: number
}

/** The three sounds of each sound set: down beat, secondary beat, regular beat. */
const VOICES: readonly (readonly [ClickVoice, ClickVoice, ClickVoice])[] = [
  [voice(180, 90, 0.2), voice(260, 70, 0.2), voice(420, 50, 0.2)],
  [voice(150, 110, 0.3), voice(230, 80, 0.3), voice(380, 55, 0.3)],
  [voice(1500, 60, 0), voice(1200, 45, 0), voice(900, 35, 0)],
  [voice(5200, 90, 0.8), voice(6200, 60, 0.8), voice(7400, 40, 0.8)],
  [voice(110, 80, 0.15), voice(190, 40, 0.7), voice(7000, 25, 0.9)],
  [voice(800, 60, 0.4), voice(1100, 45, 0.4), voice(1500, 30, 0.4)],
  [voice(600, 70, 0.35), voice(950, 50, 0.35), voice(1300, 35, 0.35)],
  [voice(480, 80, 0.25), voice(760, 55, 0.25), voice(1050, 40, 0.25)],
  [voice(1900, 30, 0.6), voice(2400, 24, 0.6), voice(3000, 18, 0.6)],
  [voice(340, 100, 0.1), voice(520, 75, 0.1), voice(760, 50, 0.1)],
]

function voice(hz: number, decayMs: number, noise: number): ClickVoice {
  return { hz, decayMs, noise, gain: 0.8 }
}

/** A click is this long, in ms. */
const CLICK_MS = 120

const clickCache = new Map<string, Float32Array>()

/** The click of `kind` (1 down, 2 secondary, 3 regular) from a sound set, at full level. */
export function clickSound(soundSet: number, kind: number, sampleRate: number): Float32Array {
  const key = `${soundSet}/${kind}/${sampleRate}`
  const cached = clickCache.get(key)
  if (cached) return cached
  const sound = VOICES[holdTo(soundSet, { min: 0, max: VOICES.length - 1 })][holdTo(kind, { min: 1, max: 3 }) - 1]
  const n = Math.max(1, Math.round((sampleRate * CLICK_MS) / 1000))
  const tau = (sound.decayMs / 1000) * sampleRate
  const attack = Math.max(1, Math.round(sampleRate * 0.0005))
  const out = new Float32Array(n)
  let seed = 12345 + soundSet * 977 + kind * 131
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const white = seed / 2147483648 - 1
    const tone = Math.sin((2 * Math.PI * sound.hz * i) / sampleRate)
    const env = Math.exp(-i / tau) * Math.min(1, (i + 1) / attack)
    out[i] = sound.gain * env * ((1 - sound.noise) * tone + sound.noise * white)
  }
  clickCache.set(key, out)
  return out
}

/** The frame beat `k` falls on: the song start plus `k` beats, rounded to a whole frame. */
export function beatFrame(k: number, sampleRate: number, bpm: number, noteLen: number, startMs: number): number {
  return Math.round((sampleRate * startMs) / 1000 + k * beatFrames(sampleRate, bpm, noteLen))
}

/**
 * The click track over `frames` frames from `start`, the same on both channels. Beats count from the song start, so
 * nothing plays before it; the pattern repeats. Each click is a function of its beat's frame, so a click that
 * straddles two calls comes out the same as in one call.
 */
export function renderMetronome(
  m: Metronome,
  tempo: Tempo,
  sampleRate: number,
  start: number,
  frames: number,
): Float32Array {
  const out = new Float32Array(Math.max(0, frames))
  if (!m.enabled || frames <= 0) return out
  const steps = parsePattern(m.pattern)
  const period = beatFrames(sampleRate, tempo.bpm, m.noteLen)
  const first = (sampleRate * tempo.startMs) / 1000
  const length = Math.max(1, Math.round((sampleRate * CLICK_MS) / 1000))
  const gain = 10 ** (m.volumeDb / 20)
  const kFrom = Math.max(0, Math.floor((start - length - first) / period) - 1)
  const kTo = Math.floor((start + frames - first) / period) + 1
  for (let k = kFrom; k <= kTo; k++) {
    const kind = steps[k % steps.length]
    if (kind === 0) continue
    const at = beatFrame(k, sampleRate, tempo.bpm, m.noteLen, tempo.startMs)
    const from = Math.max(at, start)
    const to = Math.min(at + length, start + frames)
    if (to <= from) continue
    const click = clickSound(m.soundSet, kind, sampleRate)
    for (let f = from; f < to; f++) out[f - start] += click[f - at] * gain
  }
  return out
}
