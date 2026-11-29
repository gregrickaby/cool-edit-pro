// Multitap Delay (multitap/500): the delay-unit list and chart, each unit's delay, feedback, filters and channel
// buttons. The offset and delay sliders run 0.1..500 ms in 0.1 ms steps and the feedback slider 0..200 % in 0.01 %
// steps; the boxes take wider values. The dry gain has no control, so it keeps the preset's value.
// The modulation controls save nothing the effect reads, so they stay hidden and off.

import {
  multitapDelayDefaults,
  type MultitapChannels,
  type MultitapDelaySettings,
  type MultitapTap,
} from '../../domain/effects/multitap-delay.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio } from './bind.ts'
import type { Bound } from './bind.ts'
import { sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'
const ID = {
  list: 1055,
  add: 1029,
  remove: 1030,
  offsetSlider: 1063,
  offset: 110,
  delaySlider: 1064,
  delay: 111,
  feedbackSlider: 1065,
  feedback: 112,
  allpass: 115,
  lowCut: 1054,
  lowBoost: 1057,
  highCut: 1056,
  highBoost: 1058,
  channels: [1045, 1046, 1047, 1048, 1049, 1050, 1051],
  modulation: [1059, 1060, 1061, 114, 1062],
  chart: 1052,
  presets: 1066,
  bypass: 116,
  preview: 3,
  help: 300,
  ok: 1,
}

/** The channel buttons, top to bottom, as the settings name them. */
export const CHANNEL_MODES: readonly MultitapChannels[] = [
  'left',
  'right',
  'stereo',
  'swap',
  'leftToRight',
  'rightToLeft',
  'centerToSurround',
]

export const MAX_UNITS = 10

export interface MultitapState {
  params: MultitapDelaySettings
  /** The selected unit, or -1 with none. */
  selected: number
}

/** The slider ranges. The boxes take up to 10 s and ±200 %. */
export const OFFSET_SLIDER_MS: ValueSpec = { min: 0.1, max: 500, decimals: 1, slider: { min: 1, max: 5000 } }
export const DELAY_SLIDER_MS: ValueSpec = { min: 0.1, max: 500, decimals: 1, slider: { min: 1, max: 5000 } }
export const FEEDBACK_SLIDER: ValueSpec = { min: 0, max: 200, decimals: 2, slider: { min: 0, max: 20000 } }
export const OFFSET_MS: ValueSpec = { min: 0, max: 10_000, decimals: 1 }
export const DELAY_MS: ValueSpec = { min: 0, max: 10_000, decimals: 1 }
export const FEEDBACK: ValueSpec = { min: -200, max: 200, decimals: 2 }
export const BOOST_DB: ValueSpec = { min: -99, max: 99, decimals: 0 }

/** The dialog's state for these settings, with the first unit selected. */
export function stateFor(params: MultitapDelaySettings): MultitapState {
  return { params: structuredClone(params), selected: params.taps.length > 0 ? 0 : -1 }
}

/** A list entry: "1. Delay 214 ms at 214 ms (38%)". */
export function unitLabel(index: number, u: MultitapTap): string {
  return `${index + 1}. Delay ${Math.round(u.delayMs)} ms at ${Math.round(u.offsetMs)} ms (${Math.trunc(u.feedback * 100)}%)`
}

const blankTap: MultitapTap = {
  offsetMs: 100,
  delayMs: 100,
  feedback: 0,
  allpass: false,
  channels: 'stereo',
  lowCutHz: 20,
  lowCutBoostDb: 0,
  highCutHz: 500,
  highCutBoostDb: 0,
}

const withTaps = (s: MultitapState, taps: MultitapTap[], selected: number): MultitapState => ({
  params: { ...s.params, taps },
  selected,
})

/** Adds a copy of the selected unit, or a plain one, and selects it. Returns the same state at 10 units. */
export function addUnit(s: MultitapState): MultitapState {
  const taps = s.params.taps
  if (taps.length >= MAX_UNITS) return s
  const copy = { ...(taps[s.selected] ?? blankTap) }
  return withTaps(s, [...taps, copy], taps.length)
}

/** Drops the selected unit and selects the one before it. With none selected, the same state comes back. */
export function removeUnit(s: MultitapState): MultitapState {
  const taps = s.params.taps
  if (s.selected < 0 || s.selected >= taps.length) return s
  const left = taps.filter((_, i) => i !== s.selected)
  return withTaps(s, left, left.length === 0 ? -1 : Math.max(0, s.selected - 1))
}

/** Changes fields of the selected unit. */
export function updateUnit(s: MultitapState, patch: Partial<MultitapTap>): MultitapState {
  if (s.selected < 0) return s
  return withTaps(
    s,
    s.params.taps.map((u, i) => (i === s.selected ? { ...u, ...patch } : u)),
    s.selected,
  )
}

/** The buttons a mono file turns off: every channel button but the first two. */
export function monoDisabledChannels(): number[] {
  return ID.channels.slice(2)
}

/** The chart's time axis end: 1.5 times the last offset, and at least 100 ms. */
export function timeSpan(units: readonly MultitapTap[]): number {
  return Math.max(100, Math.max(0, ...units.map((u) => u.offsetMs)) * 1.5)
}

/** The height of a unit's bracket on the chart, from 0 (the time line) to 1 (the top). */
export function laneY(index: number, count: number): number {
  return count <= 1 ? 0.75 : 0.85 - (0.55 * index) / (count - 1)
}

function drawUnits(canvas: HTMLCanvasElement, graph: GraphCanvas, s: MultitapState): void {
  graph.draw({})
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const css = getComputedStyle(canvas)
  const ink = css.getPropertyValue('--axis-ink').trim() || '#dee5de'
  const line = css.getPropertyValue('--graph-curve').trim() || '#3a8cff'
  const hot = css.getPropertyValue('--graph-selected').trim() || '#e03030'
  ctx.font = css.getPropertyValue('--axis-font').trim() || '11px sans-serif'
  ctx.lineWidth = 1
  const at = (x: number, y: number): Pt => graph.toPx({ x, y })
  const arrow = (x: number, y: number, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x - 3, y - 5)
    ctx.lineTo(x + 3, y - 5)
    ctx.closePath()
    ctx.fill()
  }
  const units = s.params.taps
  const span = timeSpan(units)
  const base = at(0, 0)
  const end = at(span, 0)
  ctx.strokeStyle = line
  ctx.beginPath()
  ctx.moveTo(base.x, base.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()
  const start = at(0, 0.9)
  ctx.strokeStyle = hot
  ctx.beginPath()
  ctx.moveTo(start.x + 0.5, start.y)
  ctx.lineTo(start.x + 0.5, base.y)
  ctx.stroke()
  arrow(start.x + 0.5, base.y, hot)
  units.forEach((u, i) => {
    const color = i === s.selected ? hot : line
    const y = laneY(i, units.length)
    const from = at(u.offsetMs, y)
    const to = at(Math.max(0, u.offsetMs - u.delayMs), y)
    const floor = at(0, 0).y
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.moveTo(from.x + 0.5, floor)
    ctx.lineTo(from.x + 0.5, from.y)
    ctx.lineTo(to.x + 0.5, to.y)
    ctx.lineTo(to.x + 0.5, floor)
    ctx.stroke()
    arrow(to.x + 0.5, floor, color)
    ctx.fillStyle = ink
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillText(String(Math.round(u.delayMs)), (from.x + to.x) / 2, from.y - 1)
    ctx.textBaseline = 'top'
    ctx.fillText(String(Math.round(u.offsetMs)), from.x, floor + 1)
  })
}

export const openMultitap: EffectDialogOpener = (ctx) => {
  let s = stateFor(multitapDelayDefaults)
  const nyquist = Math.floor(ctx.sampleRate / 2)
  const cutoff: ValueSpec = { min: 1, max: nyquist, decimals: 0 }
  const h = openDialog(ctx.key, { disabled: [ID.help, ...ID.modulation, ...(ctx.canRun ? [] : [ID.ok])] })
  for (const id of ID.modulation) h.setVisible(id, false)

  const canvas = h.control(ID.chart)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: timeSpan(s.params.taps), scale: 'linear' },
          y: { min: 0, max: 1, scale: 'linear' },
          xTicks: () => [],
          yTicks: () => [],
          gutter: { left: 10, right: 10, top: 4, bottom: 16 },
        })
      : null
  const redrawChart = () => {
    if (!graph || !(canvas instanceof HTMLCanvasElement)) return
    graph.configure({ x: { min: 0, max: timeSpan(s.params.taps), scale: 'linear' } })
    drawUnits(canvas, graph, s)
  }

  const sel = (): MultitapTap => s.params.taps[s.selected] ?? blankTap
  const select = h.control(ID.list)
  const unitIds = [
    ID.offsetSlider,
    ID.offset,
    ID.delaySlider,
    ID.delay,
    ID.feedbackSlider,
    ID.feedback,
    ID.allpass,
    ID.lowCut,
    ID.lowBoost,
    ID.highCut,
    ID.highBoost,
    ...ID.channels,
  ]
  const fillList = () => {
    h.setOptions(
      ID.list,
      s.params.taps.map((u, i) => unitLabel(i, u)),
      s.selected,
    )
    h.setEnabled(ID.add, s.params.taps.length < MAX_UNITS)
    h.setEnabled(ID.remove, s.selected >= 0)
    for (const id of unitIds) h.setEnabled(id, s.selected >= 0)
    if (ctx.channels < 2) for (const id of monoDisabledChannels()) h.setEnabled(id, false)
  }

  const bound: Bound[] = []
  const edit = (patch: (v: number) => Partial<MultitapTap>) => (v: number) => {
    s = updateUnit(s, patch(v))
    fillList()
    redrawChart()
  }
  const sliderRow = (
    slider: number,
    box: number,
    bar: ValueSpec,
    spec: ValueSpec,
    get: () => number,
    set: (v: number) => void,
  ) => {
    const range = sliderRange(bar)
    h.setRange(slider, range.min, range.max)
    const syncBar = () => h.setValue(slider, valueToSlider(get(), bar, range))
    const b = bindNumber(h, box, spec, get, (v) => {
      set(v)
      syncBar()
    })
    h.onCommand(slider, (pos) => {
      set(sliderToValue(Number(pos), bar, range))
      b.refresh()
    })
    syncBar()
    return {
      refresh() {
        b.refresh()
        syncBar()
      },
    }
  }
  bound.push(
    sliderRow(
      ID.offsetSlider,
      ID.offset,
      OFFSET_SLIDER_MS,
      OFFSET_MS,
      () => sel().offsetMs,
      edit((v) => ({ offsetMs: v })),
    ),
    sliderRow(
      ID.delaySlider,
      ID.delay,
      DELAY_SLIDER_MS,
      DELAY_MS,
      () => sel().delayMs,
      edit((v) => ({ delayMs: v })),
    ),
    sliderRow(
      ID.feedbackSlider,
      ID.feedback,
      FEEDBACK_SLIDER,
      FEEDBACK,
      () => sel().feedback * 100,
      edit((v) => ({ feedback: v / 100 })),
    ),
    bindNumber(
      h,
      ID.lowCut,
      cutoff,
      () => sel().lowCutHz,
      edit((v) => ({ lowCutHz: v })),
    ),
    bindNumber(
      h,
      ID.lowBoost,
      BOOST_DB,
      () => sel().lowCutBoostDb,
      edit((v) => ({ lowCutBoostDb: v })),
    ),
    bindNumber(
      h,
      ID.highCut,
      cutoff,
      () => sel().highCutHz,
      edit((v) => ({ highCutHz: v })),
    ),
    bindNumber(
      h,
      ID.highBoost,
      BOOST_DB,
      () => sel().highCutBoostDb,
      edit((v) => ({ highCutBoostDb: v })),
    ),
    bindCheck(
      h,
      ID.allpass,
      () => sel().allpass,
      (v) => {
        s = updateUnit(s, { allpass: v })
      },
    ),
    { refresh: () => selectRadio(h, ID.channels, Math.max(0, CHANNEL_MODES.indexOf(sel().channels))) },
  )
  const refreshAll = () => {
    fillList()
    for (const b of bound) b.refresh()
    redrawChart()
  }

  h.onCommand(ID.list, () => {
    if (!(select instanceof HTMLSelectElement) || select.selectedIndex < 0) return
    s = { ...s, selected: select.selectedIndex }
    refreshAll()
  })
  h.onCommand(ID.add, () => {
    s = addUnit(s)
    refreshAll()
  })
  h.onCommand(ID.remove, () => {
    s = removeUnit(s)
    refreshAll()
  })
  onRadio(h, ID.channels, (i) => {
    s = updateUnit(s, { channels: CHANNEL_MODES[i] })
  })
  refreshAll()

  h.setValue(ID.bypass, false)
  const steps = (): readonly EffectStep[] => [{ effect: 'multitap-delay', params: structuredClone(s.params) }]
  mountPreview(h, ctx.preview, ID, steps)
  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Multitap Delay')
  })
  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'multitap-delay',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(s.params),
    apply: (p) => {
      s = stateFor(p)
      refreshAll()
    },
    status: ctx.status,
  })
  return h
}
