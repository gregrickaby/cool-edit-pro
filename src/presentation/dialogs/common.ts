// Pure helpers the effect dialogs share: numbers, value ranges, and slider and edit text conversion.

/** Keeps `v` between `min` and `max`. NaN becomes `min`. */
export function clamp(v: number, min: number, max: number): number {
  if (Number.isNaN(v)) return min
  return Math.min(Math.max(v, min), max)
}

/** Reads a number from an edit box. A comma counts as a decimal point and a trailing unit is ignored. Null if there's none. */
export function parseNumber(text: string): number | null {
  const match = /^\s*([+-]?(?:\d+[.,]?\d*|[.,]\d+)(?:e[+-]?\d+)?)/i.exec(text)
  if (!match) return null
  const v = Number(match[1].replace(',', '.'))
  return Number.isFinite(v) ? v : null
}

/** Rounds to `decimals` places and drops trailing zeros. Never returns "-0". */
export function formatNumber(v: number, decimals = 2): string {
  const s = v.toFixed(decimals)
  const trimmed = s.includes('.') ? s.replace(/\.?0+$/, '') : s
  return trimmed === '-0' || trimmed === '' ? '0' : trimmed
}

/** The range and text format of one value that has a slider, an edit box, or both. */
export interface ValueSpec {
  min: number
  max: number
  /** Places kept when the slider or the text sets the value. Defaults to 2. */
  decimals?: number
  /** `log` needs `min` above 0. Defaults to `linear`. */
  scale?: 'linear' | 'log'
  /** The slider's positions in Cool Edit's scroll units, where they differ from the field's. */
  slider?: SliderRange
}

/** The first and last position of a slider, in whole steps. */
export interface SliderRange {
  min: number
  max: number
}

const DEFAULT_SLIDER: SliderRange = { min: 0, max: 100 }

/**
 * The positions of a bound slider. Cool Edit's scroll bars move in whole units of the field,
 * so a linear range of 100 units or more steps one unit at a time. Narrower and log ranges
 * keep 0 to 100. `spec.slider` overrides both.
 */
export function sliderRange(spec: ValueSpec): SliderRange {
  if (spec.slider) return spec.slider
  if (spec.scale === 'log') return DEFAULT_SLIDER
  const min = Math.ceil(spec.min)
  const max = Math.floor(spec.max)
  return max - min >= 100 ? { min, max } : DEFAULT_SLIDER
}

const roundTo = (v: number, decimals: number) => {
  const f = 10 ** decimals
  return Math.round(v * f) / f
}

/** The slider position (0 to 100, or over `range`) of a value. Values outside the range pin to an end. */
export function valueToSlider(v: number, spec: ValueSpec, range: SliderRange = DEFAULT_SLIDER): number {
  const c = clamp(v, spec.min, spec.max)
  const t =
    spec.scale === 'log'
      ? Math.log(c / spec.min) / Math.log(spec.max / spec.min)
      : (c - spec.min) / (spec.max - spec.min)
  return range.min + t * (range.max - range.min)
}

/** The value at a slider position (0 to 100, or over `range`), clamped and rounded to the spec's decimals. */
export function sliderToValue(pos: number, spec: ValueSpec, range: SliderRange = DEFAULT_SLIDER): number {
  const t = (clamp(pos, range.min, range.max) - range.min) / (range.max - range.min)
  const v = spec.scale === 'log' ? spec.min * (spec.max / spec.min) ** t : spec.min + t * (spec.max - spec.min)
  return clamp(roundTo(v, spec.decimals ?? 2), spec.min, spec.max)
}

/** The text of a value for its edit box. */
export function valueToText(v: number, spec: ValueSpec): string {
  return formatNumber(clamp(v, spec.min, spec.max), spec.decimals ?? 2)
}

/** The value typed in an edit box, clamped to the range. Null if the text has no number. */
export function textToValue(text: string, spec: ValueSpec): number | null {
  const v = parseNumber(text)
  return v === null ? null : clamp(roundTo(v, spec.decimals ?? 2), spec.min, spec.max)
}

/** The index of the checked entry, or -1. */
export function radioIndex(checked: readonly boolean[]): number {
  return checked.indexOf(true)
}

/** Amplitude fraction (1 is full scale) to dB. */
export const fractionToDb = (fraction: number) => 20 * Math.log10(fraction)

/** dB to an amplitude fraction (1 is full scale). */
export const dbToFraction = (db: number) => 10 ** (db / 20)

/** A share of `totalSamples`, as whole samples. `percent` is 0 to 100. */
export const percentOf = (percent: number, totalSamples: number) => Math.round((percent / 100) * totalSamples)

/** The quality levels of the Time/Pitch effects, fastest first. */
export const QUALITY_LEVELS = ['Low (fastest)', 'Good', 'Very Good', 'Excellent', 'Near Perfect', 'Perfect (slowest)']

/** Graph length when nothing is selected, in seconds. */
export const FALLBACK_SECONDS = 10

const MIN_PERIOD_S = 0.01
const MAX_PERIOD_S = 3600

export type LoopMode = 'frequency' | 'period' | 'cycles'

export interface LoopTimes {
  /** Graph repeats per second. */
  frequency: number
  /** Seconds one pass of the graph takes. */
  period: number
  /** Passes of the graph across the selection. */
  cycles: number
}

/** All three loop numbers from the one the user typed. `seconds` is the selection length. */
export function loopTimes(mode: LoopMode, value: number, seconds: number): LoopTimes {
  const v = value > 0 ? value : 1e-6
  const raw = mode === 'frequency' ? 1 / v : mode === 'period' ? v : seconds / v
  const period = Math.min(Math.max(raw, MIN_PERIOD_S), MAX_PERIOD_S)
  return { frequency: 1 / period, period, cycles: seconds / period }
}

/** The selection length in seconds, or ten seconds when nothing is selected. */
export function selectionSeconds(samples: number, sampleRate: number): number {
  return samples > 0 && sampleRate > 0 ? samples / sampleRate : FALLBACK_SECONDS
}
