// Stereo Field Rotate (rotate/500): the rotation graph over the selection, or over one loop. Points are in Cool Edit's
// units: x 0..1000 across the time, y 0..7200. y 3600 is no rotation, 7200 the range to the left, 0 to the right.
// The 555, 556, and 560 templates are the Multitrack versions of this dialog and aren't used here.

import {
  STEREO_FIELD_ROTATE_CENTER_Y,
  STEREO_FIELD_ROTATE_GRAPH_X_MAX,
  STEREO_FIELD_ROTATE_GRAPH_Y_MAX,
  STEREO_FIELD_ROTATE_RANGES,
  STEREO_FIELD_ROTATE_UNITS,
  stereoFieldRotateDefaults,
  type StereoFieldRotatePoint,
  type StereoFieldRotateSettings,
  type StereoFieldRotateUnit,
} from '../../domain/effects/stereo-field-rotate.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, parseNumber, selectionSeconds } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import type { EffectStep } from '../../domain/settings.ts'

const ID = {
  ok: 1,
  preview: 3,
  purchase: 4,
  help: 300,
  bypass: 1042,
  presets: 1024,
  graph: 308,
  spline: 112,
  invert: 113,
  flat: 3028,
  readout: 1017,
  range: 1043,
  loop: 1030,
  units: 1066,
  duration: 1027,
}

export const RANGE_LABELS: readonly string[] = STEREO_FIELD_ROTATE_RANGES.map((r) => `${r}-degree`)
export const UNIT_LABELS: readonly string[] = ['Period (sec)', 'Frequency (Hz)', 'Tempo (bpm)', 'Total Cycles']

/** What the Graph Duration box accepts in each unit, as Cool Edit checks it. */
const UNIT_LIMITS: Record<StereoFieldRotateUnit, { min: number; max: number }> = {
  seconds: { min: 0.01, max: 10_000_000 },
  hz: { min: 1e-7, max: 100 },
  bpm: { min: 6e-6, max: 6000 },
  cycles: { min: 0.01, max: 10_000_000 },
}

/** The rotation in degrees at graph y: minus the range at 0, none at 3600, the range at 7200. */
export const rotationDegrees = (y: number, range: number): number =>
  ((y - STEREO_FIELD_ROTATE_CENTER_Y) * range) / STEREO_FIELD_ROTATE_CENTER_Y

/** The readout text for a rotation in degrees. */
export function describeRotation(degrees: number): string {
  const v = Math.round(Math.abs(degrees))
  return v === 0 ? 'None' : `${v} deg ${degrees > 0 ? 'Left' : 'Right'}`
}

/** The number the Graph Duration box shows for a stored duration (seconds, or cycles for 'cycles'). */
export function durationText(duration: number, unit: StereoFieldRotateUnit): string {
  const shown = unit === 'hz' ? 1 / duration : unit === 'bpm' ? 60 / duration : duration
  return formatNumber(shown, 4)
}

/** The stored duration for what was typed in the Graph Duration box, kept to the unit's limits. Null if not a number. */
export function parseDuration(text: string, unit: StereoFieldRotateUnit): number | null {
  const v = parseNumber(text)
  if (v === null) return null
  const { min, max } = UNIT_LIMITS[unit]
  const typed = clamp(v, min, max)
  return unit === 'hz' ? 1 / typed : unit === 'bpm' ? 60 / typed : typed
}

/** The stored duration after the unit changes. Seconds and cycles convert through the selection length. */
export function convertDuration(
  duration: number,
  from: StereoFieldRotateUnit,
  to: StereoFieldRotateUnit,
  selectionS: number,
): number {
  if ((from === 'cycles') === (to === 'cycles')) return duration
  return selectionS / duration
}

/** The seconds one pass of the graph takes. */
export function graphSeconds(p: StereoFieldRotateSettings, selectionS: number): number {
  if (!p.loop) return selectionS
  return p.durationUnit === 'cycles' ? selectionS / p.duration : p.duration
}

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, STEREO_FIELD_ROTATE_GRAPH_X_MAX),
  y: clamp(Math.round(p.y), 0, STEREO_FIELD_ROTATE_GRAPH_Y_MAX),
})

/** The Flat button: no rotation across the graph. */
export const flatGraph = (): StereoFieldRotatePoint[] => [
  { x: 0, y: STEREO_FIELD_ROTATE_CENTER_Y },
  { x: STEREO_FIELD_ROTATE_GRAPH_X_MAX, y: STEREO_FIELD_ROTATE_CENTER_Y },
]

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export function moveGraphPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return moveEnvelopePoint(points, index, roundGraph(to), {
    xMin: 0,
    xMax: STEREO_FIELD_ROTATE_GRAPH_X_MAX,
    yMin: 0,
    yMax: STEREO_FIELD_ROTATE_GRAPH_Y_MAX,
  })
}

/** Adds a point between the end points. Returns index -1 when `at` is on or past an end. */
export function addGraphPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= points[0].x || q.x >= points[points.length - 1].x) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The end points stay. */
export function removeGraphPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** The curve the effect reads, as `count` graph (x, y) pairs across the graph. */
export function graphCurve(points: readonly Pt[], spline: boolean, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (STEREO_FIELD_ROTATE_GRAPH_X_MAX * i) / (count - 1)
    return { x, y: valueAtX({ points: [...points], spline }, x) }
  })
}

export const openRotate: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)
  const selS = selectionSeconds(ctx.selectionSamples, ctx.sampleRate)
  let params: StereoFieldRotateSettings = structuredClone(stereoFieldRotateDefaults)

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: STEREO_FIELD_ROTATE_GRAPH_X_MAX, scale: 'linear' },
          y: { min: 0, max: STEREO_FIELD_ROTATE_GRAPH_Y_MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, STEREO_FIELD_ROTATE_GRAPH_X_MAX, 10),
          yTicks: () => linearTicks(0, STEREO_FIELD_ROTATE_GRAPH_Y_MAX, 8),
          xLabel: (x) => formatNumber((x / STEREO_FIELD_ROTATE_GRAPH_X_MAX) * graphSeconds(params, selS), 2),
          yLabel: (y) => String(Math.round(rotationDegrees(y, params.rangeDegrees))),
          gutter: { bottom: 16 },
        })
      : null
  const redraw = () => graph?.draw({ curve: graphCurve(params.points, params.spline), points: params.points })
  const setPoints = (points: Pt[]) => {
    params = { ...params, points }
    redraw()
  }

  const showLoop = () => {
    h.setEnabled(ID.units, params.loop)
    h.setEnabled(ID.duration, params.loop)
    h.setValue(ID.duration, durationText(params.duration, params.durationUnit))
  }
  const showChoices = () => {
    h.setOptions(ID.range, RANGE_LABELS, STEREO_FIELD_ROTATE_RANGES.indexOf(params.rangeDegrees))
    h.setOptions(ID.units, UNIT_LABELS, STEREO_FIELD_ROTATE_UNITS.indexOf(params.durationUnit))
    showLoop()
  }
  const combo = (id: number) => {
    const el = h.control(id)
    return el instanceof HTMLSelectElement ? el.selectedIndex : -1
  }

  const bound: Bound[] = [
    bindCheck(
      h,
      ID.spline,
      () => params.spline,
      (v) => {
        params = { ...params, spline: v }
        redraw()
      },
    ),
    bindCheck(
      h,
      ID.invert,
      () => params.invert,
      (v) => {
        params = { ...params, invert: v }
      },
    ),
    bindCheck(
      h,
      ID.loop,
      () => params.loop,
      (v) => {
        params = { ...params, loop: v }
        showLoop()
        redraw()
      },
    ),
  ]
  h.onCommand(ID.range, () => {
    const range = STEREO_FIELD_ROTATE_RANGES[combo(ID.range)]
    if (range === undefined) return
    params = { ...params, rangeDegrees: range }
    redraw()
  })
  h.onCommand(ID.units, () => {
    const unit = STEREO_FIELD_ROTATE_UNITS[combo(ID.units)]
    if (unit === undefined || unit === params.durationUnit) return
    params = {
      ...params,
      duration: convertDuration(params.duration, params.durationUnit, unit, selS),
      durationUnit: unit,
    }
    showLoop()
    redraw()
  })
  h.onCommand(ID.duration, (text) => {
    const d = parseDuration(String(text), params.durationUnit)
    if (d === null) return
    params = { ...params, duration: d }
    redraw()
  })
  h.control(ID.duration)?.addEventListener('blur', showLoop)
  h.onCommand(ID.flat, () => setPoints(flatGraph()))

  graph?.interact({
    points: () => params.points,
    move(index, to) {
      const r = moveGraphPoint(params.points, index, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addGraphPoint(params.points, at)
      setPoints(r.points)
      return r.index
    },
    remove(index) {
      setPoints(removeGraphPoint(params.points, index))
    },
    hover(at) {
      const sec = at ? (at.x / STEREO_FIELD_ROTATE_GRAPH_X_MAX) * graphSeconds(params, selS) : 0
      const text = at
        ? `${formatNumber(sec, 3)} s, ${describeRotation(rotationDegrees(at.y, params.rangeDegrees))}`
        : ''
      setLabel(h, ID.readout, text)
    },
  })

  const steps = (): readonly EffectStep[] => [{ effect: 'stereo-field-rotate', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Stereo Field Rotate')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'stereo-field-rotate',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      for (const b of bound) b.refresh()
      showChoices()
      redraw()
    },
    status: ctx.status,
  })
  showChoices()
  redraw()
  return h
}
