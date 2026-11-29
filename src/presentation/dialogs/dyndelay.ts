// Dynamic Delay (dyndelay/500): a delay graph and a feedback graph over the selection, or over one loop, with a
// delayed-to-original mix and a stereo offset. Both graphs are in Cool Edit's units, x 0..10000 and y 0..10000.
// Templates 555 and 556 are the Multitrack layouts and aren't used here. The flanger and Multitrack controls in this
// template are hidden in Cool Edit and stay hidden.

import {
  dynamicDelayDefaults,
  type DynamicDelayPoint,
  type DynamicDelaySettings,
} from '../../domain/effects/dynamic-delay.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, parseNumber, selectionSeconds, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import type { EffectStep } from '../../domain/settings.ts'

const GRAPH_MAX = 10000
/** The delay graph's top never goes past 50 ms. */
const TOP_MS_CAP = 50
export const DELAY_FLAT_Y = 4414
export const FEEDBACK_FLAT_Y = 5000
/** The Mixing scroll bar runs 0..100 in steps of 1. */
export const MIX_PERCENT: ValueSpec = { min: 0, max: 100, decimals: 0 }
/** Cool Edit doesn't limit the Stereo Curve Delay box. This matches the preset validator's ±1000 ms. */
export const STEREO_MS: ValueSpec = { min: -1000, max: 1000, decimals: 3 }

/** The delay in ms at a graph y: 2 samples at y 0, rising on a log scale to the top ms (capped at 50) at y 10000. */
export function delayMsAt(y: number, maxDelayMs: number, sampleRate: number): number {
  const topSamples = (sampleRate * Math.min(maxDelayMs, TOP_MS_CAP)) / 1000
  const samples = 2 * (topSamples / 2) ** (y / GRAPH_MAX)
  return (samples * 1000) / sampleRate
}

/** The graph y of a delay in ms, the inverse of `delayMsAt`. */
export function delayYForMs(ms: number, maxDelayMs: number, sampleRate: number): number {
  const topSamples = (sampleRate * Math.min(maxDelayMs, TOP_MS_CAP)) / 1000
  const samples = (ms * sampleRate) / 1000
  return (GRAPH_MAX * Math.log(samples / 2)) / Math.log(topSamples / 2)
}

/** Grid lines of the delay graph at 1, 2 and 5 times each power of ten ms, as graph y. */
export function delayTickYs(maxDelayMs: number, sampleRate: number): { y: number; ms: number }[] {
  const lo = delayMsAt(0, maxDelayMs, sampleRate)
  const hi = delayMsAt(GRAPH_MAX, maxDelayMs, sampleRate)
  const out: { y: number; ms: number }[] = []
  for (let p = Math.floor(Math.log10(lo)); p <= Math.ceil(Math.log10(hi)); p++) {
    for (const m of [1, 2, 5]) {
      const ms = Number((m * 10 ** p).toPrecision(6))
      if (ms >= lo && ms <= hi) out.push({ ms, y: delayYForMs(ms, maxDelayMs, sampleRate) })
    }
  }
  return out
}

/** The feedback share in percent at a graph y. */
export const feedbackPercentAt = (y: number): number => y / 100

/** The "Original" and "Delayed" captions for a mix value. */
export function mixShares(mixPercent: number): { original: string; delayed: string } {
  return { original: `${formatNumber(100 - mixPercent, 0)} %`, delayed: `${formatNumber(mixPercent, 0)} %` }
}

/** The Period box: seconds per loop. Null when the frequency is 0. */
export const loopPeriod = (hz: number): number | null => (hz > 0 ? 1 / hz : null)
/** The Total Cycles box: loops across the selection. */
export const loopCycles = (hz: number, selectionS: number): number => hz * selectionS
/** The frequency for a typed period, or null if it isn't above 0. */
export const hzFromPeriod = (period: number): number | null => (period > 0 ? 1 / period : null)
/** The frequency for a typed cycle count, or null if either number isn't above 0. */
export const hzFromCycles = (cycles: number, selectionS: number): number | null =>
  cycles > 0 && selectionS > 0 ? cycles / selectionS : null

/** The seconds the graphs span: the selection, or one period when looping. */
export function graphSeconds(loop: boolean, hz: number, selectionS: number): number {
  return loop && hz > 0 ? 1 / hz : selectionS
}

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, GRAPH_MAX),
  y: clamp(Math.round(p.y), 0, GRAPH_MAX),
})

/** A Flat button's graph: one level across the time. */
export const flatGraph = (y: number): DynamicDelayPoint[] => [
  { x: 0, y },
  { x: GRAPH_MAX, y },
]

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export function moveGraphPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return moveEnvelopePoint(points, index, roundGraph(to), { xMin: 0, xMax: GRAPH_MAX, yMin: 0, yMax: GRAPH_MAX })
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

function graphCurve(points: readonly Pt[], spline: boolean, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (GRAPH_MAX * i) / (count - 1)
    return { x, y: valueAtX({ points: [...points], spline }, x) }
  })
}

const ID = {
  ok: 1,
  preview: 1024,
  help: 300,
  bypass: 1027,
  presets: 1026,
  mix: 223,
  original: 231,
  delayed: 237,
  invert: 125,
  loop: 1030,
  frequency: 251,
  period: 252,
  cycles: 250,
  stereo: 112,
}

const GRAPHS = [
  {
    canvas: 1028,
    flat: 1037,
    spline: 113,
    readout: 1017,
    flatY: DELAY_FLAT_Y,
    points: 'delayPoints',
    splineKey: 'delaySpline',
  },
  {
    canvas: 1029,
    flat: 1038,
    spline: 114,
    readout: 1018,
    flatY: FEEDBACK_FLAT_Y,
    points: 'feedbackPoints',
    splineKey: 'feedbackSpline',
  },
] as const

export const openDyndelay: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  const selS = selectionSeconds(ctx.selectionSamples, ctx.sampleRate)
  const rate = ctx.sampleRate
  let params: DynamicDelaySettings = structuredClone(dynamicDelayDefaults)
  const seconds = () => graphSeconds(params.loop, params.loopHz, selS)
  const timeAt = (x: number) => (x / GRAPH_MAX) * seconds()

  const patch = (p: Partial<DynamicDelaySettings>) => {
    params = { ...params, ...p }
  }
  const bound: Bound[] = []
  const redraws: (() => void)[] = []
  const redrawAll = () => {
    for (const r of redraws) r()
  }

  for (const g of GRAPHS) {
    const isDelay = g.points === 'delayPoints'
    const canvas = h.control(g.canvas)
    const graph =
      canvas instanceof HTMLCanvasElement
        ? new GraphCanvas(canvas, {
            x: { min: 0, max: GRAPH_MAX, scale: 'linear' },
            y: { min: 0, max: GRAPH_MAX, scale: 'linear' },
            xTicks: () => linearTicks(0, GRAPH_MAX, 10),
            yTicks: () =>
              isDelay ? delayTickYs(params.maxDelayMs, rate).map((t) => t.y) : linearTicks(0, GRAPH_MAX, 5),
            xLabel: (x) => formatNumber(timeAt(x), 2),
            yLabel: (y) =>
              isDelay ? formatNumber(delayMsAt(y, params.maxDelayMs, rate), 2) : formatNumber(feedbackPercentAt(y), 0),
            gutter: { right: 26, bottom: 16 },
          })
        : null
    const redraw = () =>
      graph?.draw({ curve: graphCurve(params[g.points], params[g.splineKey]), points: params[g.points] })
    redraws.push(redraw)
    const setPoints = (points: Pt[]) => {
      patch({ [g.points]: points })
      redraw()
    }
    bound.push(
      bindCheck(
        h,
        g.spline,
        () => params[g.splineKey],
        (v) => {
          patch({ [g.splineKey]: v })
          redraw()
        },
      ),
    )
    h.onCommand(g.flat, () => setPoints(flatGraph(g.flatY)))
    graph?.interact({
      points: () => params[g.points],
      move(i, to) {
        const r = moveGraphPoint(params[g.points], i, to)
        setPoints(r.points)
        return r.index
      },
      add(at) {
        const r = addGraphPoint(params[g.points], at)
        setPoints(r.points)
        return r.index
      },
      remove(i) {
        setPoints(removeGraphPoint(params[g.points], i))
      },
      hover(at) {
        if (!at) return setLabel(h, g.readout, '')
        const value = isDelay
          ? `${formatNumber(delayMsAt(at.y, params.maxDelayMs, rate), 2)} ms`
          : `${formatNumber(feedbackPercentAt(at.y), 1)} %`
        setLabel(h, g.readout, `${formatNumber(timeAt(at.x), 3)} s, ${value}`)
      },
    })
  }

  const showMix = () => {
    const m = mixShares(params.mixPercent)
    setLabel(h, ID.original, m.original)
    setLabel(h, ID.delayed, m.delayed)
    h.setValue(ID.mix, valueToSlider(params.mixPercent, MIX_PERCENT))
  }
  h.onCommand(ID.mix, (pos) => {
    params = { ...params, mixPercent: sliderToValue(Number(pos), MIX_PERCENT) }
    showMix()
  })
  bound.push(
    { refresh: showMix },
    bindCheck(
      h,
      ID.invert,
      () => params.invert,
      (v) => {
        params = { ...params, invert: v }
      },
    ),
    bindNumber(
      h,
      ID.stereo,
      STEREO_MS,
      () => params.stereoOffsetMs,
      (v) => {
        params = { ...params, stereoOffsetMs: v }
      },
    ),
  )
  if (ctx.channels < 2) h.setEnabled(ID.stereo, false)

  const loopIds = [ID.frequency, ID.period, ID.cycles]
  const showLoop = (except?: number) => {
    const period = loopPeriod(params.loopHz)
    const text: Record<number, string> = {
      [ID.frequency]: formatNumber(params.loopHz, 4),
      [ID.period]: period === null ? '' : formatNumber(period, 3),
      [ID.cycles]: formatNumber(loopCycles(params.loopHz, selS), 3),
    }
    for (const id of loopIds) {
      h.setEnabled(id, params.loop)
      if (id !== except) h.setValue(id, text[id])
    }
  }
  const fromText: Record<number, (v: number) => number | null> = {
    [ID.frequency]: (v) => (v >= 0 ? v : null),
    [ID.period]: hzFromPeriod,
    [ID.cycles]: (v) => hzFromCycles(v, selS),
  }
  for (const id of loopIds) {
    h.onCommand(id, (text) => {
      const v = parseNumber(String(text))
      const hz = v === null ? null : fromText[id](v)
      if (hz === null) return
      params = { ...params, loopHz: hz }
      showLoop(id)
      redrawAll()
    })
    h.control(id)?.addEventListener('blur', () => showLoop())
  }
  bound.push(
    bindCheck(
      h,
      ID.loop,
      () => params.loop,
      (v) => {
        params = { ...params, loop: v }
        showLoop()
        redrawAll()
      },
    ),
    { refresh: () => showLoop() },
  )
  h.setValue(ID.bypass, false)

  const steps = (): readonly EffectStep[] => [{ effect: 'dynamic-delay', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Dynamic Delay')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'dynamic-delay',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      for (const b of bound) b.refresh()
      redrawAll()
    },
    status: ctx.status,
  })
  showMix()
  showLoop()
  redrawAll()
  return h
}
