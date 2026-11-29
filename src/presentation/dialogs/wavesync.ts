// Brainwave Synchronizer (wavesync/500): the graph over the selection blends the Low settings (y 0) into the High
// ones (y 100). Points are in Cool Edit's units: x 0..1000 across the selection, y 0..100. Cool Edit hides Musical
// Source, and Cool Edit never reads it, so it stays hidden. The template has no Preview, Bypass or Presets box. As in
// Cool Edit, each run starts at the sine phase the last one ended on, kept for the session.

import {
  BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX as X_MAX,
  BRAINWAVE_SYNCHRONIZER_GRAPH_Y_MAX as Y_MAX,
  BRAINWAVE_SYNCHRONIZER_LIMITS as LIMITS,
  brainwaveSynchronizerDefaults,
  brainwaveSynchronizerEndPhase,
  type BrainwaveSynchronizerPoint,
  type BrainwaveSynchronizerSettings,
} from '../../domain/effects/brainwave-synchronizer.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindSlider, setLabel } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  bypass: 1042,
  graph: 308,
  smooth: 1087,
  spline: 111,
  flat: 1028,
  readout: 1017,
  musical: 253,
  low: {
    frequency: 203,
    frequencyEdit: 205,
    pattern: 207,
    intensity: 115,
    intensityEdit: 116,
    centering: 210,
    centeringEdit: 211,
  },
  high: {
    frequency: 112,
    frequencyEdit: 106,
    pattern: 126,
    intensity: 113,
    intensityEdit: 114,
    centering: 201,
    centeringEdit: 206,
  },
}

/** The frequency scroll bars run 1..3000 in steps of 0.01 Hz. */
export const FREQUENCY_HZ: ValueSpec = { ...LIMITS.frequencyHz, decimals: 2, slider: { min: 1, max: 3000 } }
export const INTENSITY: ValueSpec = { ...LIMITS.intensity, decimals: 0 }
export const CENTERING: ValueSpec = { ...LIMITS.centering, decimals: 0 }

/** Where each band starts, from low to high. */
const BANDS: readonly (readonly [number, string])[] = [
  [1, 'Low Delta'],
  [3, 'Delta'],
  [4, 'High Delta'],
  [4.5, 'Theta/Delta'],
  [5.5, 'Low Theta'],
  [7.5, 'Theta'],
  [8, 'High Theta'],
  [8.5, 'Alpha/Theta'],
  [9.5, 'Low Alpha'],
  [11.5, 'Alpha'],
  [12.5, 'High Alpha'],
  [13.5, 'Beta/Alpha'],
  [15, 'Low Beta'],
  [22, 'Beta'],
  [30, 'High Beta'],
]

/** The brainwave band a frequency falls in, such as "Theta". */
export function brainwaveName(hz: number): string {
  return BANDS.find(([top]) => hz < top)?.[1] ?? 'Gamma'
}

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, X_MAX),
  y: clamp(Math.round(p.y), 0, Y_MAX),
})

/** The Flat button: two points at the middle. */
export const flatSync = (): BrainwaveSynchronizerPoint[] => [
  { x: 0, y: Y_MAX / 2 },
  { x: X_MAX, y: Y_MAX / 2 },
]

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export const moveSyncPoint = (points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } =>
  moveEnvelopePoint(points, index, roundGraph(to), { xMin: 0, xMax: X_MAX, yMin: 0, yMax: Y_MAX })

/** Adds a point between the end points. Returns index -1 when `at` is on or past an end. */
export function addSyncPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= points[0].x || q.x >= points[points.length - 1].x) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The end points stay. */
export function removeSyncPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** The curve the effect reads, as `count` graph (x, y) pairs across the graph. */
export function syncCurve(points: readonly Pt[], spline: boolean, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (X_MAX * i) / (count - 1)
    return { x, y: valueAtX({ points: [...points], spline }, x) }
  })
}

/** The chain OK and Preview run, starting at `startPhase` in radians. */
export const syncSteps = (p: BrainwaveSynchronizerSettings, startPhase: number): EffectStep[] => [
  { effect: 'brainwave-synchronizer', params: { ...structuredClone(p), startPhase } },
]

/** The phase the last run ended on. Cool Edit keeps it until the program closes, and doesn't save it in presets. */
let lastPhase = 0

type Side = 'low' | 'high'

export const openBrainwave: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })
  h.setVisible(ID.musical, false)
  const duration = ctx.selectionSamples > 0 && ctx.sampleRate > 0 ? ctx.selectionSamples / ctx.sampleRate : 1
  let params: BrainwaveSynchronizerSettings = structuredClone(brainwaveSynchronizerDefaults)

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: X_MAX, scale: 'linear' },
          y: { min: 0, max: Y_MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, X_MAX, 10),
          yTicks: () => [],
          xLabel: (x) => formatNumber((x / X_MAX) * duration, 2),
          gutter: { bottom: 14 },
        })
      : null
  const redraw = () => graph?.draw({ curve: syncCurve(params.points, params.spline), points: params.points })
  const setPoints = (points: Pt[]) => {
    params = { ...params, points }
    redraw()
  }

  const side = (key: Side) => {
    const ids = ID[key]
    const f = key === 'low' ? 'lowFrequencyHz' : 'highFrequencyHz'
    const i = key === 'low' ? 'lowIntensity' : 'highIntensity'
    const c = key === 'low' ? 'lowCentering' : 'highCentering'
    const name = () => setLabel(h, ids.pattern, brainwaveName(params[f]))
    bindSlider(
      h,
      ids.frequency,
      ids.frequencyEdit,
      FREQUENCY_HZ,
      () => params[f],
      (v) => {
        params = { ...params, [f]: v }
        name()
      },
    )
    bindSlider(
      h,
      ids.intensity,
      ids.intensityEdit,
      INTENSITY,
      () => params[i],
      (v) => (params = { ...params, [i]: v }),
    )
    bindSlider(
      h,
      ids.centering,
      ids.centeringEdit,
      CENTERING,
      () => params[c],
      (v) => (params = { ...params, [c]: v }),
    )
    name()
  }
  side('low')
  side('high')

  bindCheck(
    h,
    ID.smooth,
    () => params.smoothWaves,
    (v) => (params = { ...params, smoothWaves: v }),
  )
  bindCheck(
    h,
    ID.spline,
    () => params.spline,
    (v) => {
      params = { ...params, spline: v }
      redraw()
    },
  )
  h.onCommand(ID.flat, () => setPoints(flatSync()))

  graph?.interact({
    points: () => params.points,
    move(index, to) {
      const r = moveSyncPoint(params.points, index, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addSyncPoint(params.points, at)
      setPoints(r.points)
      return r.index
    },
    remove(index) {
      setPoints(removeSyncPoint(params.points, index))
    },
    hover(at) {
      setLabel(h, ID.readout, at ? `${formatNumber((at.x / X_MAX) * duration, 3)} s, ${Math.round(at.y)} %` : '')
    },
  })

  const steps = (): readonly EffectStep[] => syncSteps(params, lastPhase)
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    lastPhase = brainwaveSynchronizerEndPhase(params, ctx.sampleRate, ctx.channels, ctx.selectionSamples, lastPhase)
    h.close('close')
    ctx.run(chain, 'Brainwave Synchronizer')
  })

  setLabel(h, ID.readout, '')
  redraw()
  return h
}
