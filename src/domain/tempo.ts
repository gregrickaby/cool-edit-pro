// Tempo and the Bars and Beats time format, as Cool Edit Pro 2.1 does them.

/** A file's or session's tempo: where the beats fall and how a position reads in Bars and Beats. */
export interface Tempo {
  /** Beats per minute, in quarter notes: a `beatLength` of 8 puts two beats in each. */
  bpm: number
  beatsPerBar: number
  /** The note that gets the beat: 2 half, 4 quarter, 8 eighth. */
  beatLength: number
  ticksPerBeat: number
  /** Where bar 1 beat 1 falls, in ms from the start of the file. */
  startMs: number
}

export const BPM_RANGE = { min: 2, max: 1280 }
export const BEATS_PER_BAR_RANGE = { min: 1, max: 64 }
export const BEAT_LENGTH_RANGE = { min: 1, max: 64 }
export const TICKS_PER_BEAT_RANGE = { min: 2, max: 3600 }

/** What a new file has: Cool Edit's `Prefs\Tempo` defaults. */
export const DEFAULT_TEMPO: Tempo = { bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 }

/** What a new session has: the tempo Cool Edit writes into a new `.ses`. */
export const NEW_SESSION_TEMPO: Tempo = { bpm: 145, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 }

const hold = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v))
const holdInt = (v: number, r: { min: number; max: number }) => Math.trunc(hold(v, r))

/** `t` held to the Edit Tempo dialog's limits: the whole-number fields cut to whole numbers, as Cool Edit stores them. */
export function clampTempo(t: Tempo): Tempo {
  return {
    bpm: hold(Number.isFinite(t.bpm) ? t.bpm : DEFAULT_TEMPO.bpm, BPM_RANGE),
    beatsPerBar: holdInt(
      Number.isFinite(t.beatsPerBar) ? t.beatsPerBar : DEFAULT_TEMPO.beatsPerBar,
      BEATS_PER_BAR_RANGE,
    ),
    beatLength: holdInt(Number.isFinite(t.beatLength) ? t.beatLength : DEFAULT_TEMPO.beatLength, BEAT_LENGTH_RANGE),
    ticksPerBeat: holdInt(
      Number.isFinite(t.ticksPerBeat) ? t.ticksPerBeat : DEFAULT_TEMPO.ticksPerBeat,
      TICKS_PER_BEAT_RANGE,
    ),
    startMs: Number.isFinite(t.startMs) ? t.startMs : 0,
  }
}

const isIntIn = (v: unknown, r: { min: number; max: number }) =>
  typeof v === 'number' && Number.isInteger(v) && v >= r.min && v <= r.max

/** A stored tempo if every field is in range, else null. */
export function parseTempo(v: unknown): Tempo | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  if (typeof o.bpm !== 'number' || !(o.bpm >= BPM_RANGE.min && o.bpm <= BPM_RANGE.max)) return null
  if (!isIntIn(o.beatsPerBar, BEATS_PER_BAR_RANGE) || !isIntIn(o.beatLength, BEAT_LENGTH_RANGE)) return null
  if (!isIntIn(o.ticksPerBeat, TICKS_PER_BEAT_RANGE)) return null
  if (typeof o.startMs !== 'number' || !Number.isFinite(o.startMs)) return null
  return {
    bpm: o.bpm,
    beatsPerBar: o.beatsPerBar as number,
    beatLength: o.beatLength as number,
    ticksPerBeat: o.ticksPerBeat as number,
    startMs: o.startMs,
  }
}

export const sameTempo = (a: Tempo, b: Tempo): boolean =>
  a.bpm === b.bpm &&
  a.beatsPerBar === b.beatsPerBar &&
  a.beatLength === b.beatLength &&
  a.ticksPerBeat === b.ticksPerBeat &&
  a.startMs === b.startMs

/** The frame where bar 1 beat 1 falls: the song start rounded to a whole frame. */
export function startFrames(sampleRate: number, tempo: Tempo): number {
  return Math.trunc(sampleRate * tempo.startMs * 0.001 + 0.5)
}

/** Beats in `frames` frames: Cool Edit's order of operations, with the beat counted in notes of `beatLength`. */
function beatsIn(frames: number, sampleRate: number, t: Tempo): number {
  return (t.beatLength * t.bpm * 0.25 * frames * (1 / 60)) / sampleRate
}

/** Digits the tick takes, from the ticks per beat. */
const tickDigits = (ticks: number) => (ticks <= 10 ? 1 : ticks <= 100 ? 2 : ticks <= 1000 ? 3 : 4)

/**
 * A position as `bar:beat.tick`. A position is counted from bar 1 beat 1 at the song start, all from 1 except the
 * tick; a length (`relative`) counts from 0 with no offset. Before the start, bars count down from 0.
 */
export function formatBars(frames: number, sampleRate: number, tempo: Tempo, relative = false): string {
  const t = clampTempo(tempo)
  const at = relative ? frames : frames - startFrames(sampleRate, t)
  let beats = beatsIn(at, sampleRate, t)
  let shift = 0
  if (beats < 0) {
    shift = 1 - Math.trunc(beats / t.beatsPerBar)
    beats += shift * t.beatsPerBar
  }
  let tick = Math.trunc((beats % 1) * t.ticksPerBeat + 0.5)
  if (tick === t.ticksPerBeat) {
    beats += 1 / t.ticksPerBeat
    tick = 0
  }
  const whole = Math.trunc(beats + 1e-8)
  let bar = Math.trunc(whole / t.beatsPerBar)
  let beat = whole - bar * t.beatsPerBar
  if (!relative) {
    bar += 1
    beat += 1
  }
  bar -= shift
  return `${bar}:${beat}.${String(tick).padStart(tickDigits(t.ticksPerBeat), '0')}`
}

/** A length as `bar:beat.tick` counted from 0. */
export const formatBarsLength = (frames: number, sampleRate: number, tempo: Tempo): string =>
  formatBars(frames, sampleRate, tempo, true)

/** `bar:beat` for a ruler label at a step of a beat or more, else the full `bar:beat.tick`. */
export function barsRulerLabel(frames: number, sampleRate: number, tempo: Tempo, stepFrames: number): string {
  const full = formatBars(frames, sampleRate, tempo)
  return stepFrames >= beatFrames(sampleRate, tempo) - 1e-9 ? full.slice(0, full.indexOf('.')) : full
}

/** Frames in one beat. */
export function beatFrames(sampleRate: number, tempo: Tempo): number {
  return (sampleRate * 60) / (tempo.bpm * tempo.beatLength * 0.25)
}

const BARS_PATTERN = /^(?:(\d+):(\d+)|(\d+))(?:\.(\d+))?$/

/**
 * Reads typed `bar`, `bar:beat`, `bar:beat.tick` or `bar.tick` text as a frame. A position (`absolute`) counts bars
 * and beats from 1 and adds the song start; a length counts from 0. Returns null for text that isn't one of these
 * or lands before frame 0.
 */
export function parseBars(text: string, sampleRate: number, tempo: Tempo, absolute = true): number | null {
  const m = BARS_PATTERN.exec(text.trim())
  if (!m) return null
  const t = clampTempo(tempo)
  const down = absolute ? 1 : 0
  const bar = Number(m[1] ?? m[3]) - down
  const beat = m[2] === undefined ? 0 : Number(m[2]) - down
  const tick = m[4] === undefined ? 0 : Number(m[4])
  const beats = bar * t.beatsPerBar + beat + tick / t.ticksPerBeat
  const frames = Math.trunc((beats / (t.beatLength * t.bpm * 0.25)) * sampleRate * 60 + 0.5)
  const total = frames + (absolute ? startFrames(sampleRate, t) : 0)
  return Number.isFinite(total) && total >= 0 ? total : null
}

/**
 * Edit Tempo's Extract: the tempo that makes `count` beats (or bars) fit a selection of `selectionFrames`, to 0.01.
 * Cool Edit counts beats in quarter notes here, whatever the beat length.
 */
export function extractBpm(
  selectionFrames: number,
  sampleRate: number,
  count: number,
  unit: 'beats' | 'bars',
  beatsPerBar: number,
): number {
  const perBar = Math.max(1, Math.trunc(beatsPerBar))
  const n = unit === 'beats' ? count / perBar : count
  const len = Math.max(1, selectionFrames)
  const raw = ((sampleRate * 60) / len) * perBar * n
  return Math.trunc(raw * 100 + 0.5) * 0.01
}

/** Beats (or bars) in a selection, for Edit Tempo's Highlighted box: quarter-note beats, rounded. */
export function highlightedCount(
  selectionFrames: number,
  sampleRate: number,
  tempo: Tempo,
  unit: 'beats' | 'bars',
): number {
  const beats = Math.trunc((selectionFrames * tempo.bpm) / 60 / sampleRate + 0.5)
  return unit === 'bars' ? beats / tempo.beatsPerBar : beats
}

/**
 * Where the song starts, in ms, after Extract: the selection start's distance past the last bar line the new tempo
 * puts at or before it, to 0.01 ms.
 */
export function extractedStartMs(selectionStart: number, sampleRate: number, bpm: number, beatsPerBar: number): number {
  const bars = (selectionStart * bpm * (1 / 60)) / sampleRate / beatsPerBar
  const frames = Math.trunc(((bars % 1) * beatsPerBar * sampleRate * 60) / bpm)
  return Math.trunc(((frames * 1000) / sampleRate) * 100) * 0.01
}

/**
 * The song start, in ms, that makes the frame `at` read `beatAt` (Current Beat At), or null when the text isn't a
 * position. Typing `1:1.00` is Reset 1:1 to Cursor.
 */
export function startMsForBeatAt(beatAt: string, at: number, sampleRate: number, tempo: Tempo): number | null {
  const frames = parseBars(beatAt, sampleRate, { ...tempo, startMs: 0 }, true)
  if (frames === null) return null
  return ((at - frames) * 1000) / sampleRate
}

/** A tap more than this long after the last starts a new count. */
export const TAP_RESET_MS = 2000
/** Intervals the tapped tempo averages over. */
export const TAP_INTERVALS = 8

/** The tap times after a tap at `now` (ms): the last `TAP_INTERVALS` + 1 taps, or just this one after a pause. */
export function addTap(taps: readonly number[], now: number): number[] {
  const last = taps[taps.length - 1]
  if (last !== undefined && (now - last > TAP_RESET_MS || now < last)) return [now]
  return [...taps, now].slice(-(TAP_INTERVALS + 1))
}

/** The tempo the taps keep, to 0.01 and held to the BPM limits, or null before the second tap. */
export function bpmFromTaps(taps: readonly number[]): number | null {
  if (taps.length < 2) return null
  const mean = (taps[taps.length - 1] - taps[0]) / (taps.length - 1)
  if (!(mean > 0)) return null
  return hold(Math.round((60000 / mean) * 100) / 100, BPM_RANGE)
}
