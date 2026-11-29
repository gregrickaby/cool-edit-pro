// Flanger (flange/500): the Original/Delayed mix, the delay sweep, stereo phasing, feedback, mode, and the linked rate boxes.
// The mix slider runs 0..100 and shows the delayed share. The delay sliders run 0..2000 in 0.01 ms steps, the phasing
// slider 0..360 degrees, and the feedback slider 0..1000 in 0.1 % steps. The boxes take wider values than the sliders.

import { flangerDefaults } from '../../domain/effects/flanger.ts'
import type { FlangerSettings } from '../../domain/effects/flanger.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import type { EffectStep } from '../../domain/settings.ts'

const ID = {
  mix: 223,
  originalLabel: 231,
  delayedLabel: 237,
  modeLabel: 1019,
  initialSlider: 241,
  initial: 242,
  finalSlider: 244,
  final: 245,
  phasingSlider: 247,
  phasing: 248,
  feedbackSlider: 249,
  feedback: 253,
  inverted: 125,
  special: 111,
  sinusoidal: 3037,
  frequency: 251,
  period: 252,
  cycles: 250,
  presets: 1026,
  preview: 1024,
  bypass: 1027,
  help: 300,
  ok: 1,
}

export const MIX: ValueSpec = { min: 0, max: 100, decimals: 0 }
/** The delay scroll bars: 0..20 ms in steps of 0.01 ms. */
export const DELAY_SLIDER_MS: ValueSpec = { min: 0, max: 20, decimals: 2, slider: { min: 0, max: 2000 } }
/** The delay boxes, as wide as a preset may be. */
export const DELAY_MS: ValueSpec = { min: 0, max: 200, decimals: 2 }
export const PHASING: ValueSpec = { min: 0, max: 360, decimals: 0 }
/** The feedback scroll bar: 0..100 % in steps of 0.1 %. */
export const FEEDBACK_SLIDER: ValueSpec = { min: 0, max: 100, decimals: 1, slider: { min: 0, max: 1000 } }
/** The feedback box, which also takes negative feedback. */
export const FEEDBACK: ValueSpec = { min: -100, max: 100, decimals: 1 }
export const FREQUENCY: ValueSpec = { min: 0.001, max: 1000, decimals: 3 }
export const PERIOD: ValueSpec = { min: 0.001, max: 1000, decimals: 3 }
export const CYCLES: ValueSpec = { min: 0, max: 1e6, decimals: 3 }

/** The texts over the mix slider, from the delayed share in percent. */
export function mixLabels(delayedPct: number): { original: string; delayed: string } {
  return { original: `${formatNumber(100 - delayedPct, 0)} %`, delayed: `${formatNumber(delayedPct, 0)} %` }
}

/** The name over the delayed end of the mix slider: Special EFX on reads Expanded. */
export function modeLabel(specialEfx: boolean): string {
  return specialEfx ? 'Expanded' : 'Delayed'
}

/** The ids a mono file disables: Stereo Phasing. */
export function monoDisabledIds(): number[] {
  return [ID.phasingSlider, ID.phasing]
}

export interface Rate {
  frequencyHz: number
  periodS: number
  cycles: number
}

/** The rate boxes for a frequency. Cycles are the frequency times the selection length in seconds. */
export function rateFromFrequency(hz: number, seconds: number): Rate {
  const frequencyHz = clamp(hz, FREQUENCY.min, FREQUENCY.max)
  return { frequencyHz, periodS: 1 / frequencyHz, cycles: frequencyHz * seconds }
}

/** The rate boxes for a period in seconds. */
export function rateFromPeriod(periodS: number, seconds: number): Rate {
  return rateFromFrequency(periodS > 0 ? 1 / periodS : Infinity, seconds)
}

/** The rate boxes for a cycle count over the selection. Null when there's no selection length to divide by. */
export function rateFromCycles(cycles: number, seconds: number): Rate | null {
  return seconds > 0 ? rateFromFrequency(cycles / seconds, seconds) : null
}

type NumberKey = 'initialDelaySeconds' | 'finalDelaySeconds' | 'stereoPhaseDegrees' | 'mixFraction' | 'feedbackFraction'

/** How each slider row shows a settings field: the factor from the field to the dialog's unit. */
export const ROWS: readonly {
  key: NumberKey
  slider: number
  edit: number
  scale: number
  box: ValueSpec
  bar: ValueSpec
}[] = [
  {
    key: 'initialDelaySeconds',
    slider: ID.initialSlider,
    edit: ID.initial,
    scale: 1000,
    box: DELAY_MS,
    bar: DELAY_SLIDER_MS,
  },
  {
    key: 'finalDelaySeconds',
    slider: ID.finalSlider,
    edit: ID.final,
    scale: 1000,
    box: DELAY_MS,
    bar: DELAY_SLIDER_MS,
  },
  { key: 'stereoPhaseDegrees', slider: ID.phasingSlider, edit: ID.phasing, scale: 1, box: PHASING, bar: PHASING },
  {
    key: 'feedbackFraction',
    slider: ID.feedbackSlider,
    edit: ID.feedback,
    scale: 100,
    box: FEEDBACK,
    bar: FEEDBACK_SLIDER,
  },
]

/** A settings field in the dialog's unit (ms, degrees, %). */
export const toDialog = (value: number, scale: number) => value * scale
/** A dialog value back in the settings' unit. */
export const fromDialog = (value: number, scale: number) => value / scale

export const openFlanger: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  const seconds = ctx.selectionSamples / ctx.sampleRate
  let params: FlangerSettings = structuredClone(flangerDefaults)
  const bound: Bound[] = []

  const mixRange = sliderRange(MIX)
  const mixPct = () => toDialog(params.mixFraction, 100)
  const drawMix = () => {
    const t = mixLabels(mixPct())
    setLabel(h, ID.originalLabel, t.original)
    setLabel(h, ID.delayedLabel, t.delayed)
    setLabel(h, ID.modeLabel, modeLabel(params.specialEfx))
    h.setValue(ID.mix, valueToSlider(mixPct(), MIX, mixRange))
  }
  h.setRange(ID.mix, mixRange.min, mixRange.max)
  h.onCommand(ID.mix, (pos) => {
    params = { ...params, mixFraction: fromDialog(sliderToValue(Number(pos), MIX, mixRange), 100) }
    drawMix()
  })
  bound.push({ refresh: drawMix })

  for (const r of ROWS) {
    const get = () => toDialog(params[r.key], r.scale)
    const range = sliderRange(r.bar)
    h.setRange(r.slider, range.min, range.max)
    const syncBar = () => h.setValue(r.slider, valueToSlider(get(), r.bar, range))
    const edit = bindNumber(h, r.edit, r.box, get, (v) => {
      params = { ...params, [r.key]: fromDialog(v, r.scale) }
      syncBar()
    })
    h.onCommand(r.slider, (pos) => {
      params = { ...params, [r.key]: fromDialog(sliderToValue(Number(pos), r.bar, range), r.scale) }
      edit.refresh()
    })
    syncBar()
    bound.push({
      refresh() {
        edit.refresh()
        syncBar()
      },
    })
  }

  const rate = () => rateFromFrequency(params.rateHz, seconds)
  const rateIds = [ID.frequency, ID.period, ID.cycles]
  const rateBoxes: Bound[] = [
    bindNumber(h, ID.frequency, FREQUENCY, () => params.rateHz, setFrequency),
    bindNumber(
      h,
      ID.period,
      PERIOD,
      () => rate().periodS,
      (v) => setFrequency(rateFromPeriod(v, seconds).frequencyHz),
    ),
    bindNumber(
      h,
      ID.cycles,
      CYCLES,
      () => rate().cycles,
      (v) => {
        const r = rateFromCycles(v, seconds)
        if (r) setFrequency(r.frequencyHz)
      },
    ),
  ]
  function setFrequency(hz: number) {
    params = { ...params, rateHz: clamp(hz, FREQUENCY.min, FREQUENCY.max) }
    const focused = h.root.ownerDocument.activeElement
    rateBoxes.forEach((b, i) => {
      if (focused !== h.control(rateIds[i])) b.refresh()
    })
  }
  bound.push(...rateBoxes)
  if (seconds <= 0) h.setEnabled(ID.cycles, false)

  const checks = [
    [ID.inverted, 'inverted'],
    [ID.special, 'specialEfx'],
    [ID.sinusoidal, 'sinusoidal'],
  ] as const
  for (const [id, key] of checks) {
    bound.push(
      bindCheck(
        h,
        id,
        () => params[key],
        (v) => {
          params = { ...params, [key]: v }
          drawMix()
        },
      ),
    )
  }
  drawMix()
  h.setValue(ID.bypass, false)

  if (ctx.channels < 2) for (const id of monoDisabledIds()) h.setEnabled(id, false)

  const steps = (): readonly EffectStep[] => [{ effect: 'flanger', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Flanger')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'flanger',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      for (const b of bound) b.refresh()
    },
    status: ctx.status,
  })
  return h
}
