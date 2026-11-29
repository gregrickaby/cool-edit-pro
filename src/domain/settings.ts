import type { Channels } from './audio.ts'
// The Rickaby presets, decoded from files exported from Cool Edit.

import type { FftFilterSettings } from './effects/fft-filter.ts'
import type { AmplifySettings } from './effects/amplify.ts'
import {
  CHANNEL_MIXER_FACTORY_PRESETS,
  parseChannelMixerPreset,
  type ChannelMixerSettings,
} from './effects/channel-mixer.ts'
import type { DynamicsSettings } from './effects/dynamics.ts'
import { ENVELOPE_FACTORY_PRESETS, parseEnvelopePreset, type EnvelopeSettings } from './effects/envelope.ts'
import type { HardLimitingSettings } from './effects/hard-limiting.ts'
import type { PanExpandSettings } from './effects/pan-expand.ts'
import type { StereoFieldRotateSettings } from './effects/stereo-field-rotate.ts'
import type { ChorusSettings } from './effects/chorus.ts'
import type { DelaySettings } from './effects/delay.ts'
import type { FlangerSettings } from './effects/flanger.ts'
import type { DynamicDelaySettings } from './effects/dynamic-delay.ts'
import type { DynamicEqSettings } from './effects/dynamic-eq.ts'
import type { GraphicPhaseShifterSettings } from './effects/graphic-phase-shifter.ts'
import type { NotchFilterSettings } from './effects/notch-filter.ts'
import type { ParametricEqualizerSettings } from './effects/parametric-equalizer.ts'
import type { ScientificFiltersSettings } from './effects/scientific-filters.ts'
import type { ClickPopEliminatorSettings } from './effects/click-pop-eliminator.ts'
import type { ClipRestorationSettings } from './effects/clip-restoration.ts'
import type { BrainwaveSynchronizerSettings } from './effects/brainwave-synchronizer.ts'
import type { PitchBenderSettings } from './effects/pitch-bender.ts'
import type { DopplerShifterSettings } from './effects/doppler-shifter.ts'
import type { StretchSettings } from './effects/stretch.ts'
import type { MusicSongSettings } from './effects/music.ts'
import type { DistortionSettings } from './effects/distortion.ts'
import type { HissReductionSettings } from './effects/hiss-reduction.ts'
import type { NoiseProfileData, NoiseReductionSettings } from './effects/noise-reduction.ts'
import type { ConvolutionSettings } from './effects/convolution.ts'
import type { NoiseSettings } from './effects/noise.ts'
import type { SilenceSettings } from './effects/silence.ts'
import type { TonesSettings } from './effects/tones.ts'
import type { DtmfSettings } from './effects/dtmf.ts'
import type { EchoSettings } from './effects/echo.ts'
import type { EchoChamberSettings } from './effects/echo-chamber.ts'
import type { MultitapDelaySettings } from './effects/multitap-delay.ts'
import type { FullReverbSettings } from './effects/full-reverb.ts'
import { QUICKVERB_FACTORY_PRESETS, parseQuickverbPreset, type QuickverbSettings } from './effects/quickverb.ts'
import type { ReverbSettings } from './effects/reverb.ts'
import type { SweepingPhaserSettings } from './effects/sweeping-phaser.ts'
import { normalizeDefaults, type NormalizeSettings } from './effects/normalize.ts'

// "Rickaby (Gump - FFT)": FFT Filter in Cool Edit's units. Each y is the dB per point read from a screenshot of the
// graph, mapped onto -15..+15 dB and rounded to the graph's whole percent. x is a fraction of Nyquist, 4096 being
// Nyquist. Spline Curves is on, so the response is a B-spline that doesn't pass through these points.
export const fftCurve: FftCurve = {
  name: 'Rickaby (Gump - FFT)',
  mode: 'logarithmic',
  min: -15,
  max: 15,
  fftSize: 4096,
  window: 'blackman',
  logScale: false,
  spline: true,
  points: [
    { x: 3, y: 19 },
    { x: 59, y: 18 },
    { x: 76, y: 85 },
    { x: 230, y: 87 },
    { x: 706, y: 86 },
    { x: 717, y: 19 },
    { x: 4096, y: 18 },
  ],
}

// "Rickaby (Gump - Comp)": Dynamics Processing in Cool Edit's units, read from the dialog.
// Dynamics tab: 2:1 above -20 dB, 1:1 below, hard knee (Splines off), 0 dB make-up. The graph holds the points
// (0, 0), (800, 800) and (1000, 900) on its 0..1000 axes, where 1000 is 0 dB and 10 units are 1 dB.
// Settings tab: 3 ms look-ahead; RMS level detector 1 ms / 300 ms; gain processor 1 ms / 150 ms; input and output
// gain 0 dB; band limiting 20 Hz-24 kHz.
// Auto, Joint Channels, Create Envelope Only and Noise Gating aren't in the exported values. They are Cool Edit's
// defaults for a preset like this one: Auto on, the other three off.
export const compressor: CompressorSettings = {
  name: 'Rickaby (Gump - Comp)',
  points: [
    { x: 0, y: 0 },
    { x: 800, y: 800 },
    { x: 1000, y: 900 },
  ],
  spline: false,
  attackMs: 1,
  releaseMs: 150,
  auto: true,
  jointChannels: false,
  detector: 'rms',
  detectorAttackMs: 1,
  detectorReleaseMs: 300,
  lookaheadMs: 3,
  inputGainDb: 0,
  outputGainDb: 0,
  envelopeOnly: false,
  lowCutHz: 20,
  highCutHz: 24000,
  noiseGate: false,
}

// The "Normalize to -3 dB" standard favorite: peak normalize to 70.7% (-3.01 dBFS), no DC adjust.
export const normalize: NormalizeSettings = {
  ...normalizeDefaults,
  peakFraction: 0.707,
}

export interface FftCurve extends FftFilterSettings {
  name: string
}

export interface CompressorSettings extends DynamicsSettings {
  name: string
}

export type {
  AmplifySettings,
  ChannelMixerSettings,
  EnvelopeSettings,
  HardLimitingSettings,
  NormalizeSettings,
  PanExpandSettings,
  StereoFieldRotateSettings,
  ChorusSettings,
  DelaySettings,
  DynamicDelaySettings,
  DynamicEqSettings,
  GraphicPhaseShifterSettings,
  NotchFilterSettings,
  ParametricEqualizerSettings,
  ScientificFiltersSettings,
  ClickPopEliminatorSettings,
  ClipRestorationSettings,
  BrainwaveSynchronizerSettings,
  PitchBenderSettings,
  DopplerShifterSettings,
  StretchSettings,
  DistortionSettings,
  HissReductionSettings,
  NoiseReductionSettings,
  NoiseProfileData,
  ConvolutionSettings,
  NoiseSettings,
  SilenceSettings,
  TonesSettings,
  DtmfSettings,
  EchoSettings,
  EchoChamberSettings,
  MultitapDelaySettings,
  FullReverbSettings,
  QuickverbSettings,
  ReverbSettings,
  SweepingPhaserSettings,
}

/** Effect ids, as written in preset files. */
export type EffectId =
  | 'fft-filter'
  | 'dynamics'
  | 'normalize'
  | 'amplify'
  | 'channel-mixer'
  | 'envelope'
  | 'hard-limiting'
  | 'pan-expand'
  | 'stereo-field-rotate'
  | 'chorus'
  | 'delay'
  | 'dynamic-delay'
  | 'echo'
  | 'echo-chamber'
  | 'flanger'
  | 'multitap-delay'
  | 'full-reverb'
  | 'quickverb'
  | 'reverb'
  | 'sweeping-phaser'
  | 'dynamic-eq'
  | 'graphic-phase-shifter'
  | 'notch-filter'
  | 'parametric-equalizer'
  | 'scientific-filters'
  | 'click-pop-eliminator'
  | 'clip-restoration'
  | 'brainwave-synchronizer'
  | 'pitch-bender'
  | 'doppler-shifter'
  | 'stretch'
  | 'music'
  | 'distortion'
  | 'hiss-reduction'
  | 'noise-reduction'
  | 'convolution'
  | 'noise'
  | 'tones'
  | 'dtmf'
  | 'silence'

export type FftParams = FftFilterSettings
export type DynamicsParams = DynamicsSettings
export type NormalizeParams = NormalizeSettings
export type AmplifyParams = AmplifySettings
export type ChannelMixerParams = ChannelMixerSettings
export type EnvelopeParams = EnvelopeSettings
export type HardLimitingParams = HardLimitingSettings
export type PanExpandParams = PanExpandSettings
export type StereoFieldRotateParams = StereoFieldRotateSettings
export type ChorusParams = ChorusSettings
export type DelayParams = DelaySettings
export type DynamicDelayParams = DynamicDelaySettings
export type EchoParams = EchoSettings
export type EchoChamberParams = EchoChamberSettings
export type FlangerParams = FlangerSettings
export type MultitapDelayParams = MultitapDelaySettings
export type FullReverbParams = FullReverbSettings
export type QuickverbParams = QuickverbSettings
export type ReverbParams = ReverbSettings
export type SweepingPhaserParams = SweepingPhaserSettings
export type DynamicEqParams = DynamicEqSettings
export type GraphicPhaseShifterParams = GraphicPhaseShifterSettings
export type NotchFilterParams = NotchFilterSettings
export type ParametricEqualizerParams = ParametricEqualizerSettings
export type ScientificFiltersParams = ScientificFiltersSettings
export type ClickPopEliminatorParams = ClickPopEliminatorSettings
export type ClipRestorationParams = ClipRestorationSettings
/** Brainwave Synchronizer's settings with the sine's phase at the first frame, in radians (0 when left out). */
export type BrainwaveSynchronizerParams = BrainwaveSynchronizerSettings & { startPhase?: number }
export type PitchBenderParams = PitchBenderSettings
export type DopplerShifterParams = DopplerShifterSettings
export type StretchParams = StretchSettings
/** Music's settings with the song's notes. */
export type MusicParams = MusicSongSettings
export type DistortionParams = DistortionSettings
export type HissReductionParams = HissReductionSettings
/** Noise Reduction's settings with the profile it reduces, so a step runs on its own. */
export type NoiseReductionParams = NoiseReductionSettings & { profile: NoiseProfileData }
/** A Convolution impulse as plain numbers, interleaved when stereo, so a step can cross to the worker. */
export interface ConvolutionImpulseData {
  channels: 1 | 2
  samples: number[]
}
/** Convolution's settings with its impulse. Null runs the impulse Cool Edit builds when none is set. */
export type ConvolutionParams = ConvolutionSettings & { impulse: ConvolutionImpulseData | null }
export type NoiseParams = NoiseSettings
export type TonesParams = TonesSettings
export type DtmfParams = DtmfSettings
export type SilenceParams = SilenceSettings

/** One effect with its settings. */
export type EffectStep =
  | { effect: 'fft-filter'; params: FftParams; tail?: Channels }
  | { effect: 'dynamics'; params: DynamicsParams; tail?: Channels }
  | { effect: 'normalize'; params: NormalizeParams }
  | { effect: 'amplify'; params: AmplifyParams }
  | { effect: 'channel-mixer'; params: ChannelMixerParams }
  | { effect: 'envelope'; params: EnvelopeParams }
  | { effect: 'hard-limiting'; params: HardLimitingParams }
  | { effect: 'pan-expand'; params: PanExpandParams }
  | { effect: 'stereo-field-rotate'; params: StereoFieldRotateParams }
  | { effect: 'chorus'; params: ChorusParams }
  | { effect: 'delay'; params: DelayParams }
  | { effect: 'dynamic-delay'; params: DynamicDelayParams; head?: Channels; tail?: Channels }
  | { effect: 'echo'; params: EchoParams; selectionFrames?: number }
  | { effect: 'echo-chamber'; params: EchoChamberParams }
  | { effect: 'flanger'; params: FlangerParams }
  | { effect: 'multitap-delay'; params: MultitapDelayParams }
  | { effect: 'full-reverb'; params: FullReverbParams }
  | { effect: 'quickverb'; params: QuickverbParams }
  | { effect: 'reverb'; params: ReverbParams }
  | { effect: 'sweeping-phaser'; params: SweepingPhaserParams }
  | { effect: 'dynamic-eq'; params: DynamicEqParams }
  | { effect: 'graphic-phase-shifter'; params: GraphicPhaseShifterParams }
  | { effect: 'notch-filter'; params: NotchFilterParams }
  | { effect: 'parametric-equalizer'; params: ParametricEqualizerParams }
  | { effect: 'scientific-filters'; params: ScientificFiltersParams }
  | { effect: 'click-pop-eliminator'; params: ClickPopEliminatorParams }
  | { effect: 'clip-restoration'; params: ClipRestorationParams }
  | { effect: 'brainwave-synchronizer'; params: BrainwaveSynchronizerParams }
  | { effect: 'pitch-bender'; params: PitchBenderParams }
  | { effect: 'doppler-shifter'; params: DopplerShifterParams }
  | { effect: 'stretch'; params: StretchParams; startFrame?: number }
  | { effect: 'music'; params: MusicParams }
  | { effect: 'distortion'; params: DistortionParams }
  | { effect: 'hiss-reduction'; params: HissReductionParams }
  | { effect: 'noise-reduction'; params: NoiseReductionParams }
  | { effect: 'convolution'; params: ConvolutionParams }
  | { effect: 'noise'; params: NoiseParams }
  | { effect: 'tones'; params: TonesParams }
  | { effect: 'dtmf'; params: DtmfParams }
  | { effect: 'silence'; params: SilenceParams }

/** Generators put their output at the cursor, or in place of the selection, and read no audio. */
export const GENERATOR_IDS: ReadonlySet<EffectId> = new Set(['noise', 'tones', 'dtmf', 'silence'])

/**
 * A chain whose first step is a generator runs at the cursor, not on the selection or the whole file. Tones set to
 * Modulate, Overlap (mix) or DeModulate reads the selection, so it runs on it as an effect does.
 */
export function isGeneratorChain(steps: readonly EffectStep[]): boolean {
  const first = steps[0]
  if (first === undefined || !GENERATOR_IDS.has(first.effect)) return false
  return first.effect !== 'tones' || first.params.mode === 'generate'
}

/** A standard favorite: a named chain built in for everyone, not one of the Rickaby presets. */
export interface StandardFavorite {
  name: string
  steps: EffectStep[]
}

const factory = (presets: readonly string[], name: string): string => {
  const text = presets.find((t) => t.startsWith(`${name},`))
  if (text === undefined) throw new Error(`No factory preset named ${name}.`)
  return text
}

const vocalCut: EffectStep = {
  effect: 'channel-mixer',
  params: parseChannelMixerPreset(factory(CHANNEL_MIXER_FACTORY_PRESETS, 'Vocal Cut')).params,
}
const envelopeStep = (name: string): EffectStep => ({
  effect: 'envelope',
  params: parseEnvelopePreset(factory(ENVELOPE_FACTORY_PRESETS, name)).params,
})
const chamberReverb: EffectStep = {
  effect: 'quickverb',
  params: parseQuickverbPreset(factory(QUICKVERB_FACTORY_PRESETS, 'Vocal Chamber')).params,
}

// The standard favorites, by name. Each runs one effect. The first four are the favorites Cool Edit builds in,
// whose settings match the factory presets Vocal Cut, Smooth Fade In, Smooth Fade Out and Vocal Chamber.
export const standardFavorites: readonly StandardFavorite[] = [
  { name: 'Vocal Cut', steps: [vocalCut] },
  { name: 'Fade In', steps: [envelopeStep('Smooth Fade In')] },
  { name: 'Fade Out', steps: [envelopeStep('Smooth Fade Out')] },
  { name: 'Chamber Reverb', steps: [chamberReverb] },
  {
    name: 'Hard Limit to -0.1 dB',
    steps: [
      {
        effect: 'hard-limiting',
        params: { limitDb: -0.1, boostDb: 0, lookAheadMs: 7, releaseMs: 100, linkChannels: true },
      },
    ],
  },
  { name: 'Normalize to -0.1 dB', steps: [{ effect: 'normalize', params: { ...normalize, peakFraction: 0.988 } }] },
  { name: 'Normalize to -3 dB', steps: [{ effect: 'normalize', params: normalize }] },
  {
    name: 'Repair DC Offset',
    steps: [
      {
        effect: 'normalize',
        params: { peakFraction: 1, equalChannels: false, dcAdjust: true, dcTarget: 0, normalizeTo: false },
      },
    ],
  },
]
