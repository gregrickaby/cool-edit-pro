import { MUSIC_CHORDS, MUSIC_MAX_NOTES, type MusicNote } from '../../domain/effects/music.ts'

/**
 * The geometry of Cool Edit's Music staff, in staff pixels. Steps are 5 px apart, so all 29 steps fit the
 * 91-unit high staff box (148 px at 8 pt) with no scrolling; the five lines sit on steps 4..12 of a treble staff,
 * so step 9 is A4 and step 14 middle C. Each note takes a fixed 15 px slot from x = 37, whatever its duration.
 */
export const STAFF_TOP_PX = 4
export const STEP_PX = 5
export const SLOT_PX = 15
export const FIRST_SLOT_X = 37
export const MAX_STEP = 28
export const STAFF_LINE_STEPS: readonly number[] = [4, 6, 8, 10, 12]
export const STAFF_HEIGHT_PX = STAFF_TOP_PX * 2 + STEP_PX * MAX_STEP

export const stepY = (step: number): number => STAFF_TOP_PX + step * STEP_PX

/** The left edge of a note's slot. */
export const noteX = (index: number, scroll: number): number => FIRST_SLOT_X + (index - scroll) * SLOT_PX

/** The ledger lines a note on `step` needs, outward from the staff. */
export function ledgerSteps(step: number): number[] {
  const out: number[] = []
  for (let s = 2; s >= step; s -= 2) out.push(s)
  for (let s = 14; s <= step; s += 2) out.push(s)
  return out
}

const SHARP_STEPS = [4, 7, 3, 6, 2, 5, 8]
const FLAT_STEPS = [8, 5, 9, 6, 10, 7, 11]

/** The key signature of a `MUSIC_KEYS` index: 5 (C) has none, above it sharps, below it flats, 5 px apart from x 8. */
export function keySignature(key: number): { step: number; sharp: boolean; x: number }[] {
  const sharp = key > 5
  const steps = sharp ? SHARP_STEPS : FLAT_STEPS
  return steps.slice(0, Math.abs(key - 5)).map((step, i) => ({ step, sharp, x: 8 + i * 5 }))
}

const clampStep = (step: number) => Math.min(MAX_STEP, Math.max(0, step))

/** The staff step and the insert index under a point, as the dialog's hit test reads the slot from x. */
export function hitStaff(x: number, y: number, scroll: number, count: number): { step: number; index: number } {
  const slot = Math.max(0, Math.floor((x - (FIRST_SLOT_X - 9)) / SLOT_PX))
  return {
    step: clampStep(Math.round((y - STAFF_TOP_PX) / STEP_PX)),
    index: Math.min(count, slot + scroll),
  }
}

/** The index of the note whose slot holds x, or -1. */
export function hitNote(x: number, scroll: number, notes: readonly MusicNote[]): number {
  if (x < FIRST_SLOT_X) return -1
  const index = Math.floor((x - FIRST_SLOT_X) / SLOT_PX) + scroll
  return index < notes.length ? index : -1
}

export const visibleSlots = (widthPx: number): number => Math.max(0, Math.floor((widthPx - FIRST_SLOT_X) / SLOT_PX))

/** The largest scroll offset, leaving one empty slot after the last note to drop onto. */
export const scrollMax = (count: number, visible: number): number => Math.max(0, count + 1 - visible)

export type PaletteKind = 'note' | 'rest' | 'chord' | 'sharp' | 'flat'

export interface PaletteItem {
  kind: PaletteKind
  /** The `MUSIC_DURATIONS` index it drops; 4 (a quarter) for the chord. Unused for accidentals. */
  duration: number
  x: number
  y: number
}

export const PALETTE_ITEM_PX = 20

const paletteKinds: { kind: PaletteKind; duration: number }[] = [
  ...Array.from({ length: 11 }, (_, i) => ({ kind: 'note' as const, duration: i })),
  ...[11, 12, 13, 14].map((duration) => ({ kind: 'rest' as const, duration })),
  { kind: 'chord', duration: 4 },
  { kind: 'sharp', duration: 0 },
  { kind: 'flat', duration: 0 },
]

/** The palette: one row of 20 px items, notes from the whole note down, then rests, the chord and the accidentals. */
export const PALETTE_ITEMS: readonly PaletteItem[] = paletteKinds.map((p, i) => ({
  kind: p.kind,
  duration: p.duration,
  x: i * PALETTE_ITEM_PX,
  y: 0,
}))

export const PALETTE_WIDTH_PX = PALETTE_ITEMS.length * PALETTE_ITEM_PX

export function hitPalette(x: number, y: number): number {
  return PALETTE_ITEMS.findIndex((p) => x >= p.x && x < p.x + PALETTE_ITEM_PX && y >= p.y && y < p.y + PALETTE_ITEM_PX)
}

/**
 * The voice mask for the Chord Type and voice count: 3 voices is the chord's mask, 2 its lowest two bits, 4 the
 * chord plus the octave (bit 12).
 */
export function chordMask(chordType: number, voices: number): number {
  const mask = MUSIC_CHORDS[chordType]?.mask ?? 1
  if (voices <= 2) {
    let kept = 0
    let left = 2
    for (let bit = 0; bit < 30 && left > 0; bit++) {
      if (mask & (1 << bit)) {
        kept |= 1 << bit
        left--
      }
    }
    return kept
  }
  return voices >= 4 ? mask | (1 << 12) : mask
}

export function insertNote(notes: readonly MusicNote[], index: number, note: MusicNote): readonly MusicNote[] {
  if (notes.length >= MUSIC_MAX_NOTES) return notes
  const at = Math.min(notes.length, Math.max(0, index))
  return [...notes.slice(0, at), note, ...notes.slice(at)]
}

export function deleteNote(notes: readonly MusicNote[], index: number): readonly MusicNote[] {
  if (index < 0 || index >= notes.length) return notes
  return [...notes.slice(0, index), ...notes.slice(index + 1)]
}

/** Moves the note at `from` to the insert index `to` (counted before the move) and onto `step`. */
export function moveNote(notes: readonly MusicNote[], from: number, to: number, step: number): readonly MusicNote[] {
  const moving = notes[from]
  if (!moving) return notes
  const rest = deleteNote(notes, from)
  const at = to > from ? to - 1 : to
  return insertNote(rest, at, { ...moving, step: clampStep(step) })
}

/**
 * Drops palette item `item` at a staff hit. Notes, rests and the chord insert at the index; a sharp (-1) or flat
 * (+1) changes the accidental of the note in that slot, held to -2..2, and leaves the notes alone with none there.
 */
export function applyPalette(
  notes: readonly MusicNote[],
  item: number,
  hit: { step: number; index: number },
  chord: number,
): readonly MusicNote[] {
  const p = PALETTE_ITEMS[item]
  if (!p) return notes
  if (p.kind === 'sharp' || p.kind === 'flat') {
    const target = notes[hit.index]
    if (!target) return notes
    const accidental = Math.min(2, Math.max(-2, target.accidental + (p.kind === 'sharp' ? -1 : 1)))
    return notes.map((n, i) => (i === hit.index ? { ...n, accidental } : n))
  }
  const mask = p.kind === 'chord' ? chord : 1
  return insertNote(notes, hit.index, { step: hit.step, duration: p.duration, accidental: 0, mask })
}
