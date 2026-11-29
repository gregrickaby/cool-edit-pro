// Graphic Phase Shifter (shifter/500): a graph of phase shift against frequency, in Cool Edit's units: x 0..4096 from
// 0 Hz to Nyquist (on a log axis with Log Frequency Scale) and y 0..3600 from Min to Max degrees.
// The template's Close button is id 3, not 8; the dialog closes it by its caption.
// shifter/555 is the narrow rack layout and isn't used.

import {
  PHASE_GRAPH_X_MAX,
  PHASE_GRAPH_Y_MAX,
  PHASE_SHIFTER_FFT_SIZES,
  degreesAt,
  graphicPhaseShifterDefaults,
  phaseGraphAt,
  type GraphicPhaseShifterSettings,
  type PhaseShifterChannel,
  type PhaseShifterPoint,
} from '../../domain/effects/graphic-phase-shifter.ts'
import { QUERY_SPAN, unwarpX, warpX } from '../../domain/effects/fft-filter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, movePoint, octaveTicks, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 4,
  flat: 6,
  help: 300,
  bypass: 111,
  graph: 1029,
  readout: 1030,
  presets: 1034,
  fftSize: 1024,
  channel: 1038,
  splines: 1035,
  range: 1037,
  logScale: 1036,
}

/** The FFT Size list: the domain's sizes. */
export const FFT_SIZE_OPTIONS: readonly string[] = PHASE_SHIFTER_FFT_SIZES.map(String)

/** The Channel list, in the order of Cool Edit's preset strings (1 left, 2 right, 3 both). */
export const CHANNEL_KEYS: readonly PhaseShifterChannel[] = ['left', 'right', 'both']
export const CHANNEL_LABELS: readonly string[] = ['Left Only', 'Right Only', 'Both Channels']

const FLAT_Y = graphicPhaseShifterDefaults.points[0].y

export const steps = (p: GraphicPhaseShifterSettings): EffectStep[] => [
  { effect: 'graphic-phase-shifter', params: structuredClone(p) },
]

/** The Flat button's graph: the defaults' line at 0 degrees. */
export const flatPoints = (): PhaseShifterPoint[] => [
  { x: 0, y: FLAT_Y },
  { x: PHASE_GRAPH_X_MAX, y: FLAT_Y },
]

/** True when the +/-360° Range box is checked. */
export const isWideRange = (p: Pick<GraphicPhaseShifterSettings, 'maxDegrees'>): boolean => p.maxDegrees >= 360

/** The +/-360° Range box: -360..360 degrees when checked, else -180..180. The points keep their y. */
export function withRange(p: GraphicPhaseShifterSettings, wide: boolean): GraphicPhaseShifterSettings {
  const lim = wide ? 360 : 180
  return { ...p, minDegrees: -lim, maxDegrees: lim }
}

/** The frequency in Hz at a stored graph x. */
export function hzAtGraphX(x: number, logScale: boolean, nyquistHz: number): number {
  return ((logScale ? unwarpX(x) : x) / QUERY_SPAN) * nyquistHz
}

/** The stored graph x of a frequency in Hz. */
export function graphXForHz(hz: number, logScale: boolean, nyquistHz: number): number {
  const linear = (hz / nyquistHz) * QUERY_SPAN
  return logScale ? warpX(linear) : linear
}

/** Switches Log Frequency Scale and re-spaces the inner points, so each keeps its frequency. The ends stay. */
export function setLogScale(p: GraphicPhaseShifterSettings, on: boolean): GraphicPhaseShifterSettings {
  if (on === p.logScale) return p
  const last = p.points.length - 1
  const move = on ? warpX : unwarpX
  const points = p.points.map((q, i) =>
    i === 0 || i === last ? { ...q } : { x: clamp(Math.round(move(q.x)), 1, PHASE_GRAPH_X_MAX - 1), y: q.y },
  )
  return { ...p, logScale: on, points }
}

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, PHASE_GRAPH_X_MAX),
  y: clamp(Math.round(p.y), 0, PHASE_GRAPH_Y_MAX),
})

/** Moves a point. The ends keep x 0 and 4096. */
export function moveShiftPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return movePoint(points, index, roundGraph(to), {
    xMin: 0,
    xMax: PHASE_GRAPH_X_MAX,
    yMin: 0,
    yMax: PHASE_GRAPH_Y_MAX,
    lockEnds: true,
  })
}

/** Adds a point between the ends. Index -1 when `at` is on or past an end. */
export function addShiftPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= 0 || q.x >= PHASE_GRAPH_X_MAX) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The ends stay. */
export function removeShiftPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** The curve to draw, read with the domain's own graph reader so the picture matches the sound. */
export function sampleShift(p: GraphicPhaseShifterSettings, nyquistHz: number, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (PHASE_GRAPH_X_MAX * i) / (count - 1)
    const f = Math.min(hzAtGraphX(x, p.logScale, nyquistHz) / nyquistHz, 1)
    return { x, y: clamp(phaseGraphAt(p, f), 0, PHASE_GRAPH_Y_MAX) }
  })
}

const yForDegrees = (p: Pick<GraphicPhaseShifterSettings, 'minDegrees' | 'maxDegrees'>, deg: number): number =>
  ((deg - p.minDegrees) / (p.maxDegrees - p.minDegrees)) * PHASE_GRAPH_Y_MAX

/** Grid lines of the y axis, as graph y values at round degrees. */
export function degreeTicks(p: Pick<GraphicPhaseShifterSettings, 'minDegrees' | 'maxDegrees'>): number[] {
  if (p.maxDegrees <= p.minDegrees) return []
  return linearTicks(p.minDegrees, p.maxDegrees, 8).map((deg) => yForDegrees(p, deg))
}

/** Grid lines of the x axis, as graph x values: octaves on the log scale, round Hz steps on the linear one. */
export function frequencyTicks(logScale: boolean, nyquistHz: number): number[] {
  const hz = logScale ? octaveTicks(hzAtGraphX(0, true, nyquistHz), nyquistHz) : linearTicks(0, nyquistHz, 8)
  return hz.map((v) => graphXForHz(v, logScale, nyquistHz)).filter((x) => x >= 0 && x <= PHASE_GRAPH_X_MAX)
}

// A dropdown's command value: its text or its index.
function pick(options: readonly string[], v: unknown): number {
  const i = options.indexOf(String(v))
  return i >= 0 ? i : Number(v) || 0
}

const hzText = (hz: number): string => (hz >= 1000 ? `${formatNumber(hz / 1000, 1)}k` : formatNumber(hz, 0))

export const openPhaseShifter: EffectDialogOpener = (ctx) => {
  const nyquist = ctx.sampleRate / 2
  let params: GraphicPhaseShifterSettings = structuredClone(graphicPhaseShifterDefaults)
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: PHASE_GRAPH_X_MAX, scale: 'linear' },
          y: { min: 0, max: PHASE_GRAPH_Y_MAX, scale: 'linear' },
          xTicks: () => frequencyTicks(params.logScale, nyquist),
          yTicks: () => degreeTicks(params),
          xLabel: (x) => hzText(hzAtGraphX(x, params.logScale, nyquist)),
          yLabel: (y) => formatNumber(degreesAt(params, y), 0),
          gutter: { right: 30, bottom: 16 },
        })
      : null
  const redraw = () => graph?.draw({ curve: sampleShift(params, nyquist), points: params.points })
  const setPoints = (points: Pt[]) => {
    params = { ...params, points }
    redraw()
  }

  const bound: Bound[] = [
    bindCheck(
      h,
      ID.splines,
      () => params.spline,
      (v) => {
        params = { ...params, spline: v }
        redraw()
      },
    ),
    bindCheck(
      h,
      ID.range,
      () => isWideRange(params),
      (v) => {
        params = withRange(params, v)
        redraw()
      },
    ),
    bindCheck(
      h,
      ID.logScale,
      () => params.logScale,
      (v) => {
        params = setLogScale(params, v)
        redraw()
      },
    ),
  ]
  h.onCommand(ID.flat, () => setPoints(flatPoints()))

  h.setOptions(ID.fftSize, FFT_SIZE_OPTIONS, 0)
  h.setOptions(ID.channel, CHANNEL_LABELS, 0)
  const showCombos = () => {
    h.setValue(ID.fftSize, Math.max(0, FFT_SIZE_OPTIONS.indexOf(String(params.fftSize))))
    h.setValue(ID.channel, Math.max(0, CHANNEL_KEYS.indexOf(params.channel)))
  }
  h.onCommand(ID.fftSize, (v) => {
    params = { ...params, fftSize: PHASE_SHIFTER_FFT_SIZES[pick(FFT_SIZE_OPTIONS, v)] ?? params.fftSize }
  })
  h.onCommand(ID.channel, (v) => {
    params = { ...params, channel: CHANNEL_KEYS[pick(CHANNEL_LABELS, v)] ?? params.channel }
  })
  bound.push({ refresh: showCombos })

  graph?.interact({
    points: () => params.points,
    move(i, to) {
      const r = moveShiftPoint(params.points, i, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addShiftPoint(params.points, at)
      setPoints(r.points)
      return r.index
    },
    remove(i) {
      setPoints(removeShiftPoint(params.points, i))
    },
    hover(at) {
      setLabel(
        h,
        ID.readout,
        at
          ? `${formatNumber(hzAtGraphX(at.x, params.logScale, nyquist), 0)} Hz, ${formatNumber(degreesAt(params, at.y), 1)}°`
          : '',
      )
    },
  })

  h.setValue(ID.bypass, false)
  const run = () => steps(params)
  mountPreview(h, ctx.preview, ID, run)
  h.onCommand(ID.ok, () => {
    const chain = run()
    h.close('close')
    ctx.run(chain, 'Graphic Phase Shifter')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'graphic-phase-shifter',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      for (const b of bound) b.refresh()
      redraw()
    },
    status: ctx.status,
  })
  for (const b of bound) b.refresh()
  redraw()
  return h
}
