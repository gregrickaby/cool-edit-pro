// Parametric Equalizer (para/500): a low and a high shelf, five bands, Constant Width or Constant Q, the master gain,
// and the response graph. The fields have no limits in Cool Edit, so they only keep the numbers finite.

import {
  parametricEqualizerDefaults,
  parametricEqualizerResponseDb,
  type ParametricEqualizerBand,
  type ParametricEqualizerSettings,
} from '../../domain/effects/parametric-equalizer.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { linearTicks, pxToValue } from './graph-math.ts'
import type { Axis, Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  purchase: 4,
  help: 300,
  lowGain: 1041,
  lowGainEdit: 127,
  highGain: 1042,
  highGainEdit: 128,
  lowCutoff: 1043,
  lowCutoffEdit: 130,
  highCutoff: 1044,
  highCutoffEdit: 132,
  constantWidth: 1045,
  constantQ: 1046,
  graph: 1052,
  master: 1054,
  presets: 1055,
  bypass: 1056,
}

/** The five band rows: check box, center slider and Hz field, width field and its unit, gain slider and dB field. */
export const BAND_IDS: readonly {
  check: number
  freq: number
  freqEdit: number
  width: number
  unit: number
  gain: number
  gainEdit: number
}[] = [
  { check: 111, freq: 1031, freqEdit: 110, width: 113, unit: 1047, gain: 1032, gainEdit: 112 },
  { check: 115, freq: 1033, freqEdit: 119, width: 129, unit: 1048, gain: 1037, gainEdit: 123 },
  { check: 116, freq: 1034, freqEdit: 120, width: 131, unit: 1049, gain: 1038, gainEdit: 124 },
  { check: 117, freq: 1035, freqEdit: 121, width: 133, unit: 1050, gain: 1039, gainEdit: 125 },
  { check: 118, freq: 1036, freqEdit: 122, width: 134, unit: 1051, gain: 1040, gainEdit: 126 },
]

/** What a frequency field accepts. */
export const HZ_SPEC: ValueSpec = { min: 0, max: 1e6, decimals: 4 }
/** What a gain field accepts. */
export const DB_SPEC: ValueSpec = { min: -1e6, max: 1e6, decimals: 4 }
/** What a width field accepts, as Q or Hz. */
export const WIDTH_SPEC: ValueSpec = { min: 0, max: 1e6, decimals: 4 }

/** The frequency sliders run 0..10000 on a log scale. */
const HZ_SLIDER = { min: 0, max: 10000 }

/** The gain sliders: ±48 dB in tenths. */
export const GAIN_SLIDER_SPEC: ValueSpec = { min: -48, max: 48, decimals: 1, slider: { min: -480, max: 480 } }
export const lowShelfSpec = (rate: number): ValueSpec => ({
  min: 1,
  max: rate / 4,
  scale: 'log',
  decimals: 3,
  slider: HZ_SLIDER,
})
export const highShelfSpec = (rate: number): ValueSpec => ({
  min: 1000,
  max: rate / 2,
  scale: 'log',
  decimals: 3,
  slider: HZ_SLIDER,
})
export const bandFreqSpec = (rate: number): ValueSpec => ({
  min: 20,
  max: rate / 2,
  scale: 'log',
  decimals: 3,
  slider: HZ_SLIDER,
})

/** Decimals a slider's readout shows: fewer as the number grows. */
export function readoutDecimals(v: number): number {
  const a = Math.abs(v)
  return a < 100 ? 3 : a < 1000 ? 2 : a < 10000 ? 1 : 0
}

export const widthUnit = (constantQ: boolean): string => (constantQ ? 'Q' : 'Hz')

const MIN_WIDTH = 0.0001
const MAX_WIDTH = 10000

/** Switches Constant Q on or off, turning each band's width into the other unit (Hz = center / Q, and back). */
export function withConstantQ(p: ParametricEqualizerSettings, constantQ: boolean): ParametricEqualizerSettings {
  if (p.constantQ === constantQ) return p
  const bands = p.bands.map((b) => {
    const width = b.frequencyHz / clamp(b.width, MIN_WIDTH, MAX_WIDTH)
    return { ...b, width: Number.isFinite(width) ? width : b.width }
  })
  return { ...p, constantQ, bands }
}

/** Sets band `i`'s fields, keeping the rest. */
export function withBand(
  p: ParametricEqualizerSettings,
  i: number,
  change: Partial<ParametricEqualizerBand>,
): ParametricEqualizerSettings {
  return { ...p, bands: p.bands.map((b, k) => (k === i ? { ...b, ...change } : b)) }
}

const GRAPH_MIN_HZ = 20
const GRAPH_DB: Axis = { min: -48, max: 48, scale: 'linear' }
const xAxis = (rate: number): Axis => ({ min: GRAPH_MIN_HZ, max: rate / 2, scale: 'log' })

/** The response as `count` (Hz, dB) points from 20 Hz to Nyquist, held to the graph's ±48 dB. */
export function responseCurve(p: ParametricEqualizerSettings, rate: number, count = 240): Pt[] {
  const axis = xAxis(rate)
  return Array.from({ length: count }, (_, i) => {
    const hz = pxToValue(axis, i, 0, count - 1)
    return { x: hz, y: clamp(parametricEqualizerResponseDb(p, hz, rate), GRAPH_DB.min, GRAPH_DB.max) }
  })
}

export const steps = (p: ParametricEqualizerSettings): EffectStep[] => [
  { effect: 'parametric-equalizer', params: structuredClone(p) },
]

/** A slider with its field. The slider keeps to its range; the field takes any finite number. */
function bindSliderField(
  h: DialogHandle,
  sliderId: number,
  editId: number,
  sliderSpec: ValueSpec,
  fieldSpec: ValueSpec,
  get: () => number,
  set: (v: number) => void,
): Bound {
  const range = sliderRange(sliderSpec)
  h.setRange(sliderId, range.min, range.max)
  const syncSlider = () => h.setValue(sliderId, valueToSlider(get(), sliderSpec, range))
  const edit = bindNumber(h, editId, fieldSpec, get, (v) => {
    set(v)
    syncSlider()
  })
  h.onCommand(sliderId, (pos) => {
    const v = sliderToValue(Number(pos), sliderSpec, range)
    set(v)
    h.setValue(editId, formatNumber(v, readoutDecimals(v)))
  })
  syncSlider()
  return {
    refresh() {
      edit.refresh()
      syncSlider()
    },
  }
}

export const openPara: EffectDialogOpener = (ctx) => {
  const rate = ctx.sampleRate
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)
  let params: ParametricEqualizerSettings = structuredClone(parametricEqualizerDefaults)

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: xAxis(rate),
          y: GRAPH_DB,
          xTicks: () => [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].filter((v) => v <= rate / 2),
          yTicks: () => linearTicks(-48, 48, 8),
          xLabel: (v) => (v >= 1000 ? `${v / 1000}k` : String(v)),
          yLabel: (v) => String(Math.round(v)),
          gutter: { right: 26, bottom: 16 },
        })
      : null
  const redraw = () => graph?.draw({ curve: responseCurve(params, rate) })

  const bound: Bound[] = []
  const sync = () => {
    BAND_IDS.forEach((ids, i) => {
      const on = params.bands[i].enabled
      for (const id of [ids.freq, ids.freqEdit, ids.width, ids.gain, ids.gainEdit]) h.setEnabled(id, on)
      setLabel(h, ids.unit, widthUnit(params.constantQ))
    })
    selectRadio(h, [ID.constantWidth, ID.constantQ], params.constantQ ? 1 : 0)
    for (const b of bound) b.refresh()
    redraw()
  }
  const update = (next: ParametricEqualizerSettings) => {
    params = next
    redraw()
  }

  bound.push(
    bindSliderField(
      h,
      ID.lowCutoff,
      ID.lowCutoffEdit,
      lowShelfSpec(rate),
      HZ_SPEC,
      () => params.lowShelfHz,
      (v) => update({ ...params, lowShelfHz: v }),
    ),
    bindSliderField(
      h,
      ID.highCutoff,
      ID.highCutoffEdit,
      highShelfSpec(rate),
      HZ_SPEC,
      () => params.highShelfHz,
      (v) => update({ ...params, highShelfHz: v }),
    ),
    bindSliderField(
      h,
      ID.lowGain,
      ID.lowGainEdit,
      GAIN_SLIDER_SPEC,
      DB_SPEC,
      () => params.lowShelfDb,
      (v) => update({ ...params, lowShelfDb: v }),
    ),
    bindSliderField(
      h,
      ID.highGain,
      ID.highGainEdit,
      GAIN_SLIDER_SPEC,
      DB_SPEC,
      () => params.highShelfDb,
      (v) => update({ ...params, highShelfDb: v }),
    ),
    bindNumber(
      h,
      ID.master,
      DB_SPEC,
      () => params.masterGainDb,
      (v) => update({ ...params, masterGainDb: v }),
    ),
  )
  BAND_IDS.forEach((ids, i) => {
    bound.push(
      bindCheck(
        h,
        ids.check,
        () => params.bands[i].enabled,
        (v) => {
          params = withBand(params, i, { enabled: v })
          sync()
        },
      ),
      bindSliderField(
        h,
        ids.freq,
        ids.freqEdit,
        bandFreqSpec(rate),
        HZ_SPEC,
        () => params.bands[i].frequencyHz,
        (v) => update(withBand(params, i, { frequencyHz: v })),
      ),
      bindNumber(
        h,
        ids.width,
        WIDTH_SPEC,
        () => params.bands[i].width,
        (v) => update(withBand(params, i, { width: v })),
      ),
      bindSliderField(
        h,
        ids.gain,
        ids.gainEdit,
        GAIN_SLIDER_SPEC,
        DB_SPEC,
        () => params.bands[i].gainDb,
        (v) => update(withBand(params, i, { gainDb: v })),
      ),
    )
  })

  onRadio(h, [ID.constantWidth, ID.constantQ], (i) => {
    params = withConstantQ(params, i === 1)
    sync()
  })

  const chain = () => steps(params)
  mountPreview(h, ctx.preview, ID, chain)

  h.onCommand(ID.ok, () => {
    const run = chain()
    h.close('close')
    ctx.run(run, 'Parametric Equalizer')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'parametric-equalizer',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      sync()
    },
    status: ctx.status,
  })
  sync()
  return h
}
