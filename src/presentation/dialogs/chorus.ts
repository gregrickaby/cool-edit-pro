// Chorus (chorus/500): voice characteristics, stereo chorus mode, and the dry and wet output.
// Template 555 is the multitrack layout of the same controls and isn't used here.

import { chorusDefaults } from '../../domain/effects/chorus.ts'
import type { ChorusParams, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import { sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'

type NumberKey = {
  [K in keyof ChorusParams]: ChorusParams[K] extends number ? K : never
}[keyof ChorusParams]

const PERCENT_KEYS: ReadonlySet<NumberKey> = new Set(['feedback', 'dry', 'wet', 'fieldWidth'])

export interface ChorusRow {
  key: NumberKey
  edit: number
  /** What the edit box accepts, in shown units. */
  field: ValueSpec
  /** The scroll bar and the shown range it covers, or null for an edit box alone. */
  slider: { id: number; spec: ValueSpec } | null
}

/** Edit limits are the ones Cool Edit checks. Each scroll bar runs in steps of 0.1 or 0.01 of the shown unit. */
export const CHORUS_ROWS: readonly ChorusRow[] = [
  { key: 'voices', edit: 110, field: { min: 1, max: 12, decimals: 0 }, slider: null },
  {
    key: 'maxDelayMs',
    edit: 234,
    field: { min: 0.01, max: 300, decimals: 2 },
    slider: { id: 236, spec: { min: 0.1, max: 50, decimals: 1, slider: { min: 1, max: 500 } } },
  },
  {
    key: 'delayRateHz',
    edit: 240,
    field: { min: 0.1, max: 80, decimals: 2 },
    slider: { id: 237, spec: { min: 0.05, max: 12, decimals: 2, slider: { min: 5, max: 1200 } } },
  },
  {
    key: 'feedback',
    edit: 242,
    field: { min: 0, max: 120, decimals: 1 },
    slider: { id: 241, spec: { min: 0, max: 50, decimals: 1, slider: { min: 0, max: 500 } } },
  },
  {
    key: 'spreadMs',
    edit: 248,
    field: { min: 0, max: 250, decimals: 1 },
    slider: { id: 247, spec: { min: 0, max: 200, decimals: 1, slider: { min: 0, max: 2000 } } },
  },
  {
    key: 'vibratoDepthDb',
    edit: 252,
    field: { min: 0, max: 20, decimals: 1 },
    slider: { id: 251, spec: { min: 0, max: 15, decimals: 1, slider: { min: 0, max: 150 } } },
  },
  {
    key: 'vibratoRateHz',
    edit: 254,
    field: { min: 0.1, max: 80, decimals: 2 },
    slider: { id: 253, spec: { min: 0.05, max: 30, decimals: 2, slider: { min: 5, max: 3000 } } },
  },
  {
    key: 'fieldWidth',
    edit: 250,
    field: { min: 0, max: 100, decimals: 1 },
    slider: { id: 249, spec: { min: 0, max: 100, decimals: 1, slider: { min: 0, max: 1000 } } },
  },
  {
    key: 'dry',
    edit: 244,
    field: { min: 0, max: 1000, decimals: 1 },
    slider: { id: 243, spec: { min: 0, max: 200, decimals: 1, slider: { min: 0, max: 2000 } } },
  },
  {
    key: 'wet',
    edit: 246,
    field: { min: 0, max: 1000, decimals: 1 },
    slider: { id: 245, spec: { min: 0, max: 200, decimals: 1, slider: { min: 0, max: 2000 } } },
  },
]

const isPercent = (key: NumberKey) => PERCENT_KEYS.has(key)

/** The number the dialog shows for a stored value: fractions as percent. */
export const shownValue = (key: NumberKey, stored: number): number =>
  isPercent(key) ? Math.round(stored * 100 * 1e9) / 1e9 : stored

/** The stored value for a shown number: percent back to a fraction. */
export const storedValue = (key: NumberKey, shown: number): number => (isPercent(key) ? shown / 100 : shown)

const ID = {
  ok: 1,
  preview: 3,
  purchase: 4,
  help: 300,
  bypass: 1026,
  presets: 1027,
  average: 111,
  binaural: 112,
  quality: 1028,
}

export const openChorus: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)
  let params: ChorusParams = structuredClone(chorusDefaults)

  const bound: Bound[] = CHORUS_ROWS.map((r) => {
    const get = () => shownValue(r.key, params[r.key])
    const set = (v: number) => {
      params = { ...params, [r.key]: storedValue(r.key, v) }
    }
    const slider = r.slider
    if (!slider) return bindNumber(h, r.edit, r.field, get, set)
    const range = sliderRange(slider.spec)
    h.setRange(slider.id, range.min, range.max)
    const syncSlider = () => h.setValue(slider.id, valueToSlider(get(), slider.spec, range))
    const edit = bindNumber(h, r.edit, r.field, get, (v) => {
      set(v)
      syncSlider()
    })
    h.onCommand(slider.id, (pos) => {
      set(sliderToValue(Number(pos), slider.spec, range))
      edit.refresh()
    })
    syncSlider()
    return {
      refresh() {
        edit.refresh()
        syncSlider()
      },
    }
  })
  const check = (id: number, key: 'averageChannels' | 'binauralCues' | 'highQuality') =>
    bindCheck(
      h,
      id,
      () => params[key],
      (v) => {
        params = { ...params, [key]: v }
      },
    )
  bound.push(check(ID.average, 'averageChannels'), check(ID.binaural, 'binauralCues'), check(ID.quality, 'highQuality'))

  if (ctx.channels < 2) {
    const field = CHORUS_ROWS.find((r) => r.key === 'fieldWidth')
    for (const id of [ID.average, ID.binaural, field?.edit, field?.slider?.id]) {
      if (id !== undefined) h.setEnabled(id, false)
    }
  }

  const steps = (): readonly EffectStep[] => [{ effect: 'chorus', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Chorus')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'chorus',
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
