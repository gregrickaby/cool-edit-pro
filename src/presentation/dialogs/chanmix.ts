// Channel Mixer (chanmix/500): how much of the old left and right goes into each new channel.
// The chanmix/555 template is the same four groups without the buttons, for the Multitrack rack, so it isn't used.
// Mono files can't set the new right channel, and the effect leaves them alone.

import type { ChannelMixerParams, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, lock, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import { sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  bypass: 111,
  presets: 1024,
  leftSlider: [226, 227],
  leftEdit: [228, 229],
  leftInvert: 238,
  rightSlider: [236, 233],
  rightEdit: [234, 235],
  rightInvert: 239,
}

/** Percent of an old channel that goes into a new one. A negative amount subtracts it. */
export const MIX_SLIDER_SPEC: ValueSpec = { min: -100, max: 100, decimals: 0 }
export const MIX_EDIT_SPEC: ValueSpec = { min: -1000, max: 1000, decimals: 2 }

export interface NewChannel {
  /** Percent of the old left channel. */
  fromL: number
  /** Percent of the old right channel. */
  fromR: number
  invert: boolean
}

export interface MixerState {
  left: NewChannel
  right: NewChannel
}

export const defaultMixer = (): MixerState => ({
  left: { fromL: 100, fromR: 0, invert: false },
  right: { fromL: 0, fromR: 100, invert: false },
})

/** The settings the DSP runs for the dialog's state. */
export function mixerParams(s: MixerState): ChannelMixerParams {
  return {
    leftFromLeft: s.left.fromL * 0.01,
    leftFromRight: s.left.fromR * 0.01,
    rightFromLeft: s.right.fromL * 0.01,
    rightFromRight: s.right.fromR * 0.01,
    invertLeft: s.left.invert,
    invertRight: s.right.invert,
  }
}

/** The dialog's state for a preset. */
export function mixerState(p: ChannelMixerParams): MixerState {
  return {
    left: { fromL: p.leftFromLeft * 100, fromR: p.leftFromRight * 100, invert: p.invertLeft },
    right: { fromL: p.rightFromLeft * 100, fromR: p.rightFromRight * 100, invert: p.invertRight },
  }
}

export const openChannelMixer: EffectDialogOpener = (ctx) => {
  let s = defaultMixer()
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })
  const bound: Bound[] = []

  const bindMix = (slider: number, edit: number, get: () => number, set: (v: number) => void): Bound => {
    const range = sliderRange(MIX_SLIDER_SPEC)
    h.setRange(slider, range.min, range.max)
    const syncSlider = () => h.setValue(slider, valueToSlider(get(), MIX_SLIDER_SPEC, range))
    const box = bindNumber(h, edit, MIX_EDIT_SPEC, get, (v) => {
      set(v)
      syncSlider()
    })
    h.onCommand(slider, (pos) => {
      set(sliderToValue(Number(pos), MIX_SLIDER_SPEC, range))
      box.refresh()
    })
    syncSlider()
    return {
      refresh() {
        box.refresh()
        syncSlider()
      },
    }
  }

  const groups = [
    { side: 'left', sliders: ID.leftSlider, edits: ID.leftEdit, invert: ID.leftInvert },
    { side: 'right', sliders: ID.rightSlider, edits: ID.rightEdit, invert: ID.rightInvert },
  ] as const
  for (const { side, sliders, edits, invert } of groups) {
    const keys = ['fromL', 'fromR'] as const
    keys.forEach((key, i) => {
      bound.push(
        bindMix(
          sliders[i],
          edits[i],
          () => s[side][key],
          (v) => {
            s[side][key] = v
          },
        ),
      )
    })
    bound.push(
      bindCheck(
        h,
        invert,
        () => s[side].invert,
        (v) => {
          s[side].invert = v
        },
      ),
    )
  }
  if (ctx.channels !== 2) lock(h, [...ID.rightSlider, ...ID.rightEdit, ID.rightInvert])

  const steps = (): readonly EffectStep[] => {
    const params = mixerParams(s)
    return [{ effect: 'channel-mixer', params }]
  }
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Channel Mixer')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'channel-mixer',
    store: ctx.presets,
    initial: '',
    params: () => mixerParams(s),
    apply: (p) => {
      s = mixerState(p)
      for (const b of bound) b.refresh()
    },
    status: ctx.status,
  })
  return h
}
