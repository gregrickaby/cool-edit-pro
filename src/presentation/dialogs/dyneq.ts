// Dynamic EQ (dyneq/500): the Frequency, Gain, and Q (bandwidth) graphs on tabs, over the selection or over one loop,
// with the filter type and the stop band. The graphs are in Cool Edit's units, x 0..1000 and y 0..10000. Templates 555
// and 556 are the Multitrack rack and automation layouts, and 560 belongs to another effect; none is used here.
// Cool Edit edits the Q graph, its Spline box, its Flat button, and the Stop Band box only with Band Pass.

import {
  DYNAMIC_EQ_FACTORY_PRESETS,
  dynamicEqDefaults,
  type DynamicEqFilterType,
  type DynamicEqLoopUnit,
  type DynamicEqPoint,
  type DynamicEqSettings,
} from '../../domain/effects/dynamic-eq.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, parseNumber } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const X_MAX = 1000
const Y_MAX = 10000

export const FLAT_Y = { gain: 5000, frequency: 2000, q: 2000 } as const

/** Gain in dB at a graph y: -40..+40 dB, linear. */
export const gainDbAt = (y: number): number => y * 0.008 - 40
export const gainYForDb = (db: number): number => (db + 40) / 0.008

const lowHz = (rate: number) => Math.min(rate * 0.001, 20)

/** Frequency in Hz at a graph y: a log scale from the graph's bottom up to half the rate, then a linear map from 20 Hz. */
export function frequencyHzAt(y: number, rate: number): number {
  const top = rate * 0.5
  const bottom = top * 0.001
  const u = bottom * (top / bottom) ** (y / Y_MAX)
  const lo = lowHz(rate)
  return ((top - lo) * (u - bottom)) / (top - bottom) + lo
}

export function frequencyYForHz(hz: number, rate: number): number {
  const top = rate * 0.5
  const bottom = top * 0.001
  const lo = lowHz(rate)
  const u = ((hz - lo) * (top - bottom)) / (top - lo) + bottom
  return (Y_MAX * Math.log(u / bottom)) / Math.log(top / bottom)
}

/** Q at a graph y: 0.2 to 30 on a log scale. */
export const qAt = (y: number): number => 0.2 * 150 ** (y / Y_MAX)
export const qYFor = (q: number): number => (Y_MAX * Math.log(q / 0.2)) / Math.log(150)

/** The loop unit list, in the combo box's order. */
export const LOOP_UNITS = ['Period (sec)', 'Frequency (Hz)', 'Tempo (bpm)', 'Total Cycles'] as const
const UNIT_KEYS: readonly DynamicEqLoopUnit[] = ['seconds', 'hertz', 'beats', 'cycles']

/** What the loop box accepts in each unit. */
export const PERIOD_LIMITS: Record<DynamicEqLoopUnit, { min: number; max: number }> = {
  seconds: { min: 0.01, max: 1e7 },
  hertz: { min: 1e-7, max: 100 },
  beats: { min: 6e-6, max: 6000 },
  cycles: { min: 0.01, max: 1e7 },
}

/** What the box shows for a stored period: seconds, Hz, BPM, or cycles, rounded to 4 places. */
export function periodText(period: number, unit: DynamicEqLoopUnit): string {
  const shown = unit === 'hertz' ? 1 / period : unit === 'beats' ? 60 / period : period
  return formatNumber(Math.floor(shown * 10000 + 0.5) / 10000, 4)
}

/** The stored period for typed text: seconds, or cycles for Total Cycles. Null when there's no number. */
export function periodFromText(text: string, unit: DynamicEqLoopUnit): number | null {
  const v = parseNumber(text)
  if (v === null) return null
  const { min, max } = PERIOD_LIMITS[unit]
  const c = clamp(v, min, max)
  return unit === 'hertz' ? 1 / c : unit === 'beats' ? 60 / c : c
}

/** The stored period after a unit change. To or from cycles it goes through the selection; then the shown text is read back. */
export function changeLoopUnit(
  period: number,
  from: DynamicEqLoopUnit,
  to: DynamicEqLoopUnit,
  selectionS: number,
): number {
  const converted = from !== to && (from === 'cycles' || to === 'cycles') ? selectionS / period : period
  return periodFromText(periodText(converted, to), to) ?? period
}

/** The period the dialog opens with: 0 means the selection, and the rest is held to 0.01..1e7. */
export function openingPeriod(period: number, selectionS: number): number {
  return clamp(period === 0 ? selectionS : period, 0.01, 1e7)
}

/** The seconds the graphs span: the selection, or one loop. */
export function graphSeconds(p: DynamicEqSettings, selectionS: number): number {
  if (!p.loop) return selectionS
  return p.loopUnit === 'cycles' ? selectionS / p.loopPeriod : p.loopPeriod
}

/** Cool Edit edits the Q graph only with Band Pass. */
export const qEditable = (type: DynamicEqFilterType): boolean => type === 'bandPass'

export const steps = (p: DynamicEqSettings): EffectStep[] => [{ effect: 'dynamic-eq', params: structuredClone(p) }]

/** True when a Cool Edit preset string ends with the stop band: 13 fields after the three graphs. */
export function presetHasStopBand(text: string): boolean {
  const v = text.split(',').slice(1).map(Number)
  let i = 2
  for (let g = 0; g < 3; g++) i += 1 + 2 * v[i]
  return v.length - i === 13
}

const SHORT_FACTORY = new Set(
  DYNAMIC_EQ_FACTORY_PRESETS.filter((t) => !presetHasStopBand(t)).map((t) => t.split(',')[0].trim()),
)

/**
 * The settings after picking a preset. Cool Edit fills its settings from the string and stops at its end, so a
 * factory preset without a stop band keeps the current one.
 */
export function withPreset(
  current: DynamicEqSettings,
  loaded: DynamicEqSettings,
  preset?: { name: string; builtIn: boolean },
): DynamicEqSettings {
  const keep = preset?.builtIn === true && SHORT_FACTORY.has(preset.name)
  return { ...structuredClone(loaded), stopBandDb: keep ? current.stopBandDb : loaded.stopBandDb }
}

const roundGraph = (p: Pt): Pt => ({ x: clamp(Math.round(p.x), 0, X_MAX), y: clamp(Math.round(p.y), 0, Y_MAX) })

/** A Flat button's graph. */
export const flatGraph = (y: number): DynamicEqPoint[] => [
  { x: 0, y },
  { x: X_MAX, y },
]

export function moveGraphPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return moveEnvelopePoint(points, index, roundGraph(to), { xMin: 0, xMax: X_MAX, yMin: 0, yMax: Y_MAX })
}

/** Adds a point between the end points. Index -1 when `at` is on or past an end. */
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
    const x = (X_MAX * i) / (count - 1)
    return { x, y: clamp(valueAtX({ points: [...points], spline }, x), 0, Y_MAX) }
  })
}

const decades = (lo: number, hi: number, marks: readonly number[]): number[] => {
  const out: number[] = []
  for (let p = Math.floor(Math.log10(lo)); p <= Math.ceil(Math.log10(hi)); p++)
    for (const m of marks) {
      const v = Number((m * 10 ** p).toPrecision(6))
      if (v >= lo && v <= hi) out.push(v)
    }
  return out
}

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  bypass: 1065,
  presets: 1024,
  filterType: [1049, 1050, 1051],
  stopBand: 1032,
  loop: 1030,
  unit: 1066,
  period: 1027,
}

const FILTERS: readonly DynamicEqFilterType[] = ['lowPass', 'bandPass', 'highPass']

type GraphKey = 'gain' | 'frequency' | 'q'

interface Page {
  key: GraphKey
  label: string
  canvas: number
  spline: number
  flat: number
  readout: number
  ids: number[]
  points: 'gainPoints' | 'frequencyPoints' | 'qPoints'
  splineKey: 'gainSpline' | 'frequencySpline' | 'qSpline'
}

// Cool Edit's tab order.
const PAGES: readonly Page[] = [
  {
    key: 'frequency',
    label: 'Frequency',
    canvas: 309,
    spline: 113,
    flat: 3029,
    readout: 1018,
    ids: [309, 113, 3029, 1018, 1055, 1059, 1060, 1061],
    points: 'frequencyPoints',
    splineKey: 'frequencySpline',
  },
  {
    key: 'gain',
    label: 'Gain',
    canvas: 308,
    spline: 112,
    flat: 3028,
    readout: 1017,
    ids: [308, 112, 3028, 1017, 1054, 1057, 1058],
    points: 'gainPoints',
    splineKey: 'gainSpline',
  },
  {
    key: 'q',
    label: 'Q (bandwidth)',
    canvas: 310,
    spline: 114,
    flat: 3030,
    readout: 1019,
    ids: [310, 114, 3030, 1019, 1056, 1062, 1063, 1064],
    points: 'qPoints',
    splineKey: 'qSpline',
  },
]

export const openDynamicEq: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    tabs: PAGES.map((p) => ({ label: p.label, ids: p.ids })),
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  const rate = ctx.sampleRate
  // Cool Edit's selection length here is end minus start, one frame short of the count.
  const selS = rate > 0 && ctx.selectionSamples > 1 ? (ctx.selectionSamples - 1) / rate : 0
  let params: DynamicEqSettings = structuredClone(dynamicEqDefaults)
  params.loopPeriod = openingPeriod(params.loopPeriod, selS)
  const patch = (change: Partial<DynamicEqSettings>) => {
    params = { ...params, ...change }
  }
  const timeAt = (x: number) => (x / X_MAX) * graphSeconds(params, selS)

  const bound: Bound[] = []
  const redraws: (() => void)[] = []
  const redrawAll = () => {
    for (const r of redraws) r()
  }

  const valueText: Record<GraphKey, (y: number) => string> = {
    gain: (y) => `${formatNumber(gainDbAt(y), 1)} dB`,
    frequency: (y) => `${formatNumber(frequencyHzAt(y, rate), 0)} Hz`,
    q: (y) => `Q ${formatNumber(qAt(y), 2)}`,
  }
  const yTicks: Record<GraphKey, () => number[]> = {
    gain: () => linearTicks(-40, 40, 8).map(gainYForDb),
    frequency: () =>
      decades(frequencyHzAt(0, rate), frequencyHzAt(Y_MAX, rate), [1, 2, 5]).map((f) => frequencyYForHz(f, rate)),
    q: () => decades(0.2, 30, [1, 2, 5]).map(qYFor),
  }
  const yLabel: Record<GraphKey, (y: number) => string> = {
    gain: (y) => formatNumber(gainDbAt(y), 0),
    frequency: (y) => {
      const f = frequencyHzAt(y, rate)
      return f >= 1000 ? `${formatNumber(f / 1000, 1)}k` : formatNumber(f, 0)
    },
    q: (y) => formatNumber(qAt(y), 1),
  }

  for (const g of PAGES) {
    const canvas = h.control(g.canvas)
    const graph =
      canvas instanceof HTMLCanvasElement
        ? new GraphCanvas(canvas, {
            x: { min: 0, max: X_MAX, scale: 'linear' },
            y: { min: 0, max: Y_MAX, scale: 'linear' },
            xTicks: () => linearTicks(0, X_MAX, 10),
            yTicks: yTicks[g.key],
            xLabel: (x) => formatNumber(timeAt(x), 2),
            yLabel: yLabel[g.key],
            gutter: { right: 26, bottom: 16 },
          })
        : null
    const redraw = () =>
      graph?.draw({ curve: graphCurve(params[g.points], params[g.splineKey]), points: params[g.points] })
    redraws.push(redraw)
    const editable = () => g.key !== 'q' || qEditable(params.filterType)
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
    h.onCommand(g.flat, () => setPoints(flatGraph(FLAT_Y[g.key])))
    graph?.interact({
      points: () => (editable() ? params[g.points] : []),
      move(i, to) {
        if (!editable()) return -1
        const r = moveGraphPoint(params[g.points], i, to)
        setPoints(r.points)
        return r.index
      },
      add(at) {
        if (!editable()) return -1
        const r = addGraphPoint(params[g.points], at)
        setPoints(r.points)
        return r.index
      },
      remove(i) {
        if (editable()) setPoints(removeGraphPoint(params[g.points], i))
      },
      hover(at) {
        setLabel(h, g.readout, at ? `${formatNumber(timeAt(at.x), 3)} sec, ${valueText[g.key](at.y)}` : '')
      },
    })
  }

  const showType = () => {
    selectRadio(h, ID.filterType, FILTERS.indexOf(params.filterType))
    const bandPass = qEditable(params.filterType)
    for (const id of [ID.stopBand, 114, 3030]) h.setEnabled(id, bandPass)
  }
  onRadio(h, ID.filterType, (i) => {
    params = { ...params, filterType: FILTERS[i] }
    showType()
  })

  const showStopBand = () => h.setValue(ID.stopBand, formatNumber(params.stopBandDb, 9))
  h.onCommand(ID.stopBand, (text) => {
    const v = parseNumber(String(text))
    if (v !== null) params = { ...params, stopBandDb: v }
  })
  h.control(ID.stopBand)?.addEventListener('blur', showStopBand)

  h.setOptions(ID.unit, LOOP_UNITS, UNIT_KEYS.indexOf(params.loopUnit))
  const showLoop = () => {
    h.setValue(ID.loop, params.loop)
    h.setEnabled(ID.period, params.loop)
    h.setEnabled(ID.unit, params.loop)
    h.setValue(ID.unit, UNIT_KEYS.indexOf(params.loopUnit))
    h.setValue(ID.period, periodText(params.loopPeriod, params.loopUnit))
  }
  h.onCommand(ID.loop, (v) => {
    params = { ...params, loop: Boolean(v) }
    showLoop()
    redrawAll()
  })
  h.onCommand(ID.unit, (v) => {
    const i = LOOP_UNITS.indexOf(String(v) as (typeof LOOP_UNITS)[number])
    const to = UNIT_KEYS[i >= 0 ? i : Number(v) || 0]
    if (to === params.loopUnit) return
    params = { ...params, loopPeriod: changeLoopUnit(params.loopPeriod, params.loopUnit, to, selS), loopUnit: to }
    showLoop()
    redrawAll()
  })
  h.onCommand(ID.period, (text) => {
    const v = periodFromText(String(text), params.loopUnit)
    if (v === null) return
    params = { ...params, loopPeriod: v }
    redrawAll()
  })
  h.control(ID.period)?.addEventListener('blur', showLoop)

  bound.push({ refresh: showType }, { refresh: showStopBand }, { refresh: showLoop })
  h.setValue(ID.bypass, false)

  const run = () => steps(params)
  mountPreview(h, ctx.preview, ID, run)

  h.onCommand(ID.ok, () => {
    const chain = run()
    h.close('close')
    ctx.run(chain, 'Dynamic EQ')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'dynamic-eq',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p, preset) => {
      params = withPreset(params, p, preset)
      for (const b of bound) b.refresh()
      redrawAll()
    },
    status: ctx.status,
  })
  for (const b of bound) b.refresh()
  redrawAll()
  return h
}
