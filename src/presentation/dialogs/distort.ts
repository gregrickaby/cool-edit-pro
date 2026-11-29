// Distortion (distortion/500): a transfer graph for positive samples and one for negative samples, on the Positive
// and Negative tabs. Both axes run 0..4096, from -60 dB to 0 dB. With Symmetric on, the tabs read "(Symmetric)" and
// are disabled, and the positive graph shapes both halves. Symmetric shows on the Positive tab and Copy from Positive
// on the Negative tab, as in Cool Edit. distortion/555 is the Multitrack rack layout and isn't shown.

import {
  DISTORTION_GRAPH_MAX as MAX,
  distortionDefaults,
  type DistortionPoint,
  type DistortionSettings,
} from '../../domain/effects/distortion.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { mountPresetBox, setLabel } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  symmetric: 111,
  copy: 1029,
  graph: 1023,
  spline: 1030,
  readout: 1024,
  presets: 1032,
  bypass: 1033,
}

const RANGE_DB = 60

/** The tab labels: Positive and Negative, or "(Symmetric)" on both while Symmetric is on. */
export const tabLabels = (symmetric: boolean): [string, string] =>
  symmetric ? ['(Symmetric)', '(Symmetric)'] : ['Positive', 'Negative']

/** A graph unit as dB: 0 is -60 dB, 4096 is 0 dB. */
export const graphDb = (v: number): number => (v * RANGE_DB) / MAX - RANGE_DB

/** The graph units of each 10 dB step from -60 to 0 dB. */
export const dbTicks = (): number[] => Array.from({ length: 7 }, (_, i) => (i * 10 * MAX) / RANGE_DB)

/** The hover readout for a point on the graph. */
export const readoutText = (at: Pt): string =>
  `Input Sample ${graphDb(clamp(at.x, 0, MAX)).toFixed(1)} dB, ` +
  `Output Sample ${graphDb(clamp(at.y, 0, MAX)).toFixed(1)} dB`

const roundGraph = (p: Pt): Pt => ({ x: clamp(Math.round(p.x), 0, MAX), y: clamp(Math.round(p.y), 0, MAX) })

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export const moveDistortionPoint = (points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } =>
  moveEnvelopePoint(points, index, roundGraph(to), { xMin: 0, xMax: MAX, yMin: 0, yMax: MAX })

/** Adds a point between the end points. Returns index -1 when `at` is on or past an end. */
export function addDistortionPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= points[0].x || q.x >= points[points.length - 1].x) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The end points stay. */
export function removeDistortionPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** The curve the effect reads, as `count` graph (x, y) pairs across the graph. */
export function distortionCurve(points: readonly Pt[], spline: boolean, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (MAX * i) / (count - 1)
    return { x, y: valueAtX({ points: [...points], spline }, x) }
  })
}

/** Copy from Positive: the negative graph and its Splines box take the positive ones. */
export const copyFromPositive = (p: DistortionSettings): DistortionSettings => ({
  ...p,
  negative: p.positive.map((q) => ({ ...q })),
  negativeSpline: p.positiveSpline,
})

/** The graph a tab shows: the negative graph only on tab 1 with Symmetric off. */
export const shownGraph = (symmetric: boolean, tab: number): 'positive' | 'negative' =>
  !symmetric && tab === 1 ? 'negative' : 'positive'

/** The chain OK and Preview run. */
export const distortionSteps = (p: DistortionSettings): EffectStep[] => [
  { effect: 'distortion', params: structuredClone(p) },
]

export const openDistort: EffectDialogOpener = (ctx) => {
  const key = ctx.keys.find((k) => k.endsWith('/500')) ?? ctx.key
  const h = openDialog(key, {
    tabs: [
      { label: 'Positive', ids: [] },
      { label: 'Negative', ids: [] },
    ],
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  let params: DistortionSettings = structuredClone(distortionDefaults)
  const tabButtons = [...h.root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const which = () => shownGraph(params.symmetric, h.tab)
  const splineKey = () => (which() === 'positive' ? 'positiveSpline' : 'negativeSpline')

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: MAX, scale: 'linear' },
          y: { min: 0, max: MAX, scale: 'linear' },
          xTicks: dbTicks,
          yTicks: dbTicks,
          xLabel: (x) => formatNumber(graphDb(x), 0),
          yLabel: (y) => formatNumber(graphDb(y), 0),
          gutter: { bottom: 14 },
        })
      : null

  const redraw = () => {
    const points = params[which()]
    graph?.draw({ curve: distortionCurve(points, params[splineKey()]), points })
  }
  const showAll = () => {
    if (params.symmetric && h.tab !== 0) h.selectTab(0)
    const labels = tabLabels(params.symmetric)
    tabButtons.forEach((b, i) => {
      b.textContent = labels[i]
      b.disabled = params.symmetric
    })
    const negativeTab = which() === 'negative'
    h.setVisible(ID.symmetric, !negativeTab)
    h.setVisible(ID.copy, negativeTab)
    h.setValue(ID.symmetric, params.symmetric)
    h.setValue(ID.spline, params[splineKey()])
    redraw()
  }
  const setPoints = (points: DistortionPoint[]) => {
    params = { ...params, [which()]: points }
    redraw()
  }

  h.onTabChange(() => showAll())
  h.onCommand(ID.symmetric, (v) => {
    params = { ...params, symmetric: v === true }
    showAll()
  })
  h.onCommand(ID.spline, (v) => {
    params = { ...params, [splineKey()]: v === true }
    redraw()
  })
  h.onCommand(ID.copy, () => {
    params = copyFromPositive(params)
    showAll()
  })

  graph?.interact({
    points: () => params[which()],
    move(index, to) {
      const r = moveDistortionPoint(params[which()], index, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addDistortionPoint(params[which()], at)
      setPoints(r.points)
      return r.index
    },
    remove(index) {
      setPoints(removeDistortionPoint(params[which()], index))
    },
    hover(at) {
      setLabel(h, ID.readout, at ? readoutText(at) : '')
    },
  })

  const steps = (): readonly EffectStep[] => distortionSteps(params)
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Distortion')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'distortion',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      showAll()
    },
    status: ctx.status,
  })
  setLabel(h, ID.readout, '')
  showAll()
  return h
}
