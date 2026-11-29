// The FFT Filter dialog's time-variable settings: Lock to Constant Filter, the final and transition curves, Morph, and
// the Precision Factor, and how they become `FftFilterSettings.variable`.

import { GRAPH_Y_MAX, fftFilterDefaults } from '../../domain/effects/fft-filter.ts'
import type { FftFilterSettings, FilterPoint } from '../../domain/effects/fft-filter.ts'
import { clamp } from './common.ts'
import { insertPoint, movePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'

export const PRECISION_FACTOR_MIN = 2
export const PRECISION_FACTOR_MAX = 128
/** The transition graph's x axis: 0 is the start of the selection, 1000 its end. */
export const TRANSITION_X_MAX = 1000

/** The transition curve Cool Edit starts with, as its factory presets hold it. */
export const DEFAULT_TRANSITION: readonly FilterPoint[] = [
  { x: 0, y: 0 },
  { x: 648, y: 31 },
  { x: 831, y: 57 },
  { x: 1000, y: 100 },
]

/** What Flat sets the transition curve to: a straight move from the initial filter at the start to the final one at the end. */
export const FLAT_TRANSITION: readonly FilterPoint[] = [
  { x: 0, y: 0 },
  { x: TRANSITION_X_MAX, y: 100 },
]

/** What the dialog holds for the time-variable filter, kept while Lock to Constant Filter is on. */
export interface VariableState {
  locked: boolean
  finalPoints: FilterPoint[]
  transitionPoints: FilterPoint[]
  morph: boolean
  /** The Precision Factor box, 2 to 128. */
  factor: number
}

/** The hop in samples for a Precision Factor: trunc(fftSize / factor), within 1 to fftSize / 2. */
export function precisionFromFactor(fftSize: number, factor: number): number {
  const f = clamp(Math.trunc(factor), PRECISION_FACTOR_MIN, PRECISION_FACTOR_MAX)
  return clamp(Math.trunc(fftSize / f), 1, fftSize / 2)
}

/** The Precision Factor a hop shows as: trunc(fftSize / precision), within 2 to 128. */
export function factorFromPrecision(fftSize: number, precision: number): number {
  return clamp(Math.trunc(fftSize / Math.max(precision, 1)), PRECISION_FACTOR_MIN, PRECISION_FACTOR_MAX)
}

/** The dialog's time-variable state for settings: theirs when unlocked, else Cool Edit's starting values. */
export function variableState(p: FftFilterSettings): VariableState {
  const v = p.variable
  if (!v) {
    return {
      locked: true,
      finalPoints: structuredClone(fftFilterDefaults.points),
      transitionPoints: structuredClone([...DEFAULT_TRANSITION]),
      morph: false,
      factor: PRECISION_FACTOR_MIN,
    }
  }
  return {
    locked: false,
    finalPoints: structuredClone(v.finalPoints),
    transitionPoints: structuredClone(v.transitionPoints),
    morph: v.morph,
    factor: factorFromPrecision(p.fftSize, v.precision),
  }
}

/** The settings to run: `base` without `variable` when locked, with the state's variable part when not. */
export function filterSettings(base: FftFilterSettings, s: VariableState): FftFilterSettings {
  const { variable: _old, ...rest } = base
  if (s.locked) return structuredClone(rest)
  return {
    ...structuredClone(rest),
    variable: {
      finalPoints: structuredClone(s.finalPoints),
      transitionPoints: structuredClone(s.transitionPoints),
      morph: s.morph,
      precision: precisionFromFactor(base.fftSize, s.factor),
    },
  }
}

const roundTransition = (v: Pt): Pt => ({
  x: clamp(Math.round(v.x), 0, TRANSITION_X_MAX),
  y: clamp(Math.round(v.y), 0, GRAPH_Y_MAX),
})

/** Moves a transition point, rounded to whole units. The end points stay at x 0 and 1000. */
export function moveTransitionPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return movePoint(points, index, roundTransition(to), {
    xMin: 0,
    xMax: TRANSITION_X_MAX,
    yMin: 0,
    yMax: GRAPH_Y_MAX,
    lockEnds: true,
  })
}

/** Adds a transition point between the end points. Returns -1 as the index when it lands outside them. */
export function addTransitionPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  if (at.x <= points[0].x || at.x >= points[points.length - 1].x) return { points: [...points], index: -1 }
  return insertPoint(points, roundTransition(at))
}

/** Drops a transition point. The end points stay. */
export function removeTransitionPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** Cool Edit turns Preview off while Lock to Constant Filter is off. */
export function previewAllowed(v: VariableState): boolean {
  return v.locked
}

// Cool Edit's log axis for the response box: n * log2(1024 v / n) / 10, at least 0.
const logWarp = (v: number, n: number): number => (n * Math.log2(Math.max(1, (1024 * v) / n))) / 10

/**
 * The Transition Curve dialog's response box as (x, y) pairs: x 0..1 from the left edge, y the value from
 * `transitionResponse`. Bin 0 is the highest frequency, so it lands at the right. NaN bins are left out.
 */
export function responseTrace(values: Float64Array, logScale: boolean): Pt[] {
  const n = values.length
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(values[i])) continue
    const idx = logScale ? Math.trunc(n - logWarp(n - i, n)) : i
    out.push({ x: 1 - idx / n, y: values[i] })
  }
  return out
}
