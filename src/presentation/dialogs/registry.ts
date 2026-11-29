// Which effects have their own dialog module.

import { effects } from '../cool-edit-ui.ts'
import type { EffectEntry } from '../cool-edit-ui.ts'
import type { DialogHandle } from '../dialog.ts'
import { effectDialogKey } from '../dialog-layout.ts'
import { helpPageFor, openHelp } from '../help-pages.ts'
import { openAmplify } from './amplify.ts'
import { openChannelMixer } from './chanmix.ts'
import { openEnvelope } from './envelope.ts'
import { openHardLimiting } from './hardlimit.ts'
import { openPanExpand } from './pan.ts'
import { openRotate } from './rotate.ts'
import { openChorus } from './chorus.ts'
import { openDelay } from './delay.ts'
import { openDyndelay } from './dyndelay.ts'
import { openEcho } from './echo.ts'
import { openChamber } from './chamber.ts'
import { openFlanger } from './flange.ts'
import { openFullReverb } from './fullverb.ts'
import { openMultitap } from './multitap.ts'
import { openQuickVerb } from './litverb.ts'
import { openReverb } from './reverb.ts'
import { openSweeper } from './sweeper.ts'
import { openDynamicEq } from './dyneq.ts'
import { openPhaseShifter } from './shifter.ts'
import { openClipRestoration } from './noclip.ts'
import { openHissReduction } from './nohiss.ts'
import { openNoiseReduction } from './nonoise.ts'
import { openBrainwave } from './wavesync.ts'
import { openConvolution } from './convolve.ts'
import { openNoise } from './noise.ts'
import { openTones } from './tones.ts'
import { openStats } from './stats.ts'
import { openBander } from './bander.ts'
import { openFollower } from './follower.ts'
import { openVocoder } from './vocoder.ts'
import { openDistort } from './distort.ts'
import { openDoppler } from './doppler.ts'
import { openBender } from './bender.ts'
import { openStretch } from './stretch.ts'
import { openMusic } from './music.ts'
import { openDtmf } from './dtmf.ts'
import { openNotch } from './dtmffilt.ts'
import { openPara } from './para.ts'
import { openSciFilt } from './scifilt.ts'
import { openClickPop } from './noclick.ts'
import { openDynamics } from './dynamics.ts'
import { openFilter } from './filter.ts'
import { openNormalize } from './normal.ts'
import type { EffectDialogBase, EffectDialogContext, EffectDialogOpener } from './types.ts'

/** Effect name to its opener. A new effect adds one line here. */
export const openers: Record<string, EffectDialogOpener> = {
  'Dynamics Processing': openDynamics,
  'FFT Filter': openFilter,
  Normalize: openNormalize,
  'Notch Filter': openNotch,
  'Parametric Equalizer': openPara,
  'Scientific Filters': openSciFilt,
  'Click/Pop Eliminator': openClickPop,
  Distortion: openDistort,
  'Doppler Shifter': openDoppler,
  'Pitch Bender': openBender,
  Stretch: openStretch,
  Music: openMusic,
  'DTMF Signals': openDtmf,
  Amplify: openAmplify,
  'Channel Mixer': openChannelMixer,
  Envelope: openEnvelope,
  'Hard Limiting': openHardLimiting,
  'Pan/Expand': openPanExpand,
  'Stereo Field Rotate': openRotate,
  Chorus: openChorus,
  Delay: openDelay,
  'Dynamic Delay': openDyndelay,
  Echo: openEcho,
  'Echo Chamber': openChamber,
  Flanger: openFlanger,
  'Full Reverb': openFullReverb,
  'Multitap Delay': openMultitap,
  QuickVerb: openQuickVerb,
  Reverb: openReverb,
  'Sweeping Phaser': openSweeper,
  'Dynamic EQ': openDynamicEq,
  'Graphic Phase Shifter': openPhaseShifter,
  'Clip Restoration': openClipRestoration,
  'Hiss Reduction': openHissReduction,
  'Noise Reduction': openNoiseReduction,
  'Brainwave Synchronizer': openBrainwave,
  Convolution: openConvolution,
  Noise: openNoise,
  Tones: openTones,
  Statistics: openStats,
  'Frequency Band Splitter': openBander,
  'Envelope Follower': openFollower,
  Vocoder: openVocoder,
}

/** Opens an effect's dialog. Returns null if the effect has no dialog or its port isn't finished. */
export function openEffect(
  name: string,
  base: EffectDialogBase,
  list: readonly EffectEntry[] = effects,
  table: Record<string, EffectDialogOpener> = openers,
): DialogHandle | null {
  const key = effectDialogKey(name, list)
  const open = table[name]
  if (!key || !open) return null
  const ctx: EffectDialogContext = { ...base, name, key, keys: list.find((e) => e.name === name)?.dialogs ?? [key] }
  const h = open(ctx)
  const page = helpPageFor(name)
  if (page) h.onHelp(() => openHelp(page))
  return h
}
