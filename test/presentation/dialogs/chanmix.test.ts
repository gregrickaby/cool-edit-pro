import { test } from 'node:test'
import assert from 'node:assert/strict'
import { channelMixerDefaults } from '../../../src/domain/effects/channel-mixer.ts'
import {
  MIX_EDIT_SPEC,
  MIX_SLIDER_SPEC,
  defaultMixer,
  mixerParams,
  mixerState,
} from '../../../src/presentation/dialogs/chanmix.ts'

test('the default dialog runs the default settings', () => {
  assert.deepEqual(mixerParams(defaultMixer()), channelMixerDefaults)
})

test('percent in the dialog is a fraction in the settings, and Invert stays its own flag', () => {
  const s = defaultMixer()
  s.left = { fromL: 50, fromR: -50, invert: true }
  assert.deepEqual(mixerParams(s), {
    ...channelMixerDefaults,
    leftFromLeft: 0.5,
    leftFromRight: -0.5,
    invertLeft: true,
  })
})

test('a preset fills the dialog in percent', () => {
  const p = { ...channelMixerDefaults, rightFromLeft: -0.6, rightFromRight: 2.5, invertRight: true }
  assert.deepEqual(mixerState(p).right, { fromL: -60, fromR: 250, invert: true })
  assert.deepEqual(mixerParams(mixerState(p)), p)
})

test('sliders run from -100 % to 100 %, and the edit boxes take up to 1000 %', () => {
  assert.deepEqual([MIX_SLIDER_SPEC.min, MIX_SLIDER_SPEC.max], [-100, 100])
  assert.deepEqual([MIX_EDIT_SPEC.min, MIX_EDIT_SPEC.max], [-1000, 1000])
})
