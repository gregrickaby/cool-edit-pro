// Scientific Filters (scifilt/10): Bessel, Butterworth, Chebychev 1 and 2 as low pass, high pass, band pass, and band stop.
// The dialog shows the edges in Hz and the gains in dB; the settings hold them as fractions of the rate and linear gains.

import { errorText } from '../../domain/error-text.ts'
import {
  designScientificFilter,
  scientificFilterResponse,
  scientificFiltersDefaults,
  type ScientificFilterDesign,
  type ScientificFiltersMode,
  type ScientificFiltersSettings,
  type ScientificFiltersType,
} from '../../domain/effects/scientific-filters.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { layoutDialog } from '../dialog-layout.ts'
import { dialogs } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { pxToValue } from './graph-math.ts'
import type { Axis, Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 1200,
  presets: 1206,
  graph: 308,
  readout: 1017,
  viewLabel: 1205,
  phase: 1203,
  delay: 1204,
  extended: 1036,
  bypass: 1037,
  cutoff: 1034,
  cutoffUnit: 1063,
  highCutoffLabel: 1057,
  highCutoff: 1042,
  highCutoffUnit: 1064,
  transition: 1035,
  highWidthLabel: 1059,
  highWidth: 1043,
  highWidthUnit: 1066,
  orderRadio: 1026,
  transitionRadio: 1027,
  order: 1031,
  passRipple: 1044,
  actualRipple: 1047,
  stopAttn: 1033,
  left: 1045,
  right: 1046,
  typeTabs: 1060,
}

export type CurveView = 'phase' | 'delay'

export const FILTER_TYPES: { id: ScientificFiltersType; label: string }[] = [
  { id: 'bessel', label: 'Bessel' },
  { id: 'butterworth', label: 'Butterworth' },
  { id: 'chebyshev1', label: 'Chebychev 1' },
  { id: 'chebyshev2', label: 'Chebychev 2' },
]

export const FILTER_MODES: { id: ScientificFiltersMode; label: string }[] = [
  { id: 'lowPass', label: 'Low Pass' },
  { id: 'highPass', label: 'High Pass' },
  { id: 'bandPass', label: 'Band Pass' },
  { id: 'bandStop', label: 'Band Stop' },
]

/** The design caps the order at 200 / (taps + 1) or less, so the field takes up to 200. */
export const ORDER_SPEC: ValueSpec = { min: 1, max: 200, decimals: 0 }
export const RIPPLE_SPEC: ValueSpec = { min: 0, max: 1000, decimals: 2 }
export const ATTN_SPEC: ValueSpec = { min: 0, max: 1000, decimals: 1 }
export const MASTER_SPEC: ValueSpec = { min: -120, max: 120, decimals: 2 }
export const freqSpec = (rate: number): ValueSpec => ({ min: 0, max: rate / 2, decimals: 2 })

/** In Order mode the transition widths are this share of their cutoff. */
export const ORDER_MODE_WIDTH = 0.125
/** Band pass and band stop move a high cutoff at or below the low one to this far above it. */
export const BAND_GAP_HZ = 100
/** Edges stay inside (0, 0.5) of the rate, which the design and the preset files need. */
const MIN_FRACTION = 1e-7
const MAX_FRACTION = 0.5 - 1e-7

const isBand = (mode: ScientificFiltersMode) => mode === 'bandPass' || mode === 'bandStop'
/** Bessel has no Transition Bandwidth mode, so it always works from the order. */
export const byTransition = (p: ScientificFiltersSettings): boolean => p.type !== 'bessel' && !p.fixedOrder

/** The dialog's Hz fields. */
export interface EdgeFields {
  cutoffHz: number
  highCutoffHz: number
  transitionHz: number
  highWidthHz: number
}

/** Reads the Hz fields from the edges: which edges are cutoffs and widths depends on the mode. */
export function edgeFields(p: ScientificFiltersSettings, rate: number): EdgeFields {
  const [e1, e2, e3, e4] = p.edgeFractions.map((e) => e * rate)
  if (p.mode === 'lowPass') return { cutoffHz: e1, transitionHz: e2 - e1, highCutoffHz: e3, highWidthHz: e4 - e3 }
  if (p.mode === 'highPass') return { cutoffHz: e2, transitionHz: e2 - e1, highCutoffHz: e3, highWidthHz: e4 - e3 }
  if (p.mode === 'bandPass') return { cutoffHz: e2, transitionHz: e2 - e1, highCutoffHz: e3, highWidthHz: e4 - e3 }
  return { cutoffHz: e1, transitionHz: e2 - e1, highCutoffHz: e4, highWidthHz: e4 - e3 }
}

/**
 * Writes the Hz fields back as edges. In Order mode the widths are 0.125 × their cutoff; for band pass and band stop a
 * high cutoff at or below the low one becomes the low one plus 100 Hz. Edges the mode doesn't use keep their values.
 */
export function withEdgeFields(p: ScientificFiltersSettings, f: EdgeFields, rate: number): ScientificFiltersSettings {
  const low = f.cutoffHz
  let high = f.highCutoffHz
  if (isBand(p.mode) && high <= low) high = low + BAND_GAP_HZ
  const w = byTransition(p) ? f.transitionHz : low * ORDER_MODE_WIDTH
  const hw = byTransition(p) ? f.highWidthHz : high * ORDER_MODE_WIDTH
  const [, , o3, o4] = p.edgeFractions.map((e) => e * rate)
  const hz: [number, number, number, number] =
    p.mode === 'lowPass'
      ? [low, low + w, o3, o4]
      : p.mode === 'highPass'
        ? [low - w, low, o3, o4]
        : p.mode === 'bandPass'
          ? [low - w, low, high, high + hw]
          : [low, low + w, high - hw, high]
  const fr = hz.map((x) => clamp(x / rate, MIN_FRACTION, MAX_FRACTION))
  return { ...p, edgeFractions: [fr[0], fr[1], fr[2], fr[3]] }
}

/** Switches the mode, keeping the cutoffs and widths the dialog shows. */
export function withMode(
  p: ScientificFiltersSettings,
  mode: ScientificFiltersMode,
  rate: number,
): ScientificFiltersSettings {
  return withEdgeFields({ ...p, mode }, edgeFields(p, rate), rate)
}

export const dbToGain = (db: number): number => 10 ** (db / 20)
export const gainToDb = (g: number): number => 20 * Math.log10(Math.max(Math.abs(g), 1e-12))

/** Extended Range shows the graph down to -120 dB; Cool Edit ticks it for a floor under -50 dB. */
export const isExtended = (p: ScientificFiltersSettings): boolean => p.graphFloorDb < -50
export const floorFor = (extended: boolean): number => (extended ? -120 : -48)

/** The design, or the reason it failed. */
export function tryDesign(p: ScientificFiltersSettings): { design: ScientificFilterDesign } | { error: string } {
  try {
    return { design: designScientificFilter(p) }
  } catch (e) {
    return { error: errorText(e) }
  }
}

export interface ControlState {
  /** Order or Transition Bandwidth can be picked. Bessel only has Order. */
  transitionChoice: boolean
  order: boolean
  transition: boolean
  passRipple: boolean
  actualRipple: boolean
  stopAttn: boolean
  /** The mode has two cutoffs, so High Cutoff and High Width show. */
  bandRows: boolean
  highWidth: boolean
}

/** Which controls are on for the filter type, mode, and Order or Transition Bandwidth choice. */
export function controlState(p: ScientificFiltersSettings): ControlState {
  const choice = p.type !== 'bessel'
  const transition = byTransition(p)
  const cheby = p.type === 'chebyshev1' || p.type === 'chebyshev2'
  const band = isBand(p.mode)
  return {
    transitionChoice: choice,
    order: !transition,
    transition,
    passRipple: cheby,
    actualRipple: cheby,
    stopAttn:
      p.type === 'chebyshev2' || (p.type === 'butterworth' && transition) || (p.type === 'chebyshev1' && transition),
    bandRows: band,
    highWidth: band && transition,
  }
}

export const steps = (p: ScientificFiltersSettings): EffectStep[] => [
  { effect: 'scientific-filters', params: structuredClone(p) },
]

// ---- Graph curves ----

export const GRAPH_MIN_HZ = 13.75
export const dbRange = (extended: boolean): { min: number; max: number } =>
  extended ? { min: -120, max: 24 } : { min: -48, max: 9 }

const hzAt = (axis: Axis, count: number) => Array.from({ length: count }, (_, i) => pxToValue(axis, i, 0, count - 1))

/** The response as `count` (Hz, dB) points spaced to fill `axis`. */
export function responseCurve(d: ScientificFilterDesign, rate: number, axis: Axis, count = 240): Pt[] {
  return hzAt(axis, count).map((hz) => ({ x: hz, y: scientificFilterResponse(d, hz / rate, rate).db }))
}

/** The phase (degrees, unwrapped along the curve) or group delay (ms) at the same frequencies. */
export function secondaryCurve(
  d: ScientificFilterDesign,
  rate: number,
  axis: Axis,
  view: CurveView,
  count = 240,
): Pt[] {
  let total = 0
  let last = 0
  return hzAt(axis, count).map((hz, i) => {
    const r = scientificFilterResponse(d, hz / rate, rate)
    if (view === 'delay') return { x: hz, y: r.delayMs }
    if (i === 0) total = r.phaseDeg
    else total += r.phaseDeg - last - 360 * Math.round((r.phaseDeg - last) / 360)
    last = r.phaseDeg
    return { x: hz, y: total }
  })
}

/** Maps a secondary curve onto the dB axis so the same plot can hold both: phase spans its own range, delay runs from 0. */
export function fitToDbAxis(curve: readonly Pt[], view: CurveView, range: { min: number; max: number }): Pt[] {
  const ys = curve.map((p) => p.y)
  const lo = view === 'delay' ? 0 : Math.min(...ys, -180)
  const hi = Math.max(...ys, view === 'delay' ? 1e-6 : 180)
  return curve.map((p) => ({ x: p.x, y: range.min + ((p.y - lo) / (hi - lo)) * (range.max - range.min) }))
}

const dbTicks = (min: number, max: number, step: number): number[] => {
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v)
  return out
}

const xAxis = (nyquist: number): Axis => ({ min: GRAPH_MIN_HZ, max: nyquist, scale: 'log' })

function strokeOver(canvas: HTMLCanvasElement, graph: GraphCanvas, pts: readonly Pt[], color: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx || !pts.length) return
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const r = graph.plot
  ctx.save()
  ctx.beginPath()
  ctx.rect(r.x, r.y, r.w, r.h)
  ctx.clip()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.25
  ctx.beginPath()
  pts.forEach((pt, i) => {
    const q = graph.toPx(pt)
    if (i === 0) ctx.moveTo(q.x, q.y)
    else ctx.lineTo(q.x, q.y)
  })
  ctx.stroke()
  ctx.restore()
}

/** Draws Bessel, Butterworth, Chebychev 1, and Chebychev 2 as tabs over the template's second tab control, which the dialog doesn't draw. */
function mountTypeTabs(
  root: HTMLElement,
  rect: { x: number; y: number; w: number; h: number },
  onPick: (i: number) => void,
) {
  const body = root.querySelector<HTMLElement>('.dlg-body')
  if (!body) return { select: (_i: number) => {} }
  const strip = document.createElement('div')
  strip.className = 'dlg-tabs'
  strip.style.left = `${rect.x}px`
  strip.style.top = `${rect.y}px`
  strip.style.width = `${rect.w}px`
  strip.style.height = `${rect.h}px`
  const panel = document.createElement('div')
  panel.className = 'dlg-tab-panel'
  const list = document.createElement('div')
  list.className = 'dlg-tablist'
  list.setAttribute('role', 'tablist')
  const buttons = FILTER_TYPES.map((t, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.textContent = t.label
    b.addEventListener('click', () => onPick(i))
    return b
  })
  list.append(...buttons)
  strip.append(panel, list)
  body.prepend(strip)
  return {
    select(index: number) {
      buttons.forEach((b, i) => {
        b.classList.toggle('selected', i === index)
        b.setAttribute('aria-selected', String(i === index))
        b.tabIndex = i === index ? 0 : -1
      })
    },
  }
}

export const openSciFilt: EffectDialogOpener = (ctx) => {
  const rate = ctx.sampleRate
  const nyquist = rate / 2
  let p: ScientificFiltersSettings = structuredClone(scientificFiltersDefaults)
  const h = openDialog(ctx.key, {
    tabs: FILTER_MODES.map((s) => ({ label: s.label })),
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  const typeRect = layoutDialog(dialogs['scifilt/10']).controls.find((x) => x.id === ID.typeTabs)?.rect
  const typeTabs = typeRect
    ? mountTypeTabs(h.root, typeRect, (i) => {
        p = { ...p, type: FILTER_TYPES[i].id }
        update()
      })
    : { select: (_i: number) => {} }

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: xAxis(nyquist),
          y: { ...dbRange(false), scale: 'linear' },
          xTicks: () => {
            const out: number[] = []
            for (let v = GRAPH_MIN_HZ; v <= nyquist; v *= 2) out.push(v)
            return out
          },
          yTicks: () => {
            const r = dbRange(isExtended(p))
            return dbTicks(r.min, r.max, isExtended(p) ? 12 : 6)
          },
          xLabel: (v) => {
            const oct = Math.round(Math.log2(v / GRAPH_MIN_HZ))
            return oct >= 2 && oct % 2 === 0 ? String(Math.round(v)) : ''
          },
          yLabel: (v) => String(Math.round(v)),
          gutter: { right: 26, bottom: 16 },
        })
      : null

  let design: ScientificFilterDesign | null = null
  let error = ''
  const view = (): CurveView => (p.showDelay ? 'delay' : 'phase')
  const redesign = () => {
    const r = tryDesign(p)
    if ('error' in r) {
      design = null
      if (r.error !== error) ctx.status(r.error)
      error = r.error
      return
    }
    design = r.design
    error = ''
    p = { ...p, order: r.design.order }
  }
  const redraw = () => {
    if (!graph || !(canvas instanceof HTMLCanvasElement)) return
    const range = dbRange(isExtended(p))
    graph.configure({ y: { ...range, scale: 'linear' } })
    graph.draw({ curve: design ? responseCurve(design, rate, xAxis(nyquist)) : [] })
    if (design) {
      const second = secondaryCurve(design, rate, xAxis(nyquist), view())
      const color = getComputedStyle(canvas).getPropertyValue('--graph-selected').trim() || '#e03030'
      strokeOver(canvas, graph, fitToDbAxis(second, view(), range), color)
    }
  }

  const fSpec = freqSpec(rate)
  const field = (key: keyof EdgeFields) => () => edgeFields(p, rate)[key]
  const setField = (key: keyof EdgeFields) => (v: number) => {
    p = withEdgeFields(p, { ...edgeFields(p, rate), [key]: v }, rate)
  }
  const bound: Bound[] = []
  const derived: { id: number; bound: Bound }[] = []
  const actual: Bound = {
    refresh: () =>
      h.setValue(ID.actualRipple, design && controlState(p).actualRipple ? formatNumber(design.actualRippleDb, 2) : ''),
  }
  const update = () => {
    redesign()
    const cs = controlState(p)
    typeTabs.select(FILTER_TYPES.findIndex((t) => t.id === p.type))
    h.setEnabled(ID.orderRadio, cs.transitionChoice)
    h.setEnabled(ID.transitionRadio, cs.transitionChoice)
    selectRadio(h, [ID.orderRadio, ID.transitionRadio], cs.transition ? 1 : 0)
    h.setEnabled(ID.order, cs.order)
    h.setEnabled(ID.transition, cs.transition)
    h.setEnabled(ID.highWidth, cs.highWidth)
    h.setEnabled(ID.passRipple, cs.passRipple)
    h.setEnabled(ID.stopAttn, cs.stopAttn)
    h.setEnabled(ID.actualRipple, false)
    for (const id of [
      ID.highCutoffLabel,
      ID.highCutoff,
      ID.highCutoffUnit,
      ID.highWidthLabel,
      ID.highWidth,
      ID.highWidthUnit,
    ]) {
      h.setVisible(id, cs.bandRows)
    }
    selectRadio(h, [ID.phase, ID.delay], p.showDelay ? 1 : 0)
    setLabel(h, ID.viewLabel, p.showDelay ? 'Group Delay (milliseconds)' : 'Phase (degrees)')
    h.selectTab(FILTER_MODES.findIndex((s) => s.id === p.mode))
    for (const b of [...derived.map((d) => d.bound), actual, ...bound]) b.refresh()
    redraw()
  }
  /** After a typed value: redesign, and refresh the fields the design changes unless one is being typed in. */
  const after = (apply: (v: number) => void) => (v: number) => {
    apply(v)
    redesign()
    for (const d of derived) if (document.activeElement !== h.control(d.id)) d.bound.refresh()
    actual.refresh()
    redraw()
  }
  const watch = (id: number, spec: ValueSpec, get: () => number, set: (v: number) => void) =>
    derived.push({ id, bound: bindNumber(h, id, spec, get, after(set)) })
  watch(ID.cutoff, fSpec, field('cutoffHz'), setField('cutoffHz'))
  watch(ID.highCutoff, fSpec, field('highCutoffHz'), setField('highCutoffHz'))
  watch(ID.transition, fSpec, field('transitionHz'), setField('transitionHz'))
  watch(ID.highWidth, fSpec, field('highWidthHz'), setField('highWidthHz'))
  watch(
    ID.order,
    ORDER_SPEC,
    () => p.order,
    (v) => (p = { ...p, order: Math.round(v) }),
  )
  bound.push(
    bindNumber(
      h,
      ID.passRipple,
      RIPPLE_SPEC,
      () => p.passRippleDb,
      after((v) => (p = { ...p, passRippleDb: v })),
    ),
    bindNumber(
      h,
      ID.stopAttn,
      ATTN_SPEC,
      () => p.stopAttenuationDb,
      after((v) => (p = { ...p, stopAttenuationDb: v })),
    ),
    bindNumber(
      h,
      ID.left,
      MASTER_SPEC,
      () => gainToDb(p.gainLeft),
      (v) => (p = { ...p, gainLeft: dbToGain(v) }),
    ),
    bindNumber(
      h,
      ID.right,
      MASTER_SPEC,
      () => gainToDb(p.gainRight),
      (v) => (p = { ...p, gainRight: dbToGain(v) }),
    ),
    bindCheck(
      h,
      ID.extended,
      () => isExtended(p),
      (v) => {
        p = { ...p, graphFloorDb: floorFor(v) }
        redraw()
      },
    ),
  )

  onRadio(h, [ID.orderRadio, ID.transitionRadio], (i) => {
    p = { ...p, fixedOrder: i === 0 }
    update()
  })
  onRadio(h, [ID.phase, ID.delay], (i) => {
    p = { ...p, showDelay: i === 1 }
    update()
  })
  h.onTabChange((index) => {
    const mode = FILTER_MODES[index]?.id
    if (!mode || mode === p.mode) return
    p = withMode(p, mode, rate)
    update()
  })

  graph?.interact({
    points: () => [],
    move: (i) => i,
    hover(at) {
      if (!at || !design) return setLabel(h, ID.readout, '')
      const r = scientificFilterResponse(design, at.x / rate, rate)
      const second = p.showDelay ? formatNumber(r.delayMs, 2) : formatNumber(r.phaseDeg, 0)
      setLabel(h, ID.readout, `${Math.round(at.x)} Hz, ${formatNumber(r.db, 0)} dB, ${second}`)
    },
  })

  const chain = () => steps(p)
  mountPreview(h, ctx.preview, ID, chain)

  h.onCommand(ID.ok, () => {
    const r = tryDesign(p)
    if ('error' in r) return ctx.status(r.error)
    const run = chain()
    h.close('close')
    ctx.run(run, 'Scientific Filters')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'scientific-filters',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(p),
    apply: (next) => {
      p = structuredClone(next)
      error = ''
      update()
    },
    status: ctx.status,
  })
  update()
  return h
}
