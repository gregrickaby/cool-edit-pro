// FFT Filter (filter/500): the filter graph, its control points, and the Presets box, in Cool Edit's units.
// Points sit on a graph of x 0 to 4096 (a fraction of the file's Nyquist) and y 0 to 100. Min and Max turn y into % or dB.
// With Lock to Constant Filter off, View Initial and View Final pick the curve the graph edits, and Transition Curve
// (filter/501) sets how far the filter has moved from the initial to the final curve over the selection.

import {
  FFT_SIZES,
  FILTER_WINDOWS,
  GRAPH_X_MAX,
  GRAPH_Y_MAX,
  QUERY_SPAN,
  modeRange,
  roundUpFftSize,
  transitionResponse,
  unwarpX,
  valueAtX,
  warpX,
} from '../../domain/effects/fft-filter.ts'
import type { FftFilterSettings, FilterMode } from '../../domain/effects/fft-filter.ts'
import { fftCurve, type EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, parseNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, movePoint, octaveTicks, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import { helpPageFor, openHelp } from '../help-pages.ts'
import {
  PRECISION_FACTOR_MAX,
  PRECISION_FACTOR_MIN,
  FLAT_TRANSITION,
  TRANSITION_X_MAX,
  addTransitionPoint,
  filterSettings,
  moveTransitionPoint,
  previewAllowed,
  removeTransitionPoint,
  responseTrace,
  variableState,
} from './filter-model.ts'
import type { VariableState } from './filter-model.ts'

const FILTER_HELP = helpPageFor('FFT Filter') ?? 'filter'
const TRANSITION_ID = {
  graph: 308,
  readout: 1017,
  response: 1027,
  responseBox: 309,
  responseMax: 1019,
  responseMin: 1021,
  flat: 1028,
  help: 1030,
  ok: 1,
}

// Graph response at point, kept for the session as Cool Edit keeps it in the filter's settings. Off at first.
let graphResponseOn = false

/** The Transition Curve dialog's line under the graph while the pointer is over it. */
export function transitionReadout(at: Pt | null): string {
  if (!at) return 'Current'
  return `${formatNumber((at.x / TRANSITION_X_MAX) * 100, 1)} %  ${Math.round(at.y)} %`
}

/** What the Transition Curve dialog needs from the filter dialog. */
interface TransitionContext {
  /** The unlocked settings, for the response box. */
  settings: FftFilterSettings
  /** The Passive Min and Max, which the response box reads the curves through in either mode. */
  passive: { min: number; max: number }
  done(points: Pt[]): void
}

/**
 * Opens the Transition Curve dialog on a copy of the transition points. The box under the graph shows the filter
 * mixed at the last point pressed or dragged while Graph response at point is on, starting at the initial filter.
 */
function openTransition(key: string, t: TransitionContext): void {
  const v = t.settings.variable
  let pts = structuredClone([...(v?.transitionPoints ?? FLAT_TRANSITION)])
  const h = openDialog(key)
  h.onHelp(() => openHelp(FILTER_HELP))
  setLabel(h, TRANSITION_ID.responseMax, formatNumber(t.settings.max, 1))
  setLabel(h, TRANSITION_ID.responseMin, formatNumber(t.settings.min, 1))
  const box = h.control(TRANSITION_ID.responseBox)
  const response =
    box instanceof HTMLCanvasElement
      ? new GraphCanvas(box, {
          x: { min: 0, max: 1, scale: 'linear' },
          y: { min: 0, max: 1, scale: 'linear' },
          xTicks: () => [],
          yTicks: () => [],
        })
      : null
  let mix = 0
  const drawResponse = () =>
    response?.draw({ curve: responseTrace(transitionResponse(t.settings, t.passive, mix), t.settings.logScale) })
  const showResponseAt = (index: number) => {
    if (!graphResponseOn || index < 0 || index >= pts.length) return
    const next = Math.fround(pts[index].y * Math.fround(0.01))
    if (next === mix) return
    mix = next
    drawResponse()
  }
  bindCheck(
    h,
    TRANSITION_ID.response,
    () => graphResponseOn,
    (on) => {
      graphResponseOn = on
    },
  )
  const canvas = h.control(TRANSITION_ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: TRANSITION_X_MAX, scale: 'linear' },
          y: { min: 0, max: GRAPH_Y_MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, TRANSITION_X_MAX, 10),
          yTicks: () => linearTicks(0, GRAPH_Y_MAX, 4),
          gutter: { bottom: 4, left: 4 },
        })
      : null
  const redraw = () => graph?.draw({ curve: pts, points: pts })
  graph?.interact({
    points: () => pts,
    move(i, to) {
      const r = moveTransitionPoint(pts, i, to)
      pts = r.points
      redraw()
      showResponseAt(r.index)
      return r.index
    },
    add(at) {
      const r = addTransitionPoint(pts, at)
      pts = r.points
      redraw()
      showResponseAt(r.index)
      return r.index
    },
    press: showResponseAt,
    remove(i) {
      pts = removeTransitionPoint(pts, i)
      redraw()
    },
    hover(at) {
      setLabel(h, TRANSITION_ID.readout, transitionReadout(at))
    },
  })
  h.onCommand(TRANSITION_ID.flat, () => {
    pts = structuredClone([...FLAT_TRANSITION])
    redraw()
  })
  h.onCommand(TRANSITION_ID.ok, () => {
    t.done(pts)
    h.close('close')
  })
  redraw()
  drawResponse()
}

const ID = {
  passive: 1024,
  logarithmic: 1023,
  viewInitial: 1108,
  viewFinal: 1009,
  readout: 1017,
  presets: 1124,
  logScale: 111,
  splines: 1123,
  flat: 1028,
  fftSize: 1029,
  windowing: 1089,
  lockConstant: 1022,
  morph: 1025,
  precision: 1016,
  transition: 1026,
  max: 1019,
  min: 1021,
  maxUnit: 1122,
  minUnit: 1121,
  bypass: 1125,
  preview: 1031,
  help: 1030,
  ok: 1,
  graph: 308,
}

const WINDOW_LABELS = ['Triangular', 'Hanning', 'Hamming', 'Blackman', 'Gaussian', 'Blackman-Harris']

const MODES: readonly FilterMode[] = ['passive', 'logarithmic']

/** The unit of Min, Max, and the vertical axis in a mode. */
export const unitOf = (mode: FilterMode): string => (mode === 'passive' ? '%' : 'dB')

// Switching Log Scale re-spaces the inner points by Cool Edit's own rule: 10 octaves from linear x = 4 (log x = 0) up to 4096.
const DIALOG_OCTAVES = 10
const DIALOG_START = 4
const logAxisToLinear = (x: number): number => DIALOG_START * 2 ** ((x * DIALOG_OCTAVES) / GRAPH_X_MAX)
const linearToLogAxis = (x: number): number => (GRAPH_X_MAX * Math.log2(Math.max(x / DIALOG_START, 1))) / DIALOG_OCTAVES

/** The frequency, in Hz, at graph x for a file whose Nyquist frequency is `nyquistHz`. */
export function xToHz(x: number, logScale: boolean, nyquistHz: number): number {
  return ((logScale ? unwarpX(x) : x) / QUERY_SPAN) * nyquistHz
}

/** The graph x of a frequency in Hz. The reverse of `xToHz`. */
export function hzToX(hz: number, logScale: boolean, nyquistHz: number): number {
  const linear = (hz / nyquistHz) * QUERY_SPAN
  return logScale ? warpX(linear) : linear
}

/** The value of graph y in the mode's unit (% or dB). */
export const yToValue = (p: Pick<FftFilterSettings, 'min' | 'max'>, y: number): number =>
  p.min + ((p.max - p.min) * y) / GRAPH_Y_MAX

/** The graph y of a value in the mode's unit. */
export const valueToY = (p: Pick<FftFilterSettings, 'min' | 'max'>, v: number): number =>
  ((v - p.min) / (p.max - p.min)) * GRAPH_Y_MAX

const roundGraph = (v: Pt): Pt => ({ x: Math.round(v.x), y: clamp(Math.round(v.y), 0, GRAPH_Y_MAX) })

/** Moves one control point to graph (x, y), rounded to whole units. The end points keep their x. */
export function moveFftPoint(
  p: FftFilterSettings,
  index: number,
  to: Pt,
): { params: FftFilterSettings; index: number } {
  const r = movePoint(p.points, index, roundGraph(to), {
    xMin: p.points[0].x,
    xMax: p.points[p.points.length - 1].x,
    yMin: 0,
    yMax: GRAPH_Y_MAX,
    lockEnds: true,
  })
  return { params: { ...p, points: r.points }, index: r.index }
}

/** Adds a control point at graph (x, y), between the end points. Returns the new settings and its index, or -1. */
export function addFftPoint(p: FftFilterSettings, at: Pt): { params: FftFilterSettings; index: number } {
  const first = p.points[0].x
  const last = p.points[p.points.length - 1].x
  if (at.x <= first || at.x >= last) return { params: p, index: -1 }
  const r = insertPoint(p.points, roundGraph(at))
  return { params: { ...p, points: r.points }, index: r.index }
}

/** Drops a control point. The end points stay. */
export function removeFftPoint(p: FftFilterSettings, index: number): FftFilterSettings {
  if (index <= 0 || index >= p.points.length - 1) return p
  return { ...p, points: removePoint(p.points, index) }
}

/** The graph y that leaves the signal unchanged: 100 % in Passive, 0 dB in Logarithmic, within the graph. */
export function unityY(p: Pick<FftFilterSettings, 'mode' | 'min' | 'max'>): number {
  const unity = p.mode === 'passive' ? 100 : 0
  return p.max === p.min ? GRAPH_Y_MAX / 2 : clamp(Math.round(valueToY(p, unity)), 0, GRAPH_Y_MAX)
}

/** The Flat button: two points at the ends, at the level that leaves the signal unchanged. */
export function flatten(p: FftFilterSettings): FftFilterSettings {
  const y = unityY(p)
  return {
    ...p,
    points: [
      { x: 0, y },
      { x: GRAPH_X_MAX, y },
    ],
  }
}

/** Switches Log Scale on or off and re-spaces the inner points, so each keeps its frequency to within 4 graph units. The end points stay. */
export function setLogScale(p: FftFilterSettings, on: boolean): FftFilterSettings {
  if (on === p.logScale) return p
  const last = p.points.length - 1
  const move = on ? linearToLogAxis : logAxisToLinear
  const points = p.points.map((q, i) =>
    i === 0 || i === last ? q : { x: clamp(Math.round(move(q.x)), 0, GRAPH_X_MAX), y: q.y },
  )
  return { ...p, logScale: on, points }
}

/** The response as `count` graph (x, y) pairs spread over the whole x axis. */
export function sampleResponse(p: FftFilterSettings, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (GRAPH_X_MAX * i) / (count - 1)
    return { x, y: valueAtX(p, x) }
  })
}

/** Grid lines of the x axis, as graph x values: octaves of the frequency when Log Scale is on, round Hz steps when off. */
export function xGridTicks(logScale: boolean, nyquistHz: number): number[] {
  const hz = logScale ? octaveTicks(xToHz(0, true, nyquistHz), nyquistHz) : linearTicks(0, nyquistHz, 8)
  return hz.map((v) => hzToX(v, logScale, nyquistHz))
}

/** Grid lines of the y axis, as graph y values, at round values of the unit. */
export function yGridTicks(p: Pick<FftFilterSettings, 'min' | 'max'>): number[] {
  if (!(p.max > p.min)) return []
  return linearTicks(p.min, p.max, 10).map((v) => valueToY(p, v))
}

/** The line under the graph while the pointer is over it. */
export function readoutText(p: FftFilterSettings, nyquistHz: number, at: Pt | null): string {
  if (!at) return ''
  const hz = Math.round(xToHz(at.x, p.logScale, nyquistHz))
  return `${hz} Hz  ${formatNumber(yToValue(p, at.y), 1)} ${unitOf(p.mode)}`
}

/** The text of the Min and Max boxes, and the range they accept, per mode. */
export const rangeSpec = (mode: FilterMode): ValueSpec =>
  mode === 'passive' ? { min: -1000, max: 1000, decimals: 1 } : { min: -200, max: 100, decimals: 1 }

const rangesOf = (p: FftFilterSettings): Record<FilterMode, { min: number; max: number }> => ({
  passive: modeRange('passive'),
  logarithmic: modeRange('logarithmic'),
  [p.mode]: {
    min: p.min,
    max: p.max,
  },
})

export const openFilter: EffectDialogOpener = (ctx) => {
  const { name: _name, ...initial } = fftCurve
  // The time-variable part lives apart from `params`, so it stays while Lock to Constant Filter is on.
  let vs: VariableState = variableState(initial)
  const { variable: _variable, ...constant } = structuredClone(initial)
  let params: FftFilterSettings = constant
  let viewFinal = false
  const transitionKey = ctx.keys.find((k) => k.endsWith('/501'))
  // Passive and Logarithmic each remember their own Min and Max while the other is shown.
  let ranges = rangesOf(params)
  const nyquistHz = ctx.sampleRate / 2

  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(transitionKey ? [] : [ID.transition]), ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setOptions(ID.fftSize, FFT_SIZES.map(String), FFT_SIZES.indexOf(params.fftSize as (typeof FFT_SIZES)[number]))
  h.setOptions(ID.windowing, WINDOW_LABELS, FILTER_WINDOWS.indexOf(params.window))
  selectRadio(h, [ID.passive, ID.logarithmic], MODES.indexOf(params.mode))

  const options = () => ({
    x: { min: 0, max: GRAPH_X_MAX, scale: 'linear' as const },
    y: { min: 0, max: GRAPH_Y_MAX, scale: 'linear' as const },
    xTicks: () => xGridTicks(params.logScale, nyquistHz),
    yTicks: () => yGridTicks(params),
    xLabel: (x: number) => String(Math.round(xToHz(x, params.logScale, nyquistHz))),
    yLabel: (y: number) => String(Math.round(yToValue(params, y))),
  })
  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, { ...options(), gutter: { right: 30, bottom: 16 } })
      : null

  const editingFinal = () => viewFinal && !vs.locked
  // The settings with the curve the graph shows as `points`.
  const shown = (): FftFilterSettings => (editingFinal() ? { ...params, points: vs.finalPoints } : params)
  const setShown = (next: FftFilterSettings) => {
    if (editingFinal()) {
      vs = { ...vs, finalPoints: next.points }
      params = { ...next, points: params.points }
    } else params = next
  }

  const redraw = () => {
    if (!graph) return
    graph.configure(options())
    const p = shown()
    graph.draw({ curve: sampleResponse(p), points: p.points })
  }

  const timeVariableIds = [
    ID.precision,
    ID.viewInitial,
    ID.viewFinal,
    ID.morph,
    ...(transitionKey ? [ID.transition] : []),
  ]
  let stopPreview: (() => void) | null = null
  const showLock = () => {
    h.setEnabled(ID.preview, previewAllowed(vs))
    if (!previewAllowed(vs)) stopPreview?.()
    h.setValue(ID.lockConstant, vs.locked)
    h.setValue(ID.morph, vs.morph)
    h.setValue(ID.precision, String(vs.factor))
    for (const id of timeVariableIds) h.setEnabled(id, !vs.locked)
    if (vs.locked) viewFinal = false
    h.setValue(ID.viewInitial, !vs.locked && !viewFinal)
    h.setValue(ID.viewFinal, !vs.locked && viewFinal)
  }
  showLock()

  const maxSpec: ValueSpec = { ...rangeSpec(params.mode) }
  const minSpec: ValueSpec = { ...rangeSpec(params.mode) }
  const bound: Bound[] = [
    bindNumber(
      h,
      ID.max,
      maxSpec,
      () => params.max,
      (v) => {
        if (v > params.min) params = { ...params, max: v }
        redraw()
      },
    ),
    bindNumber(
      h,
      ID.min,
      minSpec,
      () => params.min,
      (v) => {
        if (v < params.max) params = { ...params, min: v }
        redraw()
      },
    ),
  ]
  const units = () => {
    setLabel(h, ID.maxUnit, unitOf(params.mode))
    setLabel(h, ID.minUnit, unitOf(params.mode))
  }
  units()

  h.onCommand(ID.fftSize, (text) => {
    const v = parseNumber(String(text))
    if (v !== null && v > 0) params = { ...params, fftSize: roundUpFftSize(v) }
  })
  h.onCommand(ID.windowing, (text) => {
    const i = WINDOW_LABELS.indexOf(String(text))
    if (i >= 0) params = { ...params, window: FILTER_WINDOWS[i] }
  })

  const showRange = () => {
    Object.assign(maxSpec, rangeSpec(params.mode))
    Object.assign(minSpec, rangeSpec(params.mode))
    units()
    for (const b of bound) b.refresh()
  }
  onRadio(h, [ID.passive, ID.logarithmic], (i) => {
    ranges = { ...ranges, [params.mode]: { min: params.min, max: params.max } }
    const mode = MODES[i]
    params = { ...params, mode, ...ranges[mode] }
    showRange()
    redraw()
  })
  bindCheck(
    h,
    ID.logScale,
    () => params.logScale,
    (v) => {
      vs = { ...vs, finalPoints: setLogScale({ ...params, points: vs.finalPoints }, v).points }
      params = setLogScale(params, v)
      redraw()
    },
  )
  bindCheck(
    h,
    ID.lockConstant,
    () => vs.locked,
    (v) => {
      vs = { ...vs, locked: v }
      showLock()
      redraw()
    },
  )
  bindCheck(
    h,
    ID.morph,
    () => vs.morph,
    (v) => {
      vs = { ...vs, morph: v }
    },
  )
  bindNumber(
    h,
    ID.precision,
    { min: PRECISION_FACTOR_MIN, max: PRECISION_FACTOR_MAX, decimals: 0 },
    () => vs.factor,
    (v) => {
      vs = { ...vs, factor: Math.trunc(v) }
    },
  )
  onRadio(h, [ID.viewInitial, ID.viewFinal], (i) => {
    viewFinal = i === 1
    redraw()
  })
  h.onCommand(ID.transition, () => {
    if (!transitionKey) return
    openTransition(transitionKey, {
      settings: filterSettings(params, { ...vs, locked: false }),
      passive: params.mode === 'passive' ? { min: params.min, max: params.max } : ranges.passive,
      done(points) {
        vs = { ...vs, transitionPoints: points }
        // Tells a playing Preview the settings changed, since the Transition dialog sits outside this one.
        h.root.dispatchEvent(new Event('change'))
      },
    })
  })
  bindCheck(
    h,
    ID.splines,
    () => params.spline,
    (v) => {
      params = { ...params, spline: v }
      redraw()
    },
  )
  h.onCommand(ID.flat, () => {
    setShown(flatten(shown()))
    redraw()
  })

  graph?.interact({
    points: () => shown().points,
    move(i, to) {
      const r = moveFftPoint(shown(), i, to)
      setShown(r.params)
      redraw()
      return r.index
    },
    add(at) {
      const r = addFftPoint(shown(), at)
      setShown(r.params)
      redraw()
      return r.index
    },
    remove(i) {
      setShown(removeFftPoint(shown(), i))
      redraw()
    },
    hover(at) {
      setLabel(h, ID.readout, readoutText(params, nyquistHz, at))
    },
  })

  const settings = (): FftFilterSettings => filterSettings(params, vs)
  const steps = (): readonly EffectStep[] => [{ effect: 'fft-filter', params: settings() }]
  stopPreview = mountPreview(h, ctx.preview, ID, steps)
  showLock()

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'FFT filter')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'fft-filter',
    store: ctx.presets,
    initial: fftCurve.name,
    params: settings,
    apply: (p) => {
      vs = variableState(p)
      const { variable: _v, ...rest } = structuredClone(p)
      params = rest
      showLock()
      ranges = rangesOf(params)
      selectRadio(h, [ID.passive, ID.logarithmic], MODES.indexOf(params.mode))
      h.setValue(ID.logScale, params.logScale)
      h.setValue(ID.splines, params.spline)
      h.setValue(ID.fftSize, String(params.fftSize))
      h.setValue(ID.windowing, FILTER_WINDOWS.indexOf(params.window))
      showRange()
      redraw()
    },
    status: ctx.status,
  })
  redraw()
  return h
}
