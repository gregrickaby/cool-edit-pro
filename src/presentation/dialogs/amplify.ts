// Amplify (amplify/500): the Constant Amplification and Fade pages, DC bias, and the L/R and dB options.
// Calculate Now and Find Zero Now measure the selection, or the whole file when nothing is selected.

import { amplifyDbToGain, amplifyGainToDb, amplifyPeakGains, amplifyZeroDc } from '../../domain/effects/amplify.ts'
import type { AmplifyParams, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, lock, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, parseNumber, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { SliderRange, ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import { measuring } from './measure.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 1024,
  bypass: 1049,
  presets: 1043,
  initialLabel: 151,
  initialSlider: [204, 205],
  initialEdit: [100, 101],
  initialUnit: [1034, 1035],
  finalSlider: [206, 207],
  finalEdit: [102, 103],
  finalUnit: [1036, 1037],
  fadeKind: [1031, 1032],
  dbView: 108,
  lock: 104,
  dcBias: 105,
  dcEdit: [109, 111],
  dcMode: [1044, 1045],
  findZero: 107,
  peak: 110,
  calculate: 106,
  purchase: 4,
}

/** Controls that only the Fade page shows. */
const FADE_IDS = [165, 206, 173, 102, 1036, 207, 174, 103, 1037, 1031, 1032]

/** The edit boxes take up to this many percent. The sliders stop at `AMP_SLIDER_MAX_PERCENT`. */
export const AMP_MAX_PERCENT = 16_025_040
export const AMP_SLIDER_MAX_PERCENT = 300
const AMP_EDIT_DB = 245
const AMP_SLIDER_PERCENT: ValueSpec = {
  min: 0,
  max: AMP_SLIDER_MAX_PERCENT,
  decimals: 2,
  slider: { min: 0, max: AMP_SLIDER_MAX_PERCENT * 100 },
}
const AMP_SLIDER_DB: ValueSpec = { min: -96, max: 48, decimals: 2, slider: { min: -9600, max: 4800 } }
const DC_PERCENT: ValueSpec = { min: -200, max: 200, decimals: 2 }
const PEAK_PERCENT: ValueSpec = { min: 0, max: 1000, decimals: 1 }
const DECIMALS = 2

// Calculate Now and Find Zero Now fill the edit boxes rounded to 2 decimals, as Cool Edit shows them.
const round2 = (v: number) => Number(v.toFixed(DECIMALS))

export interface Pair {
  l: number
  r: number
}

export interface AmplifyState {
  /** Percent. The Constant Amplification page edits this pair. */
  initial: Pair
  /** Percent. Only the Fade page shows it. */
  final: Pair
  logFades: boolean
  /** Left and right move together. */
  locked: boolean
  dbView: boolean
  dcOn: boolean
  /** DC offset in percent. */
  dc: Pair
  dcAbsolute: boolean
  peakPercent: number
}

export const defaultAmplify = (): AmplifyState => ({
  initial: { l: 100, r: 100 },
  final: { l: 100, r: 100 },
  logFades: false,
  locked: true,
  dbView: true,
  dcOn: false,
  dc: { l: 0, r: 0 },
  dcAbsolute: true,
  peakPercent: 100,
})

/** The edit box text for an amplification in percent, shown as % or dB. 0 % shows as the -240 dB floor. */
export function ampText(percent: number, db: boolean): string {
  if (!db) return formatNumber(clamp(percent, 0, AMP_MAX_PERCENT), DECIMALS)
  return formatNumber(clamp(amplifyGainToDb(percent * 0.01), -AMP_EDIT_DB, AMP_EDIT_DB), DECIMALS)
}

/** The amplification in percent typed in an edit box, in % or dB, clamped to the box's range. Null if the text has no number. */
export function parseAmp(text: string, db: boolean): number | null {
  const v = parseNumber(text)
  if (v === null) return null
  if (!db) return clamp(v, 0, AMP_MAX_PERCENT)
  return amplifyDbToGain(clamp(v, -AMP_EDIT_DB, AMP_EDIT_DB)) * 100
}

/** The amplification sliders' positions: 0 to 300 % or -96 to +48 dB, in steps of 0.01. */
export function ampSliderRange(db: boolean): SliderRange {
  return sliderRange(db ? AMP_SLIDER_DB : AMP_SLIDER_PERCENT)
}

/** The slider position of an amplification in percent. */
export function ampSliderPosition(percent: number, db: boolean): number {
  return db
    ? valueToSlider(amplifyGainToDb(percent * 0.01), AMP_SLIDER_DB, ampSliderRange(true))
    : valueToSlider(percent, AMP_SLIDER_PERCENT, ampSliderRange(false))
}

/** The amplification in percent at a slider position. */
export function ampFromSlider(position: number, db: boolean): number {
  return db
    ? amplifyDbToGain(sliderToValue(position, AMP_SLIDER_DB, ampSliderRange(true))) * 100
    : sliderToValue(position, AMP_SLIDER_PERCENT, ampSliderRange(false))
}

/** The settings the DSP runs for the dialog's state. `fade` is whether the Fade page is showing. */
export function amplifyParams(s: AmplifyState, fade: boolean): AmplifyParams {
  return {
    mode: fade ? 'fade' : 'constant',
    initialLeft: s.initial.l * 0.01,
    initialRight: s.initial.r * 0.01,
    finalLeft: s.final.l * 0.01,
    finalRight: s.final.r * 0.01,
    lock: s.locked,
    fadeKind: s.logFades ? 'logarithmic' : 'linear',
    dcAdjust: s.dcOn,
    dcMode: s.dcAbsolute ? 'absolute' : 'differential',
    dcLeft: s.dc.l * 0.01,
    dcRight: s.dc.r * 0.01,
  }
}

/** The dialog's state for a preset. The view in dB and the peak level stay as they are in `base`. */
export function amplifyState(p: AmplifyParams, base: AmplifyState): AmplifyState {
  return {
    ...base,
    initial: { l: p.initialLeft * 100, r: p.initialRight * 100 },
    final: { l: p.finalLeft * 100, r: p.finalRight * 100 },
    logFades: p.fadeKind === 'logarithmic',
    locked: p.lock,
    dcOn: p.dcAdjust,
    dc: { l: p.dcLeft * 100, r: p.dcRight * 100 },
    dcAbsolute: p.dcMode === 'absolute',
  }
}

/** Sets one side of a pair. A locked pair sets both. Doesn't change its input. */
export function setPair(pair: Pair, side: 'l' | 'r', value: number, locked: boolean): Pair {
  return locked ? { l: value, r: value } : { ...pair, [side]: value }
}

export const openAmplify: EffectDialogOpener = (ctx) => {
  let s = defaultAmplify()
  const h = openDialog(ctx.key, {
    tabs: [{ label: 'Constant Amplification' }, { label: 'Fade', ids: FADE_IDS }],
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)

  const bound: Bound[] = []
  const sides = ['l', 'r'] as const
  const stereo = ctx.channels === 2
  if (!stereo) {
    s.locked = true
    lock(h, [ID.lock])
  }
  const ampField = (edit: number, slider: number, pairOf: () => Pair, key: 'initial' | 'final', side: 'l' | 'r') => {
    const get = () => pairOf()[side]
    const set = (v: number) => {
      s[key] = setPair(s[key], side, v, s.locked)
      refresh()
    }
    h.onCommand(edit, (text) => {
      const v = parseAmp(String(text), s.dbView)
      if (v !== null) set(v)
    })
    h.control(edit)?.addEventListener('blur', () => bound.forEach((b) => b.refresh()))
    h.onCommand(slider, (pos) => set(ampFromSlider(Number(pos), s.dbView)))
    bound.push({
      refresh() {
        h.setValue(edit, ampText(get(), s.dbView))
        const range = ampSliderRange(s.dbView)
        h.setRange(slider, range.min, range.max)
        h.setValue(slider, ampSliderPosition(get(), s.dbView))
      },
    })
  }
  sides.forEach((side, i) => {
    ampField(ID.initialEdit[i], ID.initialSlider[i], () => s.initial, 'initial', side)
    ampField(ID.finalEdit[i], ID.finalSlider[i], () => s.final, 'final', side)
  })

  const dcSpec = DC_PERCENT
  sides.forEach((side, i) => {
    bound.push(
      bindNumber(
        h,
        ID.dcEdit[i],
        dcSpec,
        () => s.dc[side],
        (v) => {
          s.dc = setPair(s.dc, side, v, s.locked)
          refresh()
        },
      ),
    )
  })
  bound.push(
    bindNumber(
      h,
      ID.peak,
      PEAK_PERCENT,
      () => s.peakPercent,
      (v) => {
        s.peakPercent = v
      },
    ),
  )

  const refresh = () => {
    for (const b of bound) b.refresh()
    const unit = s.dbView ? 'dB' : '%'
    for (const id of [...ID.initialUnit, ...ID.finalUnit]) setLabel(h, id, unit)
    const rightOn = !s.locked
    for (const id of [ID.initialEdit[1], ID.initialSlider[1], ID.finalEdit[1], ID.finalSlider[1]]) {
      h.setEnabled(id, rightOn)
    }
    h.setEnabled(ID.dcEdit[0], s.dcOn)
    h.setEnabled(ID.dcEdit[1], s.dcOn && rightOn)
    for (const id of ID.dcMode) h.setEnabled(id, s.dcOn)
    h.setEnabled(ID.calculate, ctx.canRun)
    h.setEnabled(ID.findZero, ctx.canRun && s.dcOn && !s.dcAbsolute)
    setLabel(h, ID.initialLabel, h.tab === 1 ? 'Initial Amplification' : 'Amplification')
  }

  bound.push(
    bindCheck(
      h,
      ID.dbView,
      () => s.dbView,
      (v) => {
        s.dbView = v
        refresh()
      },
    ),
    bindCheck(
      h,
      ID.lock,
      () => s.locked,
      (v) => {
        s.locked = v
        if (v) {
          s.initial = { l: s.initial.l, r: s.initial.l }
          s.final = { l: s.final.l, r: s.final.l }
          s.dc = { l: s.dc.l, r: s.dc.l }
        }
        refresh()
      },
    ),
    bindCheck(
      h,
      ID.dcBias,
      () => s.dcOn,
      (v) => {
        s.dcOn = v
        refresh()
      },
    ),
    {
      refresh() {
        selectRadio(h, ID.fadeKind, s.logFades ? 1 : 0)
        selectRadio(h, ID.dcMode, s.dcAbsolute ? 0 : 1)
      },
    },
  )
  onRadio(h, ID.fadeKind, (i) => {
    s.logFades = i === 1
  })
  onRadio(h, ID.dcMode, (i) => {
    s.dcAbsolute = i === 0
    refresh()
  })

  h.onCommand(
    ID.calculate,
    () =>
      void measuring(() => {
        const g = amplifyPeakGains(ctx.targetAudio(), s.peakPercent * 0.01, s.locked)
        const shown = (gain: number) =>
          s.dbView ? amplifyDbToGain(round2(amplifyGainToDb(gain))) * 100 : round2(gain * 100)
        const pair = { l: shown(g.left), r: shown(g.right) }
        s.initial = pair
        s.final = pair
        refresh()
      }, ctx.status),
  )
  h.onCommand(
    ID.findZero,
    () =>
      void measuring(() => {
        const dc = amplifyZeroDc(ctx.targetAudio(), s.initial.l * 0.01, s.initial.r * 0.01, s.locked)
        s.dc = { l: round2(dc.left * 100), r: round2(dc.right * 100) }
        refresh()
      }, ctx.status),
  )
  h.onTabChange(refresh)

  const steps = (): readonly EffectStep[] => {
    const params = amplifyParams(s, h.tab === 1)
    return [{ effect: 'amplify', params }]
  }
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Amplify')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'amplify',
    store: ctx.presets,
    initial: '',
    params: () => amplifyParams(s, h.tab === 1),
    apply: (p) => {
      s = amplifyState(p, s)
      if (!stereo) s.locked = true
      h.selectTab(p.mode === 'fade' ? 1 : 0)
      refresh()
    },
    status: ctx.status,
  })
  refresh()
  return h
}
