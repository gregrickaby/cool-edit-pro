// The view logic of Edit Tempo (Cool Edit's dialog 206): the text of each field and how Extract, the unit list,
// Reset 1:1 to Cursor and the edited fields change the others.

import {
  clampTempo,
  extractBpm,
  extractedStartMs,
  formatBars,
  highlightedCount,
  startMsForBeatAt,
  type Tempo,
} from '../../domain/tempo.ts'

export const EDIT_TEMPO_ID = {
  ok: 1,
  cancel: 2,
  help: 222,
  highlighted: 3524,
  extract: 3088,
  beatAt: 3528,
  reset: 3091,
  startMs: 3529,
  bpm: 3525,
  beatsPerBar: 3526,
  beatLength: 3530,
  ticks: 3527,
  tap: 2040,
  unit: 3089,
} as const

export type TempoUnit = 'beats' | 'bars'

/** The unit list, in Cool Edit's order. */
export const TEMPO_UNITS: readonly { id: TempoUnit; label: string }[] = [
  { id: 'beats', label: 'Beats Highlighted' },
  { id: 'bars', label: 'Bars Highlighted' },
]

/** Where the dialog finds the file or session: its rate, the selection and the cursor, in frames. */
export interface TempoContext {
  sampleRate: number
  selection: { start: number; end: number } | null
  cursor: number
}

/** The text in each field. */
export interface TempoFields {
  highlighted: string
  unit: TempoUnit
  beatAt: string
  startMs: string
  bpm: string
  beatsPerBar: string
  beatLength: string
  ticks: string
}

/** C's `%g`: six significant digits, no trailing zeros, an exponent only for very large or small numbers. */
export function formatG(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  if (n === 0) return '0'
  const exp = Math.floor(Math.log10(Math.abs(Number(n.toPrecision(6)))))
  if (exp < -4 || exp >= 6) {
    const [m, e] = n.toExponential(5).split('e')
    const digits = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m
    const sign = e.startsWith('-') ? '-' : '+'
    return `${digits}e${sign}${e.replace(/^[-+]/, '').padStart(2, '0')}`
  }
  return String(Number(n.toPrecision(6)))
}

/** C's `atof`: the number at the start of the text, or 0. */
export function atof(text: string): number {
  const m = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(text)
  return m ? Number(m[0]) : 0
}

/** C's `atoi`: the whole number at the start of the text, or 0. */
export function atoi(text: string): number {
  const m = /^\s*[-+]?\d+/.exec(text)
  return m ? Number(m[0]) : 0
}

/** Frames in the selection, never below 1. */
const selectedFrames = (ctx: TempoContext) => (ctx.selection ? Math.max(1, ctx.selection.end - ctx.selection.start) : 1)

/** Whether there is a selection to extract from. */
export const hasSelection = (ctx: TempoContext): boolean =>
  ctx.selection !== null && ctx.selection.end > ctx.selection.start

/** Beats per bar as the fields have it: at least 1. */
const barBeats = (f: TempoFields) => Math.max(1, atoi(f.beatsPerBar))

/** The frame Current Beat At reads: the start of the selection, else the cursor. */
const beatAtFrame = (ctx: TempoContext) => ctx.selection?.start ?? ctx.cursor

/** The tempo the fields hold now, before the dialog's limits. */
function fieldTempo(f: TempoFields): Tempo {
  return {
    bpm: atof(f.bpm),
    beatsPerBar: atoi(f.beatsPerBar),
    beatLength: atoi(f.beatLength),
    ticksPerBeat: atoi(f.ticks),
    startMs: atof(f.startMs),
  }
}

/** The tempo OK keeps: each field held to its limits. */
export const readTempo = (f: TempoFields): Tempo => clampTempo(fieldTempo(f))

/** The fields the dialog opens with. */
export function openingFields(tempo: Tempo, ctx: TempoContext, unit: TempoUnit): TempoFields {
  const frames = ctx.selection && hasSelection(ctx) ? ctx.selection.end - ctx.selection.start : 0
  return {
    highlighted: formatG(highlightedCount(frames, ctx.sampleRate, tempo, unit)),
    unit,
    beatAt: formatBars(beatAtFrame(ctx), ctx.sampleRate, tempo),
    startMs: formatG(tempo.startMs),
    bpm: formatG(tempo.bpm),
    beatsPerBar: formatG(tempo.beatsPerBar),
    beatLength: formatG(tempo.beatLength),
    ticks: formatG(tempo.ticksPerBeat),
  }
}

/** Extract: the tempo that fits the highlighted beats or bars to the selection, and the song start that lines a bar up with it. */
export function extractFields(f: TempoFields, ctx: TempoContext): TempoFields {
  const perBar = barBeats(f)
  const bpm = extractBpm(selectedFrames(ctx), ctx.sampleRate, atof(f.highlighted), f.unit, perBar)
  const start = ctx.selection?.start ?? ctx.cursor
  const startMs = extractedStartMs(start, ctx.sampleRate, bpm, perBar)
  const next = { ...f, bpm: formatG(bpm), startMs: formatG(startMs) }
  return { ...next, beatAt: formatBars(beatAtFrame(ctx), ctx.sampleRate, { ...fieldTempo(next), startMs }) }
}

/** The unit list changed: the count becomes the same span in the other unit. */
export function changeUnit(f: TempoFields, unit: TempoUnit): TempoFields {
  if (unit === f.unit) return f
  const perBar = barBeats(f)
  const n = atof(f.highlighted)
  return { ...f, unit, highlighted: formatG(unit === 'beats' ? perBar * n : n / perBar) }
}

/** The tempo fields were edited: Current Beat At shows its frame at the new tempo and the same song start. */
export function reformatBeatAt(f: TempoFields, ctx: TempoContext): TempoFields {
  return { ...f, beatAt: formatBars(beatAtFrame(ctx), ctx.sampleRate, fieldTempo(f)) }
}

/**
 * Current Beat At was edited: the song start moves so the cursor (or the selection start) reads that position.
 * Text that isn't a position leaves the song start alone.
 */
export function beatAtEdited(f: TempoFields, ctx: TempoContext): TempoFields {
  const ms = startMsForBeatAt(f.beatAt, beatAtFrame(ctx), ctx.sampleRate, fieldTempo(f))
  return ms === null ? f : { ...f, startMs: formatG(ms) }
}

/** Reset 1:1 to Cursor: bar 1 beat 1 lands on the cursor. Current Beat At keeps the text "1:1". */
export function resetToCursor(f: TempoFields, ctx: TempoContext): TempoFields {
  return beatAtEdited({ ...f, beatAt: '1:1' }, ctx)
}
