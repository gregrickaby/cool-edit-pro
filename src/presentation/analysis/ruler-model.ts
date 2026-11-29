// View math for Cool Edit's ruler control as the analysis windows use it: where the ticks go, which ones carry a
// label, and what the label says. Pure, so the drawing code only strokes what this returns.

export type RulerKind = 'linear' | 'db' | 'log'

export interface RulerSpec {
  /** The value at the start of the axis (the top of a vertical ruler, the left of a horizontal one). */
  start: number
  /** The value at the end of the axis. */
  end: number
  /** The axis length in pixels. */
  length: number
  kind: RulerKind
  /** Whether the ruler runs up and down: labels are then as tall as the font, not as wide as their text. */
  vertical: boolean
  /** The extent of a text along the axis, in pixels. */
  measure: (text: string) => number
  /** The name drawn at both ends, such as "Hz" or "dB". */
  caption: string
}

export interface RulerTick {
  value: number
  /** Pixels from the start of the axis. */
  pos: number
  major: boolean
  /** The label's text, or null for a tick without one. */
  label: string | null
}

const POWERS = Array.from({ length: 19 }, (_, i) => i - 9)

/**
 * The label steps Cool Edit tries, smallest first: 1, 2 and 5 times a power of ten, and for dB the 3, 6, 12 progression
 * (1, 3, 6, 12, 36, 72, 144 ...) of its dB ruler.
 */
export function rulerSteps(kind: RulerKind): number[] {
  if (kind === 'db') {
    return [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 3, 6, 12, 36, 72, 144, 432, 864, 1728]
  }
  return POWERS.flatMap((p) => [1, 2, 5].map((m) => m * 10 ** p))
}

/** How many parts Cool Edit cuts one step into with unlabelled ticks. */
export function rulerSubdivisions(kind: RulerKind, step: number): number {
  if (kind === 'db') return step >= 12 ? 6 : step >= 3 ? step : 5
  const lead = Math.round(step / 10 ** Math.floor(Math.log10(step) + 1e-9))
  return lead === 2 ? 2 : 5
}

/** The decimals a label of this step needs. */
export function rulerDecimals(step: number): number {
  if (step >= 1) return 0
  return Math.min(6, Math.ceil(-Math.log10(step) - 1e-9))
}

/** A value as a ruler label: fixed decimals, and never "-0". */
export function rulerLabel(value: number, step: number): string {
  const text = value.toFixed(rulerDecimals(step))
  return /^-0(\.0*)?$/.test(text) ? text.slice(1) : text
}

/** A label that is an exact multiple of the step, whatever the rounding of a long sum. */
function multipleOf(step: number, k: number): number {
  return Number((k * step).toPrecision(12))
}

/**
 * The ticks of a linear or dB ruler. The label step is the smallest in Cool Edit's list whose labels sit at least twice
 * one and a half times their own length apart (plus 8 pixels across, 1 up and down); labels near either end make room for the caption.
 */
export function rulerTicks(spec: RulerSpec): RulerTick[] {
  const span = spec.end - spec.start
  if (!(spec.length > 0) || span === 0 || !Number.isFinite(span)) return []
  const lo = Math.min(spec.start, spec.end)
  const hi = Math.max(spec.start, spec.end)
  const pxPerUnit = spec.length / Math.abs(span)
  const pad = spec.vertical ? 1 : 8
  const captionExtent = spec.caption ? spec.measure(spec.caption) : 0
  const sample = (v: number, step: number) => spec.measure(rulerLabel(v, step))
  const steps = rulerSteps(spec.kind === 'db' ? 'db' : 'linear')
  let step = steps[steps.length - 1]
  for (const s of steps) {
    const widest = Math.max(sample(lo, s), sample(hi, s))
    if (s * pxPerUnit >= 1.5 * widest + pad) {
      step = s
      break
    }
  }
  const sub = rulerSubdivisions(spec.kind, step)
  const ticks: RulerTick[] = []
  const first = Math.ceil(lo / step - 1e-9)
  const last = Math.floor(hi / step + 1e-9)
  const posOf = (v: number) => ((v - spec.start) / span) * spec.length + 0
  for (let k = first - 1; k <= last; k++) {
    const base = multipleOf(step, k)
    for (let j = 0; j < sub; j++) {
      const value = base + (step * j) / sub
      if (value < lo - 1e-9 || value > hi + 1e-9) continue
      const pos = posOf(value)
      if (j !== 0) {
        ticks.push({ value, pos, major: false, label: null })
        continue
      }
      const text = rulerLabel(value, step)
      const ext = spec.measure(text)
      const room = captionExtent + ext + 2
      const clear = pos >= room && pos <= spec.length - room
      ticks.push({ value, pos, major: true, label: clear ? text : null })
    }
  }
  return ticks.toSorted((a, b) => a.pos - b.pos)
}

/** Ticks of a log frequency ruler: a label at 1, 2 and 5 times each power of ten that fit, else on the powers. */
export function logRulerTicks(spec: RulerSpec): RulerTick[] {
  const lo = Math.min(spec.start, spec.end)
  const hi = Math.max(spec.start, spec.end)
  if (!(spec.length > 0) || !(lo > 0) || !(hi > lo)) return []
  const posOf = (v: number) => (Math.log(v / spec.start) / Math.log(spec.end / spec.start)) * spec.length
  const captionExtent = spec.caption ? spec.measure(spec.caption) : 0
  const ticks: RulerTick[] = []
  const labelled: { pos: number; ext: number }[] = []
  for (let p = Math.floor(Math.log10(lo)); p <= Math.ceil(Math.log10(hi)); p++) {
    for (let m = 1; m <= 9; m++) {
      const value = m * 10 ** p
      if (value < lo - 1e-9 || value > hi + 1e-9) continue
      const pos = posOf(value)
      const wantLabel = m === 1 || m === 2 || m === 5
      const text = String(Math.round(value))
      const ext = spec.measure(text)
      const room = captionExtent + ext + 2
      const spaced = labelled.every((l) => Math.abs(l.pos - pos) >= (l.ext + ext) / 2 + 12)
      const show = wantLabel && pos >= room && pos <= spec.length - room && spaced
      if (show) labelled.push({ pos, ext })
      ticks.push({ value, pos, major: m === 1 || show, label: show ? text : null })
    }
  }
  return ticks
}
