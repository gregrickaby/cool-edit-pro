// Normalize (normal/500): peak level in % or dB, DC Bias Adjust with its offset, and the Normalize to check box.
// L/R Equally works on stereo files and is off and unchecked on mono, as in Cool Edit.

import { normalize } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, lock, setLabel } from './bind.ts'
import { clamp, dbToFraction, formatNumber, fractionToDb, parseNumber } from './common.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  help: 300,
  value: 110,
  unit: 1024,
  decibels: 111,
  equally: 104,
  dcBias: 105,
  dcValue: 109,
  normalizeTo: 1025,
}

const PERCENT_DECIMALS = 2
const DB_DECIMALS = 3
const DC_DECIMALS = 9
const LEVEL_FLOOR = 1e-12
// A DC offset beyond full scale only makes the gain negative.
const DC_MAX_PERCENT = 100

const roundTo = (v: number, decimals: number) => Math.round(v * 10 ** decimals) / 10 ** decimals

/** The edit box text for a level (a fraction of full scale), in % or dB, rounded as Cool Edit shows it. */
export function levelText(fraction: number, decibels: boolean): string {
  return decibels
    ? formatNumber(fractionToDb(Math.max(fraction, LEVEL_FLOOR)), DB_DECIMALS)
    : formatNumber(fraction * 100, PERCENT_DECIMALS)
}

/** The level (a fraction of full scale) the box text stands for, rounded to what the box shows. Text with no number is 0. */
export function parseLevel(text: string, decibels: boolean): number {
  const v = parseNumber(text) ?? 0
  return decibels
    ? dbToFraction(roundTo(v, DB_DECIMALS))
    : Math.round(v * 10 ** PERCENT_DECIMALS) / 10 ** (PERCENT_DECIMALS + 2)
}

/** The edit box text for a DC offset (a fraction of full scale), in %. */
export function dcText(fraction: number): string {
  return formatNumber(fraction * 100, DC_DECIMALS)
}

/** The DC offset (a fraction of full scale) the box text stands for, within full scale either way. Text with no number is 0. */
export function parseDc(text: string): number {
  return clamp(parseNumber(text) ?? 0, -DC_MAX_PERCENT, DC_MAX_PERCENT) / 100
}

export const openNormalize: EffectDialogOpener = (ctx) => {
  let fraction = normalize.peakFraction
  let decibels = false
  let levelBox = levelText(fraction, decibels)
  let dcBox = dcText(normalize.dcTarget)
  let equal = normalize.equalChannels
  let dcAdjust = normalize.dcAdjust
  let normalizeTo = normalize.normalizeTo
  const h = openDialog(ctx.key, { disabled: ctx.canRun ? [] : [ID.ok] })
  const stereo = ctx.channels === 2
  lock(h, [ID.help, ...(stereo ? [] : [ID.equally])])
  if (stereo)
    bindCheck(
      h,
      ID.equally,
      () => equal,
      (v) => {
        equal = v
      },
    )
  else h.setValue(ID.equally, false)

  const refresh = () => {
    h.setValue(ID.value, levelBox)
    setLabel(h, ID.unit, decibels ? 'dB' : '%')
  }
  const syncEnabled = () => {
    h.setEnabled(ID.value, normalizeTo)
    h.setEnabled(ID.dcValue, dcAdjust)
  }
  // The box is the source of truth: reading it stores the rounded level and shows that value again.
  const readLevel = () => {
    fraction = parseLevel(levelBox, decibels)
    levelBox = levelText(fraction, decibels)
  }
  h.onCommand(ID.value, (text) => {
    levelBox = String(text)
  })
  h.onCommand(ID.dcValue, (text) => {
    dcBox = String(text)
  })
  h.control(ID.value)?.addEventListener('blur', () => {
    readLevel()
    refresh()
  })
  bindCheck(
    h,
    ID.decibels,
    () => decibels,
    (v) => {
      readLevel()
      decibels = v
      levelBox = levelText(fraction, decibels)
      refresh()
    },
  )
  bindCheck(
    h,
    ID.normalizeTo,
    () => normalizeTo,
    (v) => {
      normalizeTo = v
      syncEnabled()
    },
  )
  bindCheck(
    h,
    ID.dcBias,
    () => dcAdjust,
    (v) => {
      dcAdjust = v
      syncEnabled()
    },
  )
  h.setValue(ID.dcValue, dcBox)
  refresh()
  syncEnabled()

  h.onCommand(ID.ok, () => {
    if (!normalizeTo && !dcAdjust) {
      ctx.status('Check Normalize to or DC Bias Adjust.')
      return
    }
    readLevel()
    const dcTarget = parseDc(dcBox)
    h.close('close')
    const label = normalizeTo
      ? decibels
        ? `Normalize to ${levelText(fraction, true)} dB`
        : 'Normalize'
      : 'DC Bias Adjust'
    ctx.run(
      [
        {
          effect: 'normalize',
          params: {
            peakFraction: fraction,
            equalChannels: equal,
            dcAdjust,
            dcTarget: dcAdjust ? dcTarget : 0,
            normalizeTo,
          },
        },
      ],
      label,
    )
  })
  return h
}
