// QuickVerb (litverb/100): room size, decay, diffusion, the two cutoffs, and the dry and wet mix.
// litverb/555 is the same controls in the narrow layout the multitrack effect rack uses.
// Each slider has its own range, and its edit box takes the range the effect clamps to, as in Cool Edit.

import { quickverbDefaults } from '../../domain/effects/quickverb.ts'
import type { QuickverbSettings } from '../../domain/effects/quickverb.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindNumber, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import { sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

export const ID = {
  room: [129, 1036],
  decay: [130, 1046],
  diffusion: [140, 1048],
  highCut: [141, 1047],
  lowCut: [142, 1038],
  dry: [138, 1039],
  wet: [139, 1040],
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

/** Room Size: the scroll bar runs 1..100. */
export const ROOM: RangePair = { slider: { ...whole(1, 100), slider: { min: 1, max: 100 } }, edit: whole(1, 100) }
export const DECAY_MS = same(20, 6000)
export const PERCENT = same(0, 100)

/** High Frequency Cutoff: the slider stops at Nyquist or 20 kHz, the box at 20 kHz. */
export const highCutHz = (sampleRate: number): RangePair => ({
  slider: whole(20, Math.max(21, Math.min(Math.trunc(sampleRate / 2), 20000))),
  edit: whole(20, 20000),
})

/** Low Frequency Cutoff: the slider stops at Nyquist or 4 kHz, the box at 20 kHz. */
export const lowCutHz = (sampleRate: number): RangePair => ({
  slider: whole(20, Math.max(21, Math.min(Math.trunc(sampleRate / 2), 4000))),
  edit: whole(20, 20000),
})

type Key = keyof QuickverbSettings

export const openQuickVerb: EffectDialogOpener = (ctx) => {
  let params: QuickverbSettings = { ...quickverbDefaults }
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

  slider(ID.room, ROOM, 'roomSize')
  slider(ID.decay, DECAY_MS, 'decayMs')
  slider(ID.diffusion, PERCENT, 'diffusionPercent')
  slider(ID.highCut, highCutHz(ctx.sampleRate), 'highCutHz')
  slider(ID.lowCut, lowCutHz(ctx.sampleRate), 'lowCutHz')
  slider(ID.dry, PERCENT, 'dryPercent')
  slider(ID.wet, PERCENT, 'wetPercent')

  h.setValue(ID.bypass, false)
  const steps = (): readonly EffectStep[] => [{ effect: 'quickverb', params: { ...params } }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'QuickVerb')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'quickverb',
    store: ctx.presets,
    initial: '',
    params: () => ({ ...params }),
    apply: (p) => {
      params = { ...p }
      for (const b of bound) b.refresh()
    },
    status: ctx.status,
  })
  return h
}
