// Stretch (stretch/500): constant and gliding stretch, precision, mode, and the splicing settings.
// stretch/555 repeats the controls of stretch/500 under its tab control, so only stretch/500 is shown.

import {
  STRETCH_RATIO_MAX,
  STRETCH_RATIO_MIN,
  STRETCH_SPLICE_HZ_MAX,
  STRETCH_SPLICE_HZ_MIN,
  clampStretch,
  stretchDefaults,
  stretchedFrames,
  type StretchMode,
  type StretchPrecision,
  type StretchSettings,
} from '../../domain/effects/stretch.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, lock, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

/** The Ratio boxes, in %: OK holds the ratio to 0.02..50. */
export const RATIO_SPEC: ValueSpec = { min: STRETCH_RATIO_MIN * 100, max: STRETCH_RATIO_MAX * 100, decimals: 2 }
/** The sliders run from 10 % to 400 %, as in Cool Edit. */
export const SLIDER_SPEC: ValueSpec = { min: 10, max: 400, decimals: 0 }
const SLIDER_RANGE = sliderRange(SLIDER_SPEC)
export const LENGTH_SPEC: ValueSpec = { min: 0, max: 1e7, decimals: 3 }
export const SPLICING_SPEC: ValueSpec = { min: STRETCH_SPLICE_HZ_MIN, max: STRETCH_SPLICE_HZ_MAX, decimals: 0 }
/** Overlapping in %. OK holds the fraction to 0..50, so the box goes to 5000 %, as in Cool Edit. */
export const OVERLAP_SPEC: ValueSpec = { min: 0, max: 5000, decimals: 0 }

/**
 * What "Choose appropriate defaults" fills in from the mean of the two ratios (the initial one alone without
 * Gliding): the splicing frequency in Hz and the overlap as a fraction.
 */
export function autoDefaults(p: StretchSettings): { spliceHz: number; overlap: number } {
  const r = p.gliding ? (p.initialRatio + p.finalRatio) / 2 : p.initialRatio
  const overlapPercent = Math.trunc(Math.min((Math.log10((1.4 - r) ** 2 + 1) + 1) * 27, 80) + 0.5)
  const hz = r < 1.4 ? 48 - 35 * Math.log10(r) : 118 * Math.log10(r / 1.2) + 35
  return { spliceHz: Math.max(Math.trunc(hz + 0.5), STRETCH_SPLICE_HZ_MIN), overlap: overlapPercent / 100 }
}

/** The line over each slider: what the ratio does to the tempo or pitch. */
export function describeStretch(mode: StretchMode, ratio: number): string {
  const pct = ratio * 100
  const i = pct < 100 ? 1 : pct > 100 ? 2 : 0
  if (mode === 'time') return ['Tempo Unchanged', 'Slower Tempo', 'Faster Tempo'][i]
  if (mode === 'pitch') return ['Pitch Unchanged', 'Higher Pitch', 'Lower Pitch'][i]
  return ['Unchanged', 'Compress Wave', 'Stretch Wave'][i]
}

/** The Length box of one row: the selection's length in seconds after a constant stretch at `ratio`. */
export function lengthFor(p: StretchSettings, ratio: number, frames: number, sampleRate: number): number {
  if (!(sampleRate > 0)) return 0
  const constant = { ...p, initialRatio: ratio, finalRatio: ratio, gliding: false }
  return stretchedFrames(frames, constant) / sampleRate
}

/** The ratio that gives `length` seconds. Null when the length can't set the ratio, as for a pitch shift. */
export function ratioForLength(mode: StretchMode, length: number, seconds: number): number | null {
  if (!(seconds > 0) || !(length > 0) || mode === 'pitch') return null
  return mode === 'time' ? seconds / length : length / seconds
}

const MAX_TRANSPOSE = 24

export const TRANSPOSE_LABELS: string[] = [
  'none',
  ...Array.from({ length: MAX_TRANSPOSE }, (_, i) => `+${i + 1}`),
  ...Array.from({ length: MAX_TRANSPOSE }, (_, i) => `-${i + 1}`),
]

/** The transpose entry for a pitch shift or resample ratio. A ratio that isn't a whole number of semitones reads "none". */
export function transposeLabel(ratio: number): string {
  const st = -12 * Math.log2(ratio)
  const whole = Math.round(st)
  if (whole === 0 || Math.abs(st - whole) > 0.005 || Math.abs(whole) > MAX_TRANSPOSE) return 'none'
  return whole > 0 ? `+${whole}` : String(whole)
}

/** The ratio of a transpose entry. Null for text that isn't one. */
export function ratioForTranspose(label: string): number | null {
  if (label === 'none') return 1
  if (!TRANSPOSE_LABELS.includes(label)) return null
  return 2 ** (-Number(label) / 12)
}

/** The settings with "Choose appropriate defaults" applied when it's on. */
export const withAutoDefaults = (p: StretchSettings): StretchSettings =>
  p.autoDefaults ? { ...p, ...autoDefaults(p) } : p

/** The chain OK runs. */
export const stretchSteps = (p: StretchSettings): EffectStep[] => [
  { effect: 'stretch', params: clampStretch(structuredClone(p)) },
]

/** The chain Preview runs: Cool Edit previews every mode as a pitch shift, which keeps the length. */
export const stretchPreviewSteps = (p: StretchSettings): EffectStep[] => [
  { effect: 'stretch', params: clampStretch({ ...structuredClone(p), mode: 'pitch' }) },
]

const ID = {
  ok: 1,
  preview: 9,
  bypass: 0,
  help: 300,
  initialSlider: 129,
  finalSlider: 130,
  initialRatio: 150,
  initialLength: 151,
  initialTranspose: 281,
  finalRatio: 131,
  finalLength: 132,
  finalTranspose: 283,
  initialLabel: 1030,
  finalLabel: 1028,
  initialText: 242,
  finalText: 245,
  low: 3037,
  medium: 1025,
  high: 1024,
  time: 255,
  pitch: 258,
  resample: 257,
  splicing: 260,
  overlap: 3082,
  defaults: 1026,
  presets: 1029,
}
const GLIDING_IDS = [ID.finalLabel, ID.finalText, ID.finalSlider, ID.finalRatio, ID.finalLength, ID.finalTranspose]
const MODES: StretchMode[] = ['time', 'pitch', 'resample']
const PRECISIONS: StretchPrecision[] = ['low', 'medium', 'high']

type RatioKey = 'initialRatio' | 'finalRatio'

export const openStretch: EffectDialogOpener = (ctx) => {
  let params: StretchSettings = structuredClone(stretchDefaults)
  const frames = ctx.selectionSamples
  const seconds = ctx.sampleRate > 0 ? frames / ctx.sampleRate : 0
  const h = openDialog(ctx.key, {
    tabs: [
      { label: 'Constant Stretch', ids: [] },
      { label: 'Gliding Stretch', ids: GLIDING_IDS },
    ],
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  lock(h, [ID.help])
  h.setOptions(ID.initialTranspose, TRANSPOSE_LABELS, 0)
  h.setOptions(ID.finalTranspose, TRANSPOSE_LABELS, 0)

  const bound: Bound[] = []
  const rows: { key: RatioKey; slider: number; ratio: number; length: number; transpose: number; text: number }[] = [
    {
      key: 'initialRatio',
      slider: ID.initialSlider,
      ratio: ID.initialRatio,
      length: ID.initialLength,
      transpose: ID.initialTranspose,
      text: ID.initialText,
    },
    {
      key: 'finalRatio',
      slider: ID.finalSlider,
      ratio: ID.finalRatio,
      length: ID.finalLength,
      transpose: ID.finalTranspose,
      text: ID.finalText,
    },
  ]

  const showAll = () => {
    for (const b of bound) b.refresh()
    for (const r of rows) {
      h.setValue(r.slider, valueToSlider(params[r.key] * 100, SLIDER_SPEC, SLIDER_RANGE))
      setLabel(h, r.text, describeStretch(params.mode, params[r.key]))
      const time = params.mode === 'time'
      h.setEnabled(r.transpose, !time)
      h.setValue(r.transpose, time ? 'none' : transposeLabel(params[r.key]))
      h.setEnabled(r.length, params.mode !== 'pitch' && seconds > 0)
    }
    setLabel(h, ID.initialLabel, params.gliding ? 'Initial %' : 'Stretch %')
    selectRadio(h, [ID.time, ID.pitch, ID.resample], MODES.indexOf(params.mode))
    selectRadio(h, [ID.low, ID.medium, ID.high], PRECISIONS.indexOf(params.precision))
    const splicing = params.mode !== 'resample' && !params.autoDefaults
    h.setEnabled(ID.splicing, splicing)
    h.setEnabled(ID.overlap, splicing)
  }
  const set = (patch: Partial<StretchSettings>) => {
    params = withAutoDefaults({ ...params, ...patch })
    showAll()
  }
  const setRatio = (key: RatioKey, ratio: number) => {
    const r = clamp(ratio, STRETCH_RATIO_MIN, STRETCH_RATIO_MAX)
    set(params.gliding ? { [key]: r } : { initialRatio: r, finalRatio: r })
  }

  for (const r of rows) {
    bound.push(
      bindNumber(
        h,
        r.ratio,
        RATIO_SPEC,
        () => params[r.key] * 100,
        (v) => setRatio(r.key, v / 100),
      ),
      bindNumber(
        h,
        r.length,
        LENGTH_SPEC,
        () => lengthFor(params, params[r.key], frames, ctx.sampleRate),
        (v) => {
          const ratio = ratioForLength(params.mode, v, seconds)
          if (ratio !== null) setRatio(r.key, ratio)
        },
      ),
    )
    h.setRange(r.slider, SLIDER_RANGE.min, SLIDER_RANGE.max)
    h.onCommand(r.slider, (pos) => setRatio(r.key, sliderToValue(Number(pos), SLIDER_SPEC, SLIDER_RANGE) / 100))
    h.onCommand(r.transpose, (v) => {
      const ratio = ratioForTranspose(String(v))
      if (ratio !== null && params.mode !== 'time') setRatio(r.key, ratio)
    })
  }
  bound.push(
    bindNumber(
      h,
      ID.splicing,
      SPLICING_SPEC,
      () => params.spliceHz,
      (v) => set({ spliceHz: v }),
    ),
    bindNumber(
      h,
      ID.overlap,
      OVERLAP_SPEC,
      () => Math.round(params.overlap * 100),
      (v) => set({ overlap: v / 100 }),
    ),
    bindCheck(
      h,
      ID.defaults,
      () => params.autoDefaults,
      (v) => set({ autoDefaults: v }),
    ),
  )
  onRadio(h, [ID.time, ID.pitch, ID.resample], (i) => set({ mode: MODES[i] }))
  onRadio(h, [ID.low, ID.medium, ID.high], (i) => set({ precision: PRECISIONS[i] }))

  h.onTabChange((tab) => {
    const gliding = tab === 1
    if (gliding === params.gliding) return
    set(gliding ? { gliding } : { gliding, finalRatio: params.initialRatio })
  })
  const showTab = () => {
    if (h.tab !== (params.gliding ? 1 : 0)) h.selectTab(params.gliding ? 1 : 0)
  }

  mountPreview(h, ctx.preview, ID, () => stretchPreviewSteps(params))

  h.onCommand(ID.ok, () => {
    const chain = stretchSteps(params)
    h.close('close')
    ctx.run(chain, 'Stretch')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'stretch',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      // Presets don't hold "Choose appropriate defaults", so the box keeps its state.
      params = withAutoDefaults({ ...structuredClone(p), autoDefaults: params.autoDefaults })
      showTab()
      showAll()
    },
    status: ctx.status,
  })
  showTab()
  showAll()
  return h
}
