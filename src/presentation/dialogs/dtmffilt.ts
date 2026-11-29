// Notch Filter (dtmffilt/100): six tones to notch, the two DTMF tone sets, one fixed attenuation, and the notch width.
// The fields have no limits in Cool Edit, so they only keep the numbers finite. The dtmffilt/555 template is the
// Multitrack version and isn't used.

import {
  NOTCH_FILTER_WIDTHS,
  notchFilterDefaults,
  type NotchFilterSettings,
  type NotchFilterWidth,
} from '../../domain/effects/notch-filter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 1040,
  purchase: 1041,
  help: 1058,
  bypass: 1064,
  fixed: 1036,
  fixedDb: 1039,
  lowerCheck: 1046,
  lowerDb: 1045,
  upperCheck: 1050,
  upperDb: 1047,
  width: 1063,
  presets: 1059,
}

/** The six tone rows: the check box, the Hz field and the dB field. */
export const TONE_IDS: readonly { check: number; hz: number; db: number }[] = [
  { check: 1055, hz: 1034, db: 1048 },
  { check: 1056, hz: 1035, db: 1049 },
  { check: 1057, hz: 1037, db: 1051 },
  { check: 1060, hz: 1038, db: 1052 },
  { check: 1061, hz: 1042, db: 1053 },
  { check: 1062, hz: 1043, db: 1054 },
]

export const WIDTH_LABELS: readonly string[] = ['Narrow', 'Very Narrow', 'Super Narrow']

/** What a frequency field accepts: above 0 Hz, up to 1 MHz. */
export const HZ_SPEC: ValueSpec = { min: 0.0001, max: 1e6, decimals: 4 }
/** What an attenuation field accepts. A negative value boosts the tone. */
export const DB_SPEC: ValueSpec = { min: -1e6, max: 1e6, decimals: 4 }

/** The width at a Notch Width list index, or null outside the list. */
export const widthAt = (index: number): NotchFilterWidth | null => NOTCH_FILTER_WIDTHS[index] ?? null

/** The dB a tone's field shows: the fixed value while Fix Attenuations is on. */
export const toneDbShown = (p: NotchFilterSettings, i: number): number =>
  p.fixAttenuation ? p.fixedAttenuationDb : p.tones[i].attenuationDb

/** Sets tone `i`'s fields, keeping the rest. */
export function withTone(
  p: NotchFilterSettings,
  i: number,
  change: Partial<NotchFilterSettings['tones'][number]>,
): NotchFilterSettings {
  return { ...p, tones: p.tones.map((t, k) => (k === i ? { ...t, ...change } : t)) }
}

export const steps = (p: NotchFilterSettings): EffectStep[] => [{ effect: 'notch-filter', params: structuredClone(p) }]

export const openNotch: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)
  let params: NotchFilterSettings = structuredClone(notchFilterDefaults)

  const bound: Bound[] = []
  const sync = () => {
    TONE_IDS.forEach((ids) => h.setEnabled(ids.db, !params.fixAttenuation))
    for (const b of bound) b.refresh()
  }

  bound.push(
    bindCheck(
      h,
      ID.fixed,
      () => params.fixAttenuation,
      (v) => {
        params = { ...params, fixAttenuation: v }
        sync()
      },
    ),
    bindNumber(
      h,
      ID.fixedDb,
      DB_SPEC,
      () => params.fixedAttenuationDb,
      (v) => {
        params = { ...params, fixedAttenuationDb: v }
        if (params.fixAttenuation) for (const ids of TONE_IDS) h.setValue(ids.db, String(v))
      },
    ),
    bindCheck(
      h,
      ID.lowerCheck,
      () => params.dtmfLower,
      (v) => (params = { ...params, dtmfLower: v }),
    ),
    bindNumber(
      h,
      ID.lowerDb,
      DB_SPEC,
      () => params.dtmfLowerAttenuationDb,
      (v) => (params = { ...params, dtmfLowerAttenuationDb: v }),
    ),
    bindCheck(
      h,
      ID.upperCheck,
      () => params.dtmfUpper,
      (v) => (params = { ...params, dtmfUpper: v }),
    ),
    bindNumber(
      h,
      ID.upperDb,
      DB_SPEC,
      () => params.dtmfUpperAttenuationDb,
      (v) => (params = { ...params, dtmfUpperAttenuationDb: v }),
    ),
  )
  TONE_IDS.forEach((ids, i) => {
    bound.push(
      bindCheck(
        h,
        ids.check,
        () => params.tones[i].enabled,
        (v) => (params = withTone(params, i, { enabled: v })),
      ),
      bindNumber(
        h,
        ids.hz,
        HZ_SPEC,
        () => params.tones[i].frequencyHz,
        (v) => (params = withTone(params, i, { frequencyHz: v })),
      ),
      bindNumber(
        h,
        ids.db,
        DB_SPEC,
        () => toneDbShown(params, i),
        (v) => {
          if (!params.fixAttenuation) params = withTone(params, i, { attenuationDb: v })
        },
      ),
    )
  })

  const showWidth = () => h.setOptions(ID.width, WIDTH_LABELS, NOTCH_FILTER_WIDTHS.indexOf(params.width))
  showWidth()
  h.onCommand(ID.width, () => {
    const el = h.control(ID.width)
    const w = el instanceof HTMLSelectElement ? widthAt(el.selectedIndex) : null
    if (w) params = { ...params, width: w }
  })

  const chain = () => steps(params)
  mountPreview(h, ctx.preview, ID, chain)

  h.onCommand(ID.ok, () => {
    const run = chain()
    h.close('close')
    ctx.run(run, 'Notch Filter')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'notch-filter',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      showWidth()
      sync()
    },
    status: ctx.status,
  })
  sync()
  return h
}
