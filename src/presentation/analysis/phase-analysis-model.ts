// View logic for the Phase Analysis window: the mode list, the axis labels, the block range, the pen colours, the
// right-click menu and the Draw tool's point mapping.

import { phaseAnalysisDrawSample, phaseAnalysisPenColours } from '../../domain/phase-analysis.ts'
import type { PhaseAnalysisMode, PhaseAnalysisRange } from '../../domain/phase-analysis.ts'
import type { CheckMenuItem } from '../shell/context-menu.ts'
import { colorrefToCss, formatG } from './frequency-analysis-model.ts'

export const PHASE_MODES: readonly { label: string; mode: PhaseAnalysisMode }[] = [
  { label: 'Left/Right', mode: 'leftRight' },
  { label: 'Mid/Side', mode: 'midSide' },
  { label: 'Spin', mode: 'spin' },
]

export const PHASE_SAMPLE_SIZES: readonly number[] = Array.from({ length: 10 }, (_, i) => 128 << i)

/**
 * The captions of the rulers on the bottom (x) and the right (y). Cool Edit picks them by its Mid/Side flag, which Spin
 * keeps, so Spin shows the captions of the mode it came from.
 */
export function phaseAxisLabels(mode: PhaseAnalysisMode, midSide = mode === 'midSide'): { x: string; y: string } {
  const ms = mode === 'spin' ? midSide : mode === 'midSide'
  return ms ? { x: 'S', y: 'M' } : { x: 'R', y: 'L' }
}

/** The range the block centres on: the play position while playing (end = start - 1), else the selection or cursor. */
export function phaseBlockRange(
  cursor: number,
  selection: { start: number; end: number } | null,
  playhead: number | null,
): { start: number; end: number } {
  if (playhead !== null) return { start: playhead, end: playhead - 1 }
  return selection ? { start: selection.start, end: selection.end } : { start: cursor, end: cursor }
}

const PENS = phaseAnalysisPenColours().map(colorrefToCss)

export function phasePenCss(pen: number): string {
  return PENS[((pen % 48) + 48) % 48]
}

/** The Edit Spin Rate field as C's `atof` reads it; under 1 Hz, or no number, becomes 1. */
export function parseSpinRate(text: string): number {
  const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(0, 28))
  const v = m ? Number(m[0]) : 0
  return v >= 1 ? v : 1
}

/** The spin rate as the Edit Spin Rate field shows it, with C's `%g`. */
export function formatSpinRate(hz: number): string {
  return formatG(hz, 0, 6)
}

/** The axis ranges as Cool Edit's rulers hold them: x -1..1 left to right, y 1..-1 top to bottom. */
export const PHASE_DRAW_RANGE: PhaseAnalysisRange = { xMin: -1, xMax: 1, yMin: 1, yMax: -1 }

/** The (left, right) pair Draw writes for a point in a plot of `width` by `height`, in the same units. */
export function phaseDrawPair(
  x: number,
  y: number,
  width: number,
  height: number,
  midSide: boolean,
): { left: number; right: number } {
  return phaseAnalysisDrawSample(x, y, { left: 0, top: 0, right: width, bottom: height }, PHASE_DRAW_RANGE, midSide)
}

/** The window's right-click menu, as Cool Edit builds it. */
export function phaseMenuItems(allowDraw: boolean, spin: boolean): CheckMenuItem[] {
  return [
    { id: 'allow-draw', label: 'Allow Drawing', checked: allowDraw, enabled: true },
    { id: 'spin', label: 'Spin', checked: spin, enabled: true },
    { id: 'spin-rate', label: 'Edit Spin Rate...', checked: false, enabled: true },
  ]
}

/** The mode after the menu's Spin: on from any mode, off back to Mid/Side or Left/Right by the kept flag. */
export function phaseModeAfterSpinToggle(mode: PhaseAnalysisMode, midSide: boolean): PhaseAnalysisMode {
  if (mode !== 'spin') return 'spin'
  return midSide ? 'midSide' : 'leftRight'
}
