// Pan / Expand (pan/500): the Center Channel Pan and Stereo Expand graphs over the selection. Points are in Cool
// Edit's units: x 0..1000 across the selection, y 0..10000. Pan y 0 is right, 5000 center, 10000 left. Expand y 0 is
// mono, 3334 the original width, 10000 three times it.
// Loop Graph, Graph Duration and Expander Range are for the Multitrack View, so they stay off here.
// The pan/555, pan/556 and pan/560 templates are the Multitrack rack and automation layouts, so they aren't used.

import {
  PAN_EXPAND_GRAPH_X_MAX,
  PAN_EXPAND_GRAPH_Y_MAX,
  panExpandDefaults,
  type PanExpandPoint,
  type PanExpandSettings,
} from '../../domain/effects/pan-expand.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, lock, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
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
  panGraph: 308,
  panSplines: 112,
  panFlat: 3028,
  panReadout: 1017,
  expandGraph: 309,
  expandSplines: 113,
  expandFlat: 3029,
  expandReadout: 1018,
  loop: 1030,
  duration: 1027,
  expanderRange: 1025,
  expanderHz: 111,
}

/** Pan y of the center. */
export const PAN_CENTER_Y = 5000
/** Expand y of the original width. */
export const EXPAND_NORMAL_Y = 3334

/** Pan as a percent: -100 is hard left, 0 center, 100 hard right. */
export const panPercent = (y: number): number => ((PAN_CENTER_Y - y) * 100) / PAN_CENTER_Y
/** Expand as a percent of the original width: 0 is mono, 300 the widest. */
export const expandPercent = (y: number): number => (y * 300) / PAN_EXPAND_GRAPH_Y_MAX

/** The readout text for a pan value in percent. */
export function describePan(percent: number): string {
  const v = Math.round(Math.abs(percent))
  return v === 0 ? 'Center' : `${percent < 0 ? 'Left' : 'Right'} ${v} %`
}

/** The readout text for an expand value in percent. */
export function describeExpand(percent: number): string {
  const v = Math.round(percent)
  if (v === 0) return 'Mono'
  if (v === 100) return 'Normal'
  return `${v < 100 ? 'Narrow' : 'Expanded'} ${v} %`
}

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, PAN_EXPAND_GRAPH_X_MAX),
  y: clamp(Math.round(p.y), 0, PAN_EXPAND_GRAPH_Y_MAX),
})

/** The Flat button: two points at `y` across the graph. */
export const flatGraph = (y: number): PanExpandPoint[] => [
  { x: 0, y },
  { x: PAN_EXPAND_GRAPH_X_MAX, y },
]

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export function moveGraphPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return moveEnvelopePoint(points, index, roundGraph(to), {
    xMin: 0,
    xMax: PAN_EXPAND_GRAPH_X_MAX,
    yMin: 0,
    yMax: PAN_EXPAND_GRAPH_Y_MAX,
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
    const x = (PAN_EXPAND_GRAPH_X_MAX * i) / (count - 1)
    return { x, y: valueAtX({ points: [...points], spline }, x) }
  })
}

type GraphKey = 'pan' | 'expand'
type SplineKey = 'panSpline' | 'expandSpline'

interface GraphPart {
  key: GraphKey
  spline: SplineKey
  canvasId: number
  splinesId: number
  flatId: number
  flatY: number
  readoutId: number
  yLabel: (y: number) => string
  describe: (y: number) => string
}

const PARTS: readonly GraphPart[] = [
  {
    key: 'pan',
    spline: 'panSpline',
    canvasId: ID.panGraph,
    splinesId: ID.panSplines,
    flatId: ID.panFlat,
    flatY: PAN_CENTER_Y,
    readoutId: ID.panReadout,
    yLabel: (y) => String(Math.round(panPercent(y))),
    describe: (y) => describePan(panPercent(y)),
  },
  {
    key: 'expand',
    spline: 'expandSpline',
    canvasId: ID.expandGraph,
    splinesId: ID.expandSplines,
    flatId: ID.expandFlat,
    flatY: EXPAND_NORMAL_Y,
    readoutId: ID.expandReadout,
    yLabel: (y) => String(Math.round(expandPercent(y))),
    describe: (y) => describeExpand(expandPercent(y)),
  },
]

export const openPanExpand: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)
  lock(h, [ID.loop, ID.duration, ID.expanderRange, ID.expanderHz])
  const duration = ctx.selectionSamples > 0 ? ctx.selectionSamples / ctx.sampleRate : 1
  let params: PanExpandSettings = structuredClone(panExpandDefaults)

  const graphs = PARTS.map((part) => {
    const canvas = h.control(part.canvasId)
    return canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: PAN_EXPAND_GRAPH_X_MAX, scale: 'linear' },
          y: { min: 0, max: PAN_EXPAND_GRAPH_Y_MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, PAN_EXPAND_GRAPH_X_MAX, 10),
          yTicks: () => linearTicks(0, PAN_EXPAND_GRAPH_Y_MAX, 4),
          xLabel: (x) => formatNumber((x / PAN_EXPAND_GRAPH_X_MAX) * duration, 2),
          yLabel: part.yLabel,
          gutter: { bottom: 16 },
        })
      : null
  })
  const redraw = () => {
    PARTS.forEach((part, i) => {
      graphs[i]?.draw({ curve: graphCurve(params[part.key], params[part.spline]), points: params[part.key] })
    })
  }

  const bound: Bound[] = []
  PARTS.forEach((part, i) => {
    const set = (points: Pt[]) => {
      params = { ...params, [part.key]: points }
      redraw()
    }
    graphs[i]?.interact({
      points: () => params[part.key],
      move(index, to) {
        const r = moveGraphPoint(params[part.key], index, to)
        set(r.points)
        return r.index
      },
      add(at) {
        const r = addGraphPoint(params[part.key], at)
        set(r.points)
        return r.index
      },
      remove(index) {
        set(removeGraphPoint(params[part.key], index))
      },
      hover(at) {
        const sec = at ? (at.x / PAN_EXPAND_GRAPH_X_MAX) * duration : 0
        setLabel(h, part.readoutId, at ? `${formatNumber(sec, 3)} s, ${part.describe(at.y)}` : '')
      },
    })
    h.onCommand(part.flatId, () => set(flatGraph(part.flatY)))
    bound.push(
      bindCheck(
        h,
        part.splinesId,
        () => params[part.spline],
        (v) => {
          params = { ...params, [part.spline]: v }
          redraw()
        },
      ),
    )
  })

  const steps = (): readonly EffectStep[] => [{ effect: 'pan-expand', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Pan/Expand')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'pan-expand',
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
  redraw()
  return h
}
