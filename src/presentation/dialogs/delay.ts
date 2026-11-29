// Delay (delay/500): a delay, a mix and an invert box for each channel.
// Template 555 is the multitrack layout of the same controls and isn't used here.
// The Mixing slider has Original (Dry) at the left and Delayed at the right, and its box shows the delayed share.

import { delayDefaults } from '../../domain/effects/delay.ts'
import type { DelayParams, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindSlider, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'

/** Cool Edit's Delay scroll bars run -5000..5000 in 1 ms steps. */
export const DELAY_MS: ValueSpec = { min: -5000, max: 5000, decimals: 3 }
/** The Mixing scroll bars run 0..100 in steps of 1, the same number as the box. */
export const MIX_PERCENT: ValueSpec = { min: 0, max: 100, decimals: 0 }

/** The delay a typed or dragged value becomes: the nearest whole number of samples, back in ms. */
export function snapDelayMs(ms: number, sampleRate: number): number {
  const samples = Math.round(sampleRate * ms * 0.001) + 0
  return (samples * 1000) / sampleRate
}

/** The delayed and original shares of a mix value, in percent. */
export function mixShares(mixPercent: number): { delayed: number; original: number } {
  return { delayed: mixPercent, original: 100 - mixPercent }
}

export const DELAY_CHANNELS = [
  {
    delay: 'leftDelayMs',
    mix: 'leftMixPercent',
    inv: 'leftInvert',
    delaySlider: 226,
    delayEdit: 228,
    mixSlider: 227,
    mixEdit: 229,
    invert: 238,
  },
  {
    delay: 'rightDelayMs',
    mix: 'rightMixPercent',
    inv: 'rightInvert',
    delaySlider: 236,
    delayEdit: 234,
    mixSlider: 233,
    mixEdit: 235,
    invert: 239,
  },
] as const

const ID = { ok: 1, preview: 3, help: 300, bypass: 111, presets: 1025 }

export const openDelay: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  let params: DelayParams = structuredClone(delayDefaults)

  const patch = (p: Partial<DelayParams>) => {
    params = { ...params, ...p }
  }
  const bound: Bound[] = []
  for (const c of DELAY_CHANNELS) {
    bound.push(
      bindSlider(
        h,
        c.delaySlider,
        c.delayEdit,
        DELAY_MS,
        () => params[c.delay],
        (v) => {
          patch({ [c.delay]: snapDelayMs(v, ctx.sampleRate) })
        },
      ),
      bindSlider(
        h,
        c.mixSlider,
        c.mixEdit,
        MIX_PERCENT,
        () => params[c.mix],
        (v) => {
          patch({ [c.mix]: v })
        },
      ),
      bindCheck(
        h,
        c.invert,
        () => params[c.inv],
        (v) => {
          patch({ [c.inv]: v })
        },
      ),
    )
  }
  h.setValue(ID.bypass, false)

  if (ctx.channels < 2) {
    const r = DELAY_CHANNELS[1]
    for (const id of [r.delaySlider, r.delayEdit, r.mixSlider, r.mixEdit, r.invert]) h.setEnabled(id, false)
  }

  const steps = (): readonly EffectStep[] => [{ effect: 'delay', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Delay')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'delay',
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
