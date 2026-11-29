// Full Reverb (fullverb/100): the General Reverb, Early Reflections, and Coloration tabs, the coloration graph, and
// the Mixing section. The alternate layouts (101, 555) open through the same module.
// Each slider has its own range, and its edit box takes the wider range the effect accepts, as in Cool Edit.

import { colorationDb, fullReverbDefaults, fullReverbRoom } from '../../domain/effects/full-reverb.ts'
import type { FullReverbSettings } from '../../domain/effects/full-reverb.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { dialogs } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { linearTicks, octaveTicks } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

export const ID = {
  length: [129, 1041],
  attack: [130, 1042],
  diffusion: [141, 1039],
  perception: [140, 1037],
  room: [143, 1048],
  dimension: [145, 1049],
  location: [146, 1050],
  highPass: [147, 1104],
  lowFreq: [148, 1052],
  midFreq: [149, 1053],
  highFreq: [151, 1054],
  lowGain: [1026, 1055],
  midGain: [1028, 1056],
  highGain: [1030, 1057],
  q: 1059,
  coloration: 1060,
  dry: [138, 1043],
  early: [142, 1047],
  wet: [139, 1044],
  includeDirect: 1064,
  combine: 1045,
  setFromRoom: 1066,
  roomText: 1063,
  lengthText: 1065,
  attackText: 1067,
  highPassHint: 1105,
  hidden: [1061, 1062],
  graph: 1051,
  presets: 1046,
  bypass: 1040,
  preview: 1068,
  help: 1023,
  ok: 1,
} as const

/** A slider's range and the edit box's wider range. */
export interface RangePair {
  slider: ValueSpec
  edit: ValueSpec
}

export const TOTAL_MS: RangePair = {
  slider: { min: 20, max: 6000, decimals: 0 },
  edit: { min: 0, max: 10000, decimals: 0 },
}
export const ATTACK_MS: RangePair = {
  slider: { min: 0, max: 200, decimals: 1, slider: { min: 0, max: 2000 } },
  edit: { min: 2, max: 10000, decimals: 1 },
}
export const DIFFUSION: RangePair = {
  slider: { min: 0, max: 1000, decimals: 0 },
  edit: { min: 0, max: 1000, decimals: 0 },
}
export const PERCEPTION: RangePair = {
  slider: { min: 0, max: 200, decimals: 0 },
  edit: { min: 0, max: 1000, decimals: 0 },
}
export const ROOM_M3: RangePair = {
  slider: { min: 20, max: 60000, decimals: 0, scale: 'log', slider: { min: 0, max: 30000 } },
  edit: { min: 0.01, max: 1e6, decimals: 2 },
}
export const DIMENSION: RangePair = {
  slider: { min: 0.05, max: 20, decimals: 3, scale: 'log', slider: { min: 0, max: 10000 } },
  edit: { min: 0.001, max: 1000, decimals: 3 },
}
export const LOCATION: RangePair = {
  slider: { min: -100, max: 100, decimals: 1, slider: { min: 0, max: 2000 } },
  edit: { min: -100, max: 100, decimals: 1 },
}
export const MIX: RangePair = {
  slider: { min: 0, max: 200, decimals: 1, slider: { min: 0, max: 2000 } },
  edit: { min: 0, max: 1000, decimals: 1 },
}
export const BAND_DB: RangePair = {
  slider: { min: -30, max: 20, decimals: 2, slider: { min: 8000, max: 13000 } },
  edit: { min: -100, max: 100, decimals: 2 },
}
export const BAND_Q: ValueSpec = { min: 0.01, max: 100, decimals: 2 }
export const COLORATION_MS: ValueSpec = { min: 0, max: 10000, decimals: 0 }

/** The frequency scroll bars run 0..10000 on a log scale. */
const LOG_HZ_SLIDER = { min: 0, max: 10000 }

const nyquist = (sampleRate: number) => Math.max(21, sampleRate / 2)

/** A band frequency: the slider runs `low` Hz to Nyquist on a log scale, the box 1 Hz to Nyquist. */
export const bandHz = (sampleRate: number, low = 20): RangePair => ({
  slider: { min: low, max: nyquist(sampleRate), decimals: 3, scale: 'log', slider: LOG_HZ_SLIDER },
  edit: { min: 1, max: nyquist(sampleRate), decimals: 3 },
})

/** High Pass Cutoff: 20 Hz to Nyquist on both. */
export const highPassHz = (sampleRate: number): RangePair => ({
  slider: { min: 20, max: nyquist(sampleRate), decimals: 3, scale: 'log', slider: LOG_HZ_SLIDER },
  edit: { min: 20, max: nyquist(sampleRate), decimals: 3 },
})

const truncTenth = (v: number) => (Math.trunc(v * 10) / 10).toFixed(1)

/** The "Actual Room Dimensions" text, width x depth x height, such as "41.8 x 51.3 x 24.3 m". */
export function roomText(volume: number, dimension: number): string {
  const r = fullReverbRoom(volume, dimension)
  return `${truncTenth(r.width)} x ${truncTenth(r.depth)} x ${truncTenth(r.height)} m`
}

const FEET_PER_METER = 3.280839895

/** "Set Reverb based on Room Size": Sabine's reverb time in feet for the length, and half the sides' sum for the attack. */
export function reverbFromRoom(volume: number, dimension: number): { totalLengthMs: number; attackTimeMs: number } {
  const r = fullReverbRoom(volume, dimension)
  const [w, d, h] = [r.width, r.depth, r.height].map((v) => v * FEET_PER_METER)
  const surface = 2 * ((d + h) * w + d * h)
  return {
    totalLengthMs: Math.trunc(((0.049 * w * d * h) / surface) * 5 * 1000),
    attackTimeMs: Math.trunc((w + d + h) * 0.5),
  }
}

/** The high-pass hint under the box: the room's lowest standing wave, or "" at 20 Hz or below. */
export function highPassHint(volume: number, dimension: number): string {
  const r = fullReverbRoom(volume, dimension)
  const a = 1130 / (2 * r.depth * FEET_PER_METER)
  const b = 1130 / (2 * r.width * FEET_PER_METER)
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const hz = lo * 1.4 <= hi ? hi : lo * 1.4
  return hz <= 20 ? '' : `(try ${Math.trunc(hz)} Hz)`
}

/** The graph's points: low shelf, mid band, high shelf, as (Hz, dB). */
export function bandPoints(s: FullReverbSettings): Pt[] {
  return [
    { x: s.lowShelfHz, y: s.lowShelfDb },
    { x: s.midBandHz, y: s.midBandDb },
    { x: s.highShelfHz, y: s.highShelfDb },
  ]
}

/** Moves one band to (Hz, dB), kept inside its sliders' ranges. Returns new settings. */
export function dragBand(s: FullReverbSettings, index: number, to: Pt, sampleRate: number): FullReverbSettings {
  const range = bandHz(sampleRate, index === 2 ? 1000 : 20).slider
  const hz = Math.round(clamp(to.x, range.min, range.max) * 1000) / 1000
  const db = Math.round(clamp(to.y, BAND_DB.slider.min, BAND_DB.slider.max) * 100) / 100
  if (index === 0) return { ...s, lowShelfHz: hz, lowShelfDb: db }
  if (index === 1) return { ...s, midBandHz: hz, midBandDb: db }
  if (index === 2) return { ...s, highShelfHz: hz, highShelfDb: db }
  return s
}

const GRAPH_MIN_HZ = 20
const GRAPH_POINTS = 240

type NumberKey = {
  [K in keyof FullReverbSettings]: FullReverbSettings[K] extends number ? K : never
}[keyof FullReverbSettings]

export const openFullReverb: EffectDialogOpener = (ctx) => {
  let params: FullReverbSettings = structuredClone(fullReverbDefaults)
  const top = nyquist(ctx.sampleRate)
  const tabbed = dialogs[ctx.key]?.controls.some((c) => c[0] === 'SysTabControl32') ?? false
  const h = openDialog(ctx.key, {
    tabs: tabbed
      ? [
          { label: 'General Reverb', page: 'fullverb/109' },
          { label: 'Early Reflections', page: 'fullverb/108' },
          { label: 'Coloration', page: 'fullverb/107' },
        ]
      : undefined,
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  for (const id of ID.hidden) h.setVisible(id, false)

  const graphCanvas = h.control(ID.graph)
  const graph =
    graphCanvas instanceof HTMLCanvasElement
      ? new GraphCanvas(graphCanvas, {
          x: { min: GRAPH_MIN_HZ, max: top, scale: 'log' },
          y: { min: BAND_DB.slider.min, max: BAND_DB.slider.max, scale: 'linear' },
          xTicks: () => octaveTicks(GRAPH_MIN_HZ, top),
          yTicks: () => linearTicks(BAND_DB.slider.min, BAND_DB.slider.max, 6),
          xLabel: (v) => (Math.round(Math.log2(v / 20)) % 2 === 0 ? String(Math.round(v)) : ''),
          yLabel: (v) => String(Math.round(v)),
          gutter: { right: 30, bottom: 16 },
        })
      : null

  const bound: Bound[] = []
  const redraw = () => {
    if (graph) {
      const curve = Array.from({ length: GRAPH_POINTS }, (_, i) => {
        const hz = GRAPH_MIN_HZ * (top / GRAPH_MIN_HZ) ** (i / (GRAPH_POINTS - 1))
        return { x: hz, y: colorationDb(params, ctx.sampleRate, hz) }
      })
      graph.draw({ curve, points: bandPoints(params) })
    }
    setLabel(h, ID.roomText, roomText(params.roomSizeM3, params.dimension))
    setLabel(h, ID.lengthText, `${Math.trunc(params.totalLengthMs)} ms`)
    setLabel(h, ID.attackText, `${params.attackTimeMs} ms`)
    setLabel(h, ID.highPassHint, highPassHint(params.roomSizeM3, params.dimension))
  }
  const refreshAll = () => {
    for (const b of bound) b.refresh()
    redraw()
  }
  const set = (key: NumberKey, v: number) => {
    params = { ...params, [key]: v }
    redraw()
  }

  const slider = (ids: readonly [number, number], range: RangePair, key: NumberKey) => {
    const [sliderId, editId] = ids
    const bar = sliderRange(range.slider)
    h.setRange(sliderId, bar.min, bar.max)
    const sync = () => h.setValue(sliderId, valueToSlider(params[key], range.slider, bar))
    const edit = bindNumber(
      h,
      editId,
      range.edit,
      () => params[key],
      (v) => {
        set(key, v)
        sync()
      },
    )
    h.onCommand(sliderId, (pos) => {
      set(key, sliderToValue(Number(pos), range.slider, bar))
      edit.refresh()
    })
    sync()
    bound.push({
      refresh() {
        edit.refresh()
        sync()
      },
    })
  }
  const box = (id: number, spec: ValueSpec, key: NumberKey, whole = false) => {
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => params[key],
        (v) => set(key, whole ? Math.trunc(v) : v),
      ),
    )
  }

  slider(ID.length, TOTAL_MS, 'totalLengthMs')
  slider(ID.attack, ATTACK_MS, 'attackTimeMs')
  slider(ID.diffusion, DIFFUSION, 'diffusion')
  slider(ID.perception, PERCEPTION, 'perception')
  slider(ID.room, ROOM_M3, 'roomSizeM3')
  slider(ID.dimension, DIMENSION, 'dimension')
  slider(ID.location, LOCATION, 'leftRightPercent')
  slider(ID.highPass, highPassHz(ctx.sampleRate), 'highPassHz')
  slider(ID.lowFreq, bandHz(ctx.sampleRate), 'lowShelfHz')
  slider(ID.midFreq, bandHz(ctx.sampleRate), 'midBandHz')
  slider(ID.highFreq, bandHz(ctx.sampleRate, 1000), 'highShelfHz')
  slider(ID.lowGain, BAND_DB, 'lowShelfDb')
  slider(ID.midGain, BAND_DB, 'midBandDb')
  slider(ID.highGain, BAND_DB, 'highShelfDb')
  box(ID.q, BAND_Q, 'midBandQ')
  box(ID.coloration, COLORATION_MS, 'colorationMs', true)
  slider(ID.dry, MIX, 'dryPercent')
  slider(ID.early, MIX, 'earlyPercent')
  slider(ID.wet, MIX, 'wetPercent')

  for (const [id, key] of [
    [ID.includeDirect, 'includeDirect'],
    [ID.combine, 'combine'],
  ] as const) {
    bound.push(
      bindCheck(
        h,
        id,
        () => params[key],
        (v) => {
          params = { ...params, [key]: v }
        },
      ),
    )
  }
  if (ctx.channels < 2) h.setEnabled(ID.combine, false)

  h.onCommand(ID.setFromRoom, () => {
    params = { ...params, ...reverbFromRoom(params.roomSizeM3, params.dimension) }
    refreshAll()
  })

  graph?.interact({
    points: () => bandPoints(params),
    move(i, to) {
      params = dragBand(params, i, to, ctx.sampleRate)
      refreshAll()
      return i
    },
  })

  h.setValue(ID.bypass, false)
  const steps = (): readonly EffectStep[] => [{ effect: 'full-reverb', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Full Reverb')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'full-reverb',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      refreshAll()
    },
    status: ctx.status,
  })
  redraw()
  return h
}
