// Create Envelope (envelope/500): a gain curve drawn over the selection. The graph's top is the Amplification.
// Points are in Cool Edit's units: x 0..1000 across the selection, y 0..100 % of the top.

import {
  ENVELOPE_GRAPH_X_MAX,
  ENVELOPE_GRAPH_Y_MAX,
  envelopeDefaults,
  type EnvelopeSettings,
} from '../../domain/effects/envelope.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import type { EffectStep } from '../../domain/settings.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  bypass: 1025,
  graph: 308,
  presets: 1024,
  splines: 111,
  flat: 3028,
  readout: 1017,
  amplification: 100,
}

/** The graph's top, in percent. 100 % leaves the level unchanged where the curve is at the top. */
export const AMPLIFICATION: ValueSpec = { min: 1, max: 1000, decimals: 0 }

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, ENVELOPE_GRAPH_X_MAX),
  y: clamp(Math.round(p.y), 0, ENVELOPE_GRAPH_Y_MAX),
})

/** The Flat button: two points at the top, so the signal is left unchanged at 100 %. Keeps the other settings. */
export function flatEnvelope(p: EnvelopeSettings): EnvelopeSettings {
  return {
    ...p,
    points: [
      { x: 0, y: ENVELOPE_GRAPH_Y_MAX },
      { x: ENVELOPE_GRAPH_X_MAX, y: ENVELOPE_GRAPH_Y_MAX },
    ],
  }
}

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export function moveEnvelopeGraphPoint(
  p: EnvelopeSettings,
  index: number,
  to: Pt,
): { params: EnvelopeSettings; index: number } {
  const r = moveEnvelopePoint(p.points, index, roundGraph(to), {
    xMin: 0,
    xMax: ENVELOPE_GRAPH_X_MAX,
    yMin: 0,
    yMax: ENVELOPE_GRAPH_Y_MAX,
  })
  return { params: { ...p, points: r.points }, index: r.index }
}

/** Adds a point between the end points. Returns index -1 when `at` is on or past an end. */
export function addEnvelopeGraphPoint(p: EnvelopeSettings, at: Pt): { params: EnvelopeSettings; index: number } {
  const q = roundGraph(at)
  if (q.x <= p.points[0].x || q.x >= p.points[p.points.length - 1].x) return { params: p, index: -1 }
  const r = insertPoint(p.points, q)
  return { params: { ...p, points: r.points }, index: r.index }
}

/** Drops an inner point. The end points stay. */
export function removeEnvelopeGraphPoint(p: EnvelopeSettings, index: number): EnvelopeSettings {
  if (index <= 0 || index >= p.points.length - 1) return p
  return { ...p, points: removePoint(p.points, index) }
}

/** The curve the effect applies, as `count` graph (x, y) pairs across the graph. */
export function envelopeCurve(p: EnvelopeSettings, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (ENVELOPE_GRAPH_X_MAX * i) / (count - 1)
    return { x, y: valueAtX(p, x) }
  })
}

/** The readout under the mouse: time into the selection, and the level in % of the original. */
export function envelopeReadout(p: EnvelopeSettings, durationSec: number, at: Pt | null): string {
  if (!at) return ''
  const sec = (at.x / ENVELOPE_GRAPH_X_MAX) * durationSec
  return `${formatNumber(sec, 3)} s, ${formatNumber(at.y * p.amplification, 1)} %`
}

export const openEnvelope: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  const duration = ctx.selectionSamples > 0 ? ctx.selectionSamples / ctx.sampleRate : 1
  let params: EnvelopeSettings = structuredClone(envelopeDefaults)

  const options = () => ({
    x: { min: 0, max: ENVELOPE_GRAPH_X_MAX, scale: 'linear' as const },
    y: { min: 0, max: ENVELOPE_GRAPH_Y_MAX, scale: 'linear' as const },
    xTicks: () => linearTicks(0, ENVELOPE_GRAPH_X_MAX, 10),
    yTicks: () => linearTicks(0, ENVELOPE_GRAPH_Y_MAX, 10),
    xLabel: (x: number) => formatNumber((x / ENVELOPE_GRAPH_X_MAX) * duration, 2),
    yLabel: (y: number) => String(Math.round(y * params.amplification)),
  })
  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, { ...options(), gutter: { right: 30, bottom: 16 } })
      : null
  const redraw = () => {
    if (!graph) return
    graph.configure(options())
    graph.draw({ curve: envelopeCurve(params), points: params.points })
  }

  const bound: Bound[] = [
    bindNumber(
      h,
      ID.amplification,
      AMPLIFICATION,
      () => params.amplification * 100,
      (v) => {
        params = { ...params, amplification: v / 100 }
        redraw()
      },
    ),
    bindCheck(
      h,
      ID.splines,
      () => params.spline,
      (v) => {
        params = { ...params, spline: v }
        redraw()
      },
    ),
  ]
  h.onCommand(ID.flat, () => {
    params = flatEnvelope(params)
    redraw()
  })
  graph?.interact({
    points: () => params.points,
    move(i, to) {
      const r = moveEnvelopeGraphPoint(params, i, to)
      params = r.params
      redraw()
      return r.index
    },
    add(at) {
      const r = addEnvelopeGraphPoint(params, at)
      params = r.params
      redraw()
      return r.index
    },
    remove(i) {
      params = removeEnvelopeGraphPoint(params, i)
      redraw()
    },
    hover(at) {
      setLabel(h, ID.readout, envelopeReadout(params, duration, at))
    },
  })

  const steps = (): readonly EffectStep[] => [{ effect: 'envelope', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Envelope')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'envelope',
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
