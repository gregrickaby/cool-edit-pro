// Reverb (reverb/100): total length, attack, high frequency absorption, perception, and the dry and wet mix.
// reverb/555 is the narrow layout the multitrack effect rack uses. It adds the Prepare Impulse box, which isn't implemented.
// Each slider has its own range, and its edit box takes the range the effect clamps to, as in Cool Edit.

import { reverbDefaults } from '../../domain/effects/reverb.ts'
import type { ReverbSettings } from '../../domain/effects/reverb.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import { sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

export const ID = {
  total: [129, 1036],
  attack: [130, 1037],
  absorption: [141, 1035],
  perception: [140, 1034],
  dry: [138, 1039],
  wet: [139, 1040],
  combine: 1041,
  presets: 1042,
  bypass: 1043,
  preview: 9,
  help: 1023,
  ok: 1,
} as const

/** A slider's range and the edit box's range. */
export interface RangePair {
  slider: ValueSpec
  edit: ValueSpec
}

const whole = (min: number, max: number): ValueSpec => ({ min, max, decimals: 0 })
const same = (min: number, max: number): RangePair => ({ slider: whole(min, max), edit: whole(min, max) })

/** Total Reverb Length: the slider runs 20..6000 ms, and a typed value stops at 10000. */
export const TOTAL_MS: RangePair = { slider: whole(20, 6000), edit: whole(20, 10000) }
/** Attack Time: the slider runs 0..200 ms in 0.1 ms steps, and a typed value under 2 becomes 2. */
export const ATTACK_MS: RangePair = {
  slider: { min: 0, max: 200, decimals: 1, slider: { min: 0, max: 2000 } },
  edit: { min: 2, max: 10000, decimals: 1 },
}
export const ABSORPTION_MS = same(10, 4000)
export const PERCEPTION = same(0, 200)
export const DRY_PERCENT = same(0, 200)
export const WET_PERCENT = same(0, 500)

type Key = Exclude<keyof ReverbSettings, 'combine'>

/** The step OK and Preview run. Combine only applies to stereo, so mono files run it off. */
export function reverbStep(params: ReverbSettings, channels: number): { effect: 'reverb'; params: ReverbSettings } {
  return { effect: 'reverb', params: { ...params, combine: channels >= 2 && params.combine } }
}

export const openReverb: EffectDialogOpener = (ctx) => {
  let params: ReverbSettings = { ...reverbDefaults }
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })

  const bound: Bound[] = []
  const slider = (ids: readonly [number, number], range: RangePair, key: Key) => {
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
        params = { ...params, [key]: v }
        sync()
      },
    )
    h.onCommand(sliderId, (pos) => {
      params = { ...params, [key]: sliderToValue(Number(pos), range.slider, bar) }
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

  slider(ID.total, TOTAL_MS, 'totalLengthMs')
  slider(ID.attack, ATTACK_MS, 'attackTimeMs')
  slider(ID.absorption, ABSORPTION_MS, 'hfAbsorptionMs')
  slider(ID.perception, PERCEPTION, 'perception')
  slider(ID.dry, DRY_PERCENT, 'dryPercent')
  slider(ID.wet, WET_PERCENT, 'wetPercent')

  bound.push(
    bindCheck(
      h,
      ID.combine,
      () => params.combine,
      (v) => {
        params = { ...params, combine: v }
      },
    ),
  )
  if (ctx.channels < 2) h.setEnabled(ID.combine, false)

  h.setValue(ID.bypass, false)
  const steps = (): readonly EffectStep[] => [reverbStep(params, ctx.channels)]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Reverb')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'reverb',
    store: ctx.presets,
    initial: '',
    params: () => ({ ...params }),
    apply: (p) => {
      params = { ...p, combine: params.combine }
      for (const b of bound) b.refresh()
    },
    status: ctx.status,
  })
  return h
}
