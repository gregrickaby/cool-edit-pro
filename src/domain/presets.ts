// Effect presets and favorites as plain JSON files. Imported files are untrusted:
// every field is read and checked one by one, and unknown keys are dropped.

import {
  FFT_SIZES,
  FILTER_WINDOWS,
  GRAPH_X_MAX,
  GRAPH_Y_MAX,
  FILTER_FACTORY_PRESETS,
  parseFilterPreset,
  type FilterMode,
  type FilterPoint,
  type FilterWindow,
} from './effects/fft-filter.ts'
import { AMPLIFY_FACTORY_PRESETS, parseAmplifyPreset } from './effects/amplify.ts'
import {
  CHANNEL_MIXER_FACTORY_PRESETS,
  CHANNEL_MIXER_MAX_GAIN,
  parseChannelMixerPreset,
} from './effects/channel-mixer.ts'
import {
  DYNAMICS_FACTORY_PRESETS,
  DYNAMICS_GRAPH_MAX,
  dynamicsDefaults,
  kneePoints,
  parseDynamicsPreset,
} from './effects/dynamics.ts'
import {
  ENVELOPE_FACTORY_PRESETS,
  ENVELOPE_GRAPH_X_MAX,
  ENVELOPE_GRAPH_Y_MAX,
  ENVELOPE_MAX_AMPLIFICATION,
  parseEnvelopePreset,
} from './effects/envelope.ts'
import {
  HARD_LIMITING_FACTORY_PRESETS,
  HARD_LIMITING_RANGES,
  parseHardLimitingPreset,
} from './effects/hard-limiting.ts'
import {
  PAN_EXPAND_FACTORY_PRESETS,
  PAN_EXPAND_GRAPH_X_MAX,
  PAN_EXPAND_GRAPH_Y_MAX,
  parsePanExpandPreset,
} from './effects/pan-expand.ts'
import {
  STEREO_FIELD_ROTATE_FACTORY_PRESETS,
  STEREO_FIELD_ROTATE_GRAPH_X_MAX,
  STEREO_FIELD_ROTATE_GRAPH_Y_MAX,
  STEREO_FIELD_ROTATE_RANGES,
  STEREO_FIELD_ROTATE_UNITS,
  parseStereoFieldRotatePreset,
} from './effects/stereo-field-rotate.ts'
import { CHORUS_FACTORY_PRESETS, parseChorusPreset } from './effects/chorus.ts'
import { DELAY_FACTORY_PRESETS, parseDelayPreset } from './effects/delay.ts'
import { FLANGER_FACTORY_PRESETS, parseFlangerPreset } from './effects/flanger.ts'
import {
  MULTITAP_DELAY_FACTORY_PRESETS,
  parseMultitapDelayPreset,
  type MultitapChannels,
  type MultitapTap,
} from './effects/multitap-delay.ts'
import { FULL_REVERB_FACTORY_PRESETS, parseFullReverbPreset } from './effects/full-reverb.ts'
import { QUICKVERB_FACTORY_PRESETS, parseQuickverbPreset } from './effects/quickverb.ts'
import { REVERB_FACTORY_PRESETS, parseReverbPreset } from './effects/reverb.ts'
import { SWEEPING_PHASER_FACTORY_PRESETS, parseSweepingPhaserPreset } from './effects/sweeping-phaser.ts'
import { DYNAMIC_DELAY_FACTORY_PRESETS, parseDynamicDelayPreset } from './effects/dynamic-delay.ts'
import { DYNAMIC_EQ_FACTORY_PRESETS, parseDynamicEqPreset } from './effects/dynamic-eq.ts'
import {
  GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS,
  PHASE_GRAPH_X_MAX,
  PHASE_GRAPH_Y_MAX,
  PHASE_SHIFTER_FFT_SIZES,
  parseGraphicPhaseShifterPreset,
} from './effects/graphic-phase-shifter.ts'
import { NOTCH_FILTER_FACTORY_PRESETS, NOTCH_FILTER_WIDTHS, parseNotchFilterPreset } from './effects/notch-filter.ts'
import { PARAMETRIC_EQUALIZER_FACTORY_PRESETS, parseParametricEqualizerPreset } from './effects/parametric-equalizer.ts'
import {
  SCIENTIFIC_FILTERS_FACTORY_PRESETS,
  SCIENTIFIC_FILTERS_MODES,
  SCIENTIFIC_FILTERS_TYPES,
  parseScientificFiltersPreset,
} from './effects/scientific-filters.ts'
import { CLICK_POP_ELIMINATOR_FACTORY_PRESETS, parseClickPopEliminatorPreset } from './effects/click-pop-eliminator.ts'
import { CLIP_RESTORATION_FACTORY_PRESETS } from './effects/clip-restoration.ts'
import {
  BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX,
  BRAINWAVE_SYNCHRONIZER_GRAPH_Y_MAX,
  BRAINWAVE_SYNCHRONIZER_LIMITS,
} from './effects/brainwave-synchronizer.ts'
import {
  PITCH_BENDER_BASE_BPM_MAX,
  PITCH_BENDER_BASE_BPM_MIN,
  PITCH_BENDER_BPM_MAX,
  PITCH_BENDER_BPM_MIN,
  PITCH_BENDER_FACTORY_PRESETS,
  PITCH_BENDER_GRAPH_MAX,
  PITCH_BENDER_QUALITY_MAX,
  PITCH_BENDER_RANGE_MODES,
  PITCH_BENDER_SEMITONES_MAX,
  PITCH_BENDER_SEMITONES_MIN,
  parsePitchBenderPreset,
} from './effects/pitch-bender.ts'
import { DOPPLER_SHIFTER_FACTORY_PRESETS, parseDopplerShifterPreset } from './effects/doppler-shifter.ts'
import {
  STRETCH_FACTORY_PRESETS,
  STRETCH_RATIO_MAX,
  STRETCH_RATIO_MIN,
  STRETCH_SPLICE_HZ_MAX,
  STRETCH_SPLICE_HZ_MIN,
  parseStretchPreset,
} from './effects/stretch.ts'
import {
  MUSIC_CHORDS,
  MUSIC_DURATIONS,
  MUSIC_FACTORY_SONGS,
  MUSIC_MAX_NOTES,
  MUSIC_TEMPO_MAX,
  MUSIC_TEMPO_MIN,
  MUSIC_VOICE_MASK,
  musicSongParams,
  parseSongsIni,
  type MusicNote,
} from './effects/music.ts'
import { DISTORTION_FACTORY_PRESETS, DISTORTION_GRAPH_MAX, parseDistortionPreset } from './effects/distortion.ts'
import {
  HISS_FLOOR_X_MAX,
  HISS_FLOOR_Y_MAX,
  HISS_REDUCTION_FACTORY_PRESETS,
  HISS_REDUCTION_FFT_SIZES,
  parseHissReductionPreset,
} from './effects/hiss-reduction.ts'
import {
  NOISE_REDUCTION_FFT_SIZES,
  type NoiseProfileChannelData,
  type NoiseProfileData,
} from './effects/noise-reduction.ts'
import { CONVOLUTION_MAX_IMPULSE_FRAMES, CONVOLUTION_MAX_SAMPLE } from './effects/convolution.ts'
import { ECHO_FACTORY_PRESETS, parseEchoPreset } from './effects/echo.ts'
import { ECHO_CHAMBER_FACTORY_PRESETS, parseEchoChamberPreset } from './effects/echo-chamber.ts'
import { normalizeDefaults } from './effects/normalize.ts'
import { TONES_FACTORY_PRESETS, parseTonesPreset } from './effects/tones.ts'
import { DTMF_FACTORY_PRESETS, parseDtmfPreset } from './effects/dtmf.ts'
import {
  compressor,
  fftCurve,
  standardFavorites as standardFavoriteSettings,
  type AmplifyParams,
  type ChannelMixerParams,
  type DynamicsParams,
  type EffectId,
  type EffectStep,
  type EnvelopeParams,
  type FftParams,
  type HardLimitingParams,
  type PanExpandParams,
  type StereoFieldRotateParams,
  type ChorusParams,
  type DelayParams,
  type FlangerParams,
  type MultitapDelayParams,
  type FullReverbParams,
  type QuickverbParams,
  type ReverbParams,
  type SweepingPhaserParams,
  type DynamicDelayParams,
  type DynamicEqParams,
  type GraphicPhaseShifterParams,
  type NotchFilterParams,
  type ParametricEqualizerParams,
  type ScientificFiltersParams,
  type ClickPopEliminatorParams,
  type ClipRestorationParams,
  type BrainwaveSynchronizerParams,
  type PitchBenderParams,
  type DopplerShifterParams,
  type StretchParams,
  type MusicParams,
  type DistortionParams,
  type HissReductionParams,
  type NoiseReductionParams,
  type ConvolutionParams,
  type ConvolutionImpulseData,
  type NoiseParams,
  type TonesParams,
  type DtmfParams,
  type EchoParams,
  type EchoChamberParams,
  type NormalizeParams,
} from './settings.ts'

export type {
  AmplifyParams,
  ChannelMixerParams,
  DynamicsParams,
  EffectId,
  EffectStep,
  EnvelopeParams,
  FftParams,
  HardLimitingParams,
  PanExpandParams,
  StereoFieldRotateParams,
  ChorusParams,
  DelayParams,
  DynamicDelayParams,
  DynamicEqParams,
  GraphicPhaseShifterParams,
  NotchFilterParams,
  ParametricEqualizerParams,
  ScientificFiltersParams,
  ClickPopEliminatorParams,
  ClipRestorationParams,
  BrainwaveSynchronizerParams,
  PitchBenderParams,
  DopplerShifterParams,
  StretchParams,
  MusicParams,
  DistortionParams,
  HissReductionParams,
  NoiseReductionParams,
  ConvolutionParams,
  NoiseParams,
  TonesParams,
  DtmfParams,
  EchoParams,
  EchoChamberParams,
  MultitapDelayParams,
  FullReverbParams,
  NormalizeParams,
}

export const PRESET_FORMAT = 'cool-edit-pro-preset'
export const BUNDLE_FORMAT = 'cool-edit-pro-presets'
export const FORMAT_VERSION = 2

const EFFECT_IDS: readonly EffectId[] = [
  'fft-filter',
  'dynamics',
  'normalize',
  'amplify',
  'channel-mixer',
  'envelope',
  'hard-limiting',
  'pan-expand',
  'stereo-field-rotate',
  'chorus',
  'delay',
  'dynamic-delay',
  'echo',
  'echo-chamber',
  'flanger',
  'multitap-delay',
  'full-reverb',
  'quickverb',
  'reverb',
  'sweeping-phaser',
  'dynamic-eq',
  'graphic-phase-shifter',
  'notch-filter',
  'parametric-equalizer',
  'scientific-filters',
  'click-pop-eliminator',
  'clip-restoration',
  'brainwave-synchronizer',
  'pitch-bender',
  'doppler-shifter',
  'stretch',
  'music',
  'distortion',
  'hiss-reduction',
  'noise-reduction',
  'convolution',
  'noise',
  'tones',
  'dtmf',
]

/** Named settings for one effect. */
export type Preset = EffectStep & { name: string }

/** A named chain of effects, each with its own settings. */
export interface Favorite {
  name: string
  steps: EffectStep[]
}

export interface Bundle {
  presets: Preset[]
  favorites: Favorite[]
}

function builtInFft(): FftParams {
  const { name: _, ...params } = fftCurve
  return { ...params, points: params.points.map(({ x, y }) => ({ x, y })) }
}
function builtInDynamics(): DynamicsParams {
  const { name: _, ...params } = compressor
  return { ...params, points: params.points.map(({ x, y }) => ({ x, y })) }
}

/** The Rickaby presets, from `settings.ts`. Returns fresh copies each call. */
export function builtInBundle(): Bundle {
  return {
    presets: [
      { effect: 'fft-filter', name: fftCurve.name, params: builtInFft() },
      { effect: 'dynamics', name: compressor.name, params: builtInDynamics() },
    ],
    favorites: [],
  }
}

/** The standard favorites, built in for everyone, from `settings.ts`. Returns fresh copies each call. */
export function standardFavorites(): Favorite[] {
  return standardFavoriteSettings.map((f) => JSON.parse(JSON.stringify(f)) as Favorite)
}

/**
 * Cool Edit's own Amplify, Channel Mixer, Envelope, Hard Limiting, Pan/Expand, Stereo Field
 * Rotate, Chorus, Delay, Dynamic Delay, Echo, Echo Chamber, Dynamics Processing, and constant-filter FFT Filter presets, read from their preset strings.
 * They are built in but not part of the Rickaby bundle. Time-variable FFT Filter presets (Lock off) are left out.
 */
export function factoryPresets(): Preset[] {
  const amplify: Preset[] = AMPLIFY_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseAmplifyPreset(text)
    return { effect: 'amplify', name, params }
  })
  const mixer: Preset[] = CHANNEL_MIXER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseChannelMixerPreset(text)
    return { effect: 'channel-mixer', name, params }
  })
  const envelope: Preset[] = ENVELOPE_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseEnvelopePreset(text)
    return { effect: 'envelope', name, params }
  })
  const limiting: Preset[] = HARD_LIMITING_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseHardLimitingPreset(text)
    return { effect: 'hard-limiting', name, params }
  })
  const pan: Preset[] = PAN_EXPAND_FACTORY_PRESETS.map((text) => {
    const { name, params } = parsePanExpandPreset(text)
    return { effect: 'pan-expand', name, params }
  })
  const rotate: Preset[] = STEREO_FIELD_ROTATE_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseStereoFieldRotatePreset(text)
    return { effect: 'stereo-field-rotate', name, params }
  })
  const chorus: Preset[] = CHORUS_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseChorusPreset(text)
    return { effect: 'chorus', name, params }
  })
  const delay: Preset[] = DELAY_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDelayPreset(text)
    return { effect: 'delay', name, params }
  })
  const dynamicDelay: Preset[] = DYNAMIC_DELAY_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDynamicDelayPreset(text)
    return { effect: 'dynamic-delay', name, params }
  })
  const echo: Preset[] = ECHO_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseEchoPreset(text)
    return { effect: 'echo', name, params }
  })
  const chamber: Preset[] = ECHO_CHAMBER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseEchoChamberPreset(text)
    return { effect: 'echo-chamber', name, params }
  })
  const flanger: Preset[] = FLANGER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseFlangerPreset(text)
    return { effect: 'flanger', name, params }
  })
  const multitap: Preset[] = MULTITAP_DELAY_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseMultitapDelayPreset(text)
    return { effect: 'multitap-delay', name, params }
  })
  const fullReverb: Preset[] = FULL_REVERB_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseFullReverbPreset(text)
    return { effect: 'full-reverb', name, params }
  })
  const quickverb: Preset[] = QUICKVERB_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseQuickverbPreset(text)
    return { effect: 'quickverb', name, params }
  })
  const reverb: Preset[] = REVERB_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseReverbPreset(text)
    return { effect: 'reverb', name, params }
  })
  const sweeper: Preset[] = SWEEPING_PHASER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseSweepingPhaserPreset(text)
    return { effect: 'sweeping-phaser', name, params }
  })
  const dynamicEq: Preset[] = DYNAMIC_EQ_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDynamicEqPreset(text)
    return { effect: 'dynamic-eq', name, params }
  })
  const shifter: Preset[] = GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseGraphicPhaseShifterPreset(text)
    return { effect: 'graphic-phase-shifter', name, params }
  })
  const notch: Preset[] = NOTCH_FILTER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseNotchFilterPreset(text)
    return { effect: 'notch-filter', name, params }
  })
  const para: Preset[] = PARAMETRIC_EQUALIZER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseParametricEqualizerPreset(text)
    return { effect: 'parametric-equalizer', name, params }
  })
  const scifilt: Preset[] = SCIENTIFIC_FILTERS_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseScientificFiltersPreset(text)
    return { effect: 'scientific-filters', name, params }
  })
  const noclick: Preset[] = CLICK_POP_ELIMINATOR_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseClickPopEliminatorPreset(text)
    return { effect: 'click-pop-eliminator', name, params }
  })
  const noclip: Preset[] = CLIP_RESTORATION_FACTORY_PRESETS.map(({ name, settings }) => ({
    effect: 'clip-restoration',
    name,
    params: { ...settings },
  }))
  const bender: Preset[] = PITCH_BENDER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parsePitchBenderPreset(text)
    return { effect: 'pitch-bender', name, params }
  })
  const doppler: Preset[] = DOPPLER_SHIFTER_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDopplerShifterPreset(text)
    return { effect: 'doppler-shifter', name, params }
  })
  const stretch: Preset[] = STRETCH_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseStretchPreset(text)
    return { effect: 'stretch', name, params }
  })
  const music: Preset[] = parseSongsIni(MUSIC_FACTORY_SONGS).map((song) => ({
    effect: 'music',
    name: song.title,
    params: musicSongParams(song),
  }))
  const distortion: Preset[] = DISTORTION_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDistortionPreset(text)
    return { effect: 'distortion', name, params }
  })
  const tones: Preset[] = TONES_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseTonesPreset(text)
    return { effect: 'tones', name, params }
  })
  const dtmf: Preset[] = DTMF_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDtmfPreset(text)
    return { effect: 'dtmf', name, params }
  })
  const hiss: Preset[] = HISS_REDUCTION_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseHissReductionPreset(text)
    return { effect: 'hiss-reduction', name, params }
  })
  const filter: Preset[] = FILTER_FACTORY_PRESETS.map((text) => parseFilterPreset(text)).map(({ name, params }) => ({
    effect: 'fft-filter',
    name,
    params,
  }))
  const dynamics: Preset[] = DYNAMICS_FACTORY_PRESETS.map((text) => {
    const { name, params } = parseDynamicsPreset(text)
    return { effect: 'dynamics', name, params }
  })
  return [
    ...amplify,
    ...mixer,
    ...envelope,
    ...limiting,
    ...pan,
    ...rotate,
    ...chorus,
    ...delay,
    ...dynamicDelay,
    ...echo,
    ...chamber,
    ...flanger,
    ...multitap,
    ...fullReverb,
    ...quickverb,
    ...reverb,
    ...sweeper,
    ...dynamicEq,
    ...shifter,
    ...notch,
    ...para,
    ...scifilt,
    ...noclick,
    ...noclip,
    ...bender,
    ...doppler,
    ...stretch,
    ...music,
    ...distortion,
    ...hiss,
    ...tones,
    ...dtmf,
    ...dynamics,
    ...filter,
  ]
}

/** The settings of the built-in preset with this name. Throws if there's none. */
export function builtInPresetStep(name: string): EffectStep {
  const p = builtInBundle().presets.find((x) => x.name === name)
  if (!p) throw new Error(`No built-in preset “${name}”.`)
  return { effect: p.effect, params: p.params } as EffectStep
}

/** One preset as a JSON file. */
export function presetToJson(p: Preset): string {
  return JSON.stringify({ format: PRESET_FORMAT, version: FORMAT_VERSION, ...pickPreset(p) }, null, 2) + '\n'
}

/** Many presets and favorites as one JSON file. */
export function bundleToJson(b: Bundle): string {
  const favorites = b.favorites.map((f) => ({
    name: f.name,
    steps: f.steps.map((s) => ({ effect: s.effect, params: s.params })),
  }))
  const out = { format: BUNDLE_FORMAT, version: FORMAT_VERSION, presets: b.presets.map(pickPreset), favorites }
  return JSON.stringify(out, null, 2) + '\n'
}

function pickPreset(p: Preset): Preset {
  return { effect: p.effect, name: p.name, params: p.params } as Preset
}

/**
 * The largest preset or bundle file read, in UTF-16 code units. A Convolution preset with the
 * longest stereo impulse is about 16 MiB of JSON, so this holds three of them and the rest.
 */
export const PRESET_FILE_MAX_BYTES = 64 * 1024 * 1024

/** Reads a preset or bundle file. Throws an Error a user can read if the file is bad. */
export function parsePresetFile(text: string): Bundle {
  if (text.length > PRESET_FILE_MAX_BYTES)
    throw new Error(`The file is larger than ${PRESET_FILE_MAX_BYTES / 1024 / 1024} MB, so it isn’t a preset file.`)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('The file isn’t valid JSON.')
  }
  if (!isRecord(data) || (data.format !== PRESET_FORMAT && data.format !== BUNDLE_FORMAT))
    throw new Error('The file isn’t a Cool Edit Pro preset file.')
  if (typeof data.version !== 'number' || !Number.isInteger(data.version) || data.version < 1)
    throw new Error('The file has no valid version number.')
  if (data.version > FORMAT_VERSION)
    throw new Error(`The file was made by a newer version of Cool Edit Pro (format version ${data.version}).`)
  if (data.format === PRESET_FORMAT) return { presets: [readPreset(data, '')], favorites: [] }
  return {
    presets: readList(data.presets, 'presets', readPreset, MAX_PRESETS),
    favorites: readList(data.favorites, 'favorites', readFavorite, MAX_FAVORITES),
  }
}

// ---------- Readers ----------

// Bounds that keep the DSP safe (finite numbers, no huge buffers) where Cool Edit sets none.
const MAX_NAME = 200
const MAX_POINTS = 1000
const MAX_STEPS = 50
// The built-in presets number about 425 and the favorites a handful; these leave room for a large library.
const MAX_PRESETS = 10_000
const MAX_FAVORITES = 1000
const MAX_DB = 200
const MAX_HZ = 1_000_000

type Rec = Record<string, unknown>

function isRecord(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const at = (path: string, key: string | number) =>
  typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key

function fail(path: string, what: string): never {
  throw new Error(`Bad preset file: ${path} ${what}.`)
}

function readRecord(v: unknown, path: string): Rec {
  if (!isRecord(v)) fail(path, 'must be an object')
  return v
}

function readList<T>(
  v: unknown,
  path: string,
  read: (v: unknown, path: string) => T,
  max = Infinity,
  tooMany = `must have at most ${max} items`,
): T[] {
  if (v === undefined) return []
  if (!Array.isArray(v)) fail(path, 'must be a list')
  if (v.length > max) fail(path, tooMany)
  return v.map((item, i) => read(item, at(path, i)))
}

function readName(o: Rec, path: string): string {
  const v = o.name
  const p = at(path, 'name')
  if (typeof v !== 'string') fail(p, 'must be text')
  const name = v.trim()
  if (!name || name.length > MAX_NAME) fail(p, `must be 1 to ${MAX_NAME} characters`)
  return name
}

function readNumber(o: Rec, key: string, path: string, min: number, max: number, minExclusive = false): number {
  const v = o[key]
  const p = at(path, key)
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(p, 'must be a number')
  if (v > max || (minExclusive ? v <= min : v < min))
    fail(p, `must be ${minExclusive ? 'above' : 'at least'} ${min} and at most ${max}`)
  return v
}

function readBoolean(o: Rec, key: string, path: string): boolean {
  const v = o[key]
  if (typeof v !== 'boolean') fail(at(path, key), 'must be true or false')
  return v
}

const MODES: readonly FilterMode[] = ['passive', 'logarithmic']
const MAX_PASSIVE_PERCENT = 100_000

function readChoice<T extends string | number>(o: Rec, key: string, path: string, choices: readonly T[]): T {
  const v = o[key]
  const found = choices.find((c) => c === v)
  if (found === undefined) fail(at(path, key), `must be one of ${choices.join(', ')}`)
  return found
}

function readInteger(o: Rec, key: string, path: string, min: number, max: number): number {
  const v = readNumber(o, key, path, min, max)
  if (!Number.isInteger(v)) fail(at(path, key), 'must be a whole number')
  return v
}

function readPointList(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'must be a list')
  if (v.length < 2) fail(path, 'must have at least 2 points')
  if (v.length > MAX_POINTS) fail(path, `must have at most ${MAX_POINTS} points`)
  return v
}

function readFft(v: unknown, path: string): FftParams {
  const o = readRecord(v, path)
  if (o.mode === undefined) return readFftVersion1(o, path)
  const points = readFilterPoints(o.points, at(path, 'points'), GRAPH_X_MAX)
  const mode = readChoice(o, 'mode', path, MODES)
  const limit = mode === 'passive' ? MAX_PASSIVE_PERCENT : MAX_DB
  const fftSize = readChoice(o, 'fftSize', path, FFT_SIZES)
  const params: FftParams = {
    mode,
    min: readNumber(o, 'min', path, -limit, limit),
    max: readNumber(o, 'max', path, -limit, limit),
    fftSize,
    window: readChoice<FilterWindow>(o, 'window', path, FILTER_WINDOWS),
    logScale: readBoolean(o, 'logScale', path),
    spline: readBoolean(o, 'spline', path),
    points,
  }
  if (o.variable === undefined) return params
  const vp = at(path, 'variable')
  const vr = readRecord(o.variable, vp)
  params.variable = {
    finalPoints: readFilterPoints(vr.finalPoints, at(vp, 'finalPoints'), GRAPH_X_MAX),
    transitionPoints: readFilterPoints(vr.transitionPoints, at(vp, 'transitionPoints'), TRANSITION_X_MAX),
    morph: readBoolean(vr, 'morph', vp),
    precision: readInteger(vr, 'precision', vp, 1, fftSize / 2),
  }
  return params
}

// The transition curve's x runs over the selection, 0 to 1000.
const TRANSITION_X_MAX = 1000

function readFilterPoints(list: unknown, pp: string, xMax: number): FilterPoint[] {
  const points = readPointList(list, pp).map((item, i) => {
    const ip = at(pp, i)
    const r = readRecord(item, ip)
    return { x: readInteger(r, 'x', ip, 0, xMax), y: readInteger(r, 'y', ip, 0, GRAPH_Y_MAX) }
  })
  for (let i = 1; i < points.length; i++)
    if (points[i].x < points[i - 1].x) fail(at(at(pp, i), 'x'), 'is out of order (x must go up)')
  return points
}

// Version 1 files hold points as (Hz at a 48 kHz Nyquist of 24000, a 0..1 graph value) and no other FFT settings.
// They become a Logarithmic -15..+15 dB filter of 4096 with a Blackman window.
const V1_NYQUIST_HZ = 24000
const V1_RANGE_DB = 30
const V1_MIN_DB = -15

// The version 1 graph value (0..1) to dB: linear above 0.75, fourth-power amplitude below.
const v1GraphToDb = (y: number) => (y >= 0.75 ? (y - 0.75) * 60 : 80 * Math.log10(Math.max(y, 1e-9) / 0.75))

const clampInt = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)))

function readFftVersion1(o: Rec, path: string): FftParams {
  const spline = readBoolean(o, 'spline', path)
  const pp = at(path, 'points')
  const points = readPointList(o.points, pp).map((item, i) => {
    const ip = at(pp, i)
    const r = readRecord(item, ip)
    const hz = readNumber(r, 'hz', ip, 0, MAX_HZ)
    const y = readNumber(r, 'y', ip, 0, 1)
    return {
      hz,
      x: clampInt((hz / V1_NYQUIST_HZ) * GRAPH_X_MAX, 0, GRAPH_X_MAX),
      y: clampInt(((v1GraphToDb(y) - V1_MIN_DB) / V1_RANGE_DB) * GRAPH_Y_MAX, 0, GRAPH_Y_MAX),
    }
  })
  for (let i = 1; i < points.length; i++)
    if (points[i].hz < points[i - 1].hz) fail(at(at(pp, i), 'hz'), 'is out of order (frequencies must go up)')
  return {
    mode: 'logarithmic',
    min: V1_MIN_DB,
    max: V1_MIN_DB + V1_RANGE_DB,
    fftSize: 4096,
    window: 'blackman',
    logScale: false,
    spline,
    points: points.map(({ x, y }) => ({ x, y })),
  }
}

// Cool Edit's dialog sets negative times to 0 and caps look-ahead at 30 ms. Files get the same treatment.
const LOOKAHEAD_MAX_MS = 30

// Files from before stereo support have no flag. Cool Edit's default for it applies.
function readOptionalBoolean(o: Rec, key: string, path: string, fallback: boolean): boolean {
  return o[key] === undefined ? fallback : readBoolean(o, key, path)
}

function readDynamics(v: unknown, path: string): DynamicsParams {
  const o = readRecord(v, path)
  if (o.points === undefined) return readDynamicsVersion1(o, path)
  const pp = at(path, 'points')
  const points = readPointList(o.points, pp).map((item, i) => {
    const ip = at(pp, i)
    const r = readRecord(item, ip)
    return {
      x: readInteger(r, 'x', ip, 0, DYNAMICS_GRAPH_MAX),
      y: readInteger(r, 'y', ip, 0, DYNAMICS_GRAPH_MAX),
    }
  })
  for (let i = 1; i < points.length; i++)
    if (points[i].x < points[i - 1].x) fail(at(at(pp, i), 'x'), 'is out of order (x must go up)')
  const ms = (k: string) => Math.max(0, readNumber(o, k, path, -Infinity, Infinity))
  const db = (k: string) => readNumber(o, k, path, -MAX_DB, MAX_DB)
  const hz = (k: string) => readNumber(o, k, path, 0, MAX_HZ)
  return {
    points,
    spline: readBoolean(o, 'spline', path),
    attackMs: ms('attackMs'),
    releaseMs: ms('releaseMs'),
    auto: readBoolean(o, 'auto', path),
    jointChannels: readBoolean(o, 'jointChannels', path),
    detector: readChoice<DynamicsParams['detector']>(o, 'detector', path, ['rms', 'peak']),
    detectorAttackMs: ms('detectorAttackMs'),
    detectorReleaseMs: ms('detectorReleaseMs'),
    lookaheadMs: Math.min(LOOKAHEAD_MAX_MS, ms('lookaheadMs')),
    inputGainDb: db('inputGainDb'),
    outputGainDb: db('outputGainDb'),
    envelopeOnly: readBoolean(o, 'envelopeOnly', path),
    lowCutHz: hz('lowCutHz'),
    highCutHz: hz('highCutHz'),
    noiseGate: readBoolean(o, 'noiseGate', path),
  }
}

// Version 1 Dynamics settings hold one knee: `ratio`:1 above `thresholdDb`, 1:1 below. They become a graph of
// (0, 0), the knee, and the output at 0 dB in, with Cool Edit's defaults for what they lack. Their band limiting,
// which the dialog showed locked, was 20 Hz to 24 kHz.
function readDynamicsVersion1(o: Rec, path: string): DynamicsParams {
  const ms = (k: string) => Math.max(0, readNumber(o, k, path, -Infinity, Infinity))
  const db = (k: string) => readNumber(o, k, path, -MAX_DB, MAX_DB)
  const thresholdDb = db('thresholdDb')
  const ratio = readNumber(o, 'ratio', path, 0, 1000, true)
  const points = kneePoints(thresholdDb, ratio)
  return {
    ...dynamicsDefaults,
    points,
    attackMs: ms('attackMs'),
    releaseMs: ms('releaseMs'),
    detectorAttackMs: ms('detectorAttackMs'),
    detectorReleaseMs: ms('detectorReleaseMs'),
    lookaheadMs: Math.min(LOOKAHEAD_MAX_MS, ms('lookaheadMs')),
    inputGainDb: db('inputGainDb'),
    outputGainDb: db('outputGainDb'),
    jointChannels: readOptionalBoolean(o, 'jointChannels', path, dynamicsDefaults.jointChannels),
    lowCutHz: compressor.lowCutHz,
    highCutHz: compressor.highCutHz,
  }
}

// Cool Edit doesn't cap the level, so it may go above 100%. The cap here only keeps the gain finite.
// Files from before DC Bias Adjust have only the level and the L/R flag, so the rest take Cool Edit's defaults.
function readNormalize(v: unknown, path: string): NormalizeParams {
  const o = readRecord(v, path)
  return {
    peakFraction: readNumber(o, 'peakFraction', path, 0, 10 ** (MAX_DB / 20)),
    equalChannels: readOptionalBoolean(o, 'equalChannels', path, normalizeDefaults.equalChannels),
    dcAdjust: readOptionalBoolean(o, 'dcAdjust', path, normalizeDefaults.dcAdjust),
    dcTarget: o.dcTarget === undefined ? normalizeDefaults.dcTarget : readNumber(o, 'dcTarget', path, -1, 1),
    normalizeTo: readOptionalBoolean(o, 'normalizeTo', path, normalizeDefaults.normalizeTo),
  }
}

// Cool Edit lets an edit box take up to 16,025,040%. DC offsets run from -200% to 200%.
const AMPLIFY_MAX_GAIN = 160_250.4
const AMPLIFY_MAX_DC = 2

function readAmplify(v: unknown, path: string): AmplifyParams {
  const o = readRecord(v, path)
  const gain = (k: string) => readNumber(o, k, path, 0, AMPLIFY_MAX_GAIN)
  const dc = (k: string) => readNumber(o, k, path, -AMPLIFY_MAX_DC, AMPLIFY_MAX_DC)
  return {
    mode: readChoice<AmplifyParams['mode']>(o, 'mode', path, ['constant', 'fade']),
    initialLeft: gain('initialLeft'),
    initialRight: gain('initialRight'),
    finalLeft: gain('finalLeft'),
    finalRight: gain('finalRight'),
    lock: readBoolean(o, 'lock', path),
    fadeKind: readChoice<AmplifyParams['fadeKind']>(o, 'fadeKind', path, ['linear', 'logarithmic']),
    dcAdjust: readBoolean(o, 'dcAdjust', path),
    dcMode: readChoice<AmplifyParams['dcMode']>(o, 'dcMode', path, ['differential', 'absolute']),
    dcLeft: dc('dcLeft'),
    dcRight: dc('dcRight'),
  }
}

function readChannelMixer(v: unknown, path: string): ChannelMixerParams {
  const o = readRecord(v, path)
  const gain = (k: string) => readNumber(o, k, path, -CHANNEL_MIXER_MAX_GAIN, CHANNEL_MIXER_MAX_GAIN)
  return {
    leftFromLeft: gain('leftFromLeft'),
    leftFromRight: gain('leftFromRight'),
    rightFromLeft: gain('rightFromLeft'),
    rightFromRight: gain('rightFromRight'),
    invertLeft: readBoolean(o, 'invertLeft', path),
    invertRight: readBoolean(o, 'invertRight', path),
  }
}

// A graph over time: whole-number points sorted by x.
function readTimeGraph(v: unknown, pp: string, xMax: number, yMax: number): { x: number; y: number }[] {
  const points = readPointList(v, pp).map((item, i) => {
    const ip = at(pp, i)
    const r = readRecord(item, ip)
    return { x: readInteger(r, 'x', ip, 0, xMax), y: readInteger(r, 'y', ip, 0, yMax) }
  })
  for (let i = 1; i < points.length; i++)
    if (points[i].x < points[i - 1].x) fail(at(at(pp, i), 'x'), 'is out of order (x must go up)')
  return points
}

function readEnvelope(v: unknown, path: string): EnvelopeParams {
  const o = readRecord(v, path)
  return {
    points: readTimeGraph(o.points, at(path, 'points'), ENVELOPE_GRAPH_X_MAX, ENVELOPE_GRAPH_Y_MAX),
    amplification: readNumber(o, 'amplification', path, 0, ENVELOPE_MAX_AMPLIFICATION),
    spline: readBoolean(o, 'spline', path),
  }
}

function readPanExpand(v: unknown, path: string): PanExpandParams {
  const o = readRecord(v, path)
  const graph = (key: string) => readTimeGraph(o[key], at(path, key), PAN_EXPAND_GRAPH_X_MAX, PAN_EXPAND_GRAPH_Y_MAX)
  return {
    pan: graph('pan'),
    expand: graph('expand'),
    panSpline: readBoolean(o, 'panSpline', path),
    expandSpline: readBoolean(o, 'expandSpline', path),
  }
}

// Cool Edit's Graph Duration box takes up to 10,000,000.
const MAX_ROTATE_DURATION = 10_000_000

function readStereoFieldRotate(v: unknown, path: string): StereoFieldRotateParams {
  const o = readRecord(v, path)
  return {
    points: readTimeGraph(
      o.points,
      at(path, 'points'),
      STEREO_FIELD_ROTATE_GRAPH_X_MAX,
      STEREO_FIELD_ROTATE_GRAPH_Y_MAX,
    ),
    spline: readBoolean(o, 'spline', path),
    invert: readBoolean(o, 'invert', path),
    rangeDegrees: readChoice(o, 'rangeDegrees', path, STEREO_FIELD_ROTATE_RANGES),
    loop: readBoolean(o, 'loop', path),
    duration: readNumber(o, 'duration', path, 0, MAX_ROTATE_DURATION, true),
    durationUnit: readChoice(o, 'durationUnit', path, STEREO_FIELD_ROTATE_UNITS),
  }
}

// The dialog's edit box ranges, from Cool Edit's Chorus.
function readChorus(v: unknown, path: string): ChorusParams {
  const o = readRecord(v, path)
  return {
    voices: readInteger(o, 'voices', path, 1, 12),
    maxDelayMs: readNumber(o, 'maxDelayMs', path, 0.01, 300),
    delayRateHz: readNumber(o, 'delayRateHz', path, 0.1, 80),
    feedback: readNumber(o, 'feedback', path, 0, 1.2),
    averageChannels: readBoolean(o, 'averageChannels', path),
    binauralCues: readBoolean(o, 'binauralCues', path),
    dry: readNumber(o, 'dry', path, 0, 10),
    wet: readNumber(o, 'wet', path, 0, 10),
    spreadMs: readNumber(o, 'spreadMs', path, 0, 250),
    fieldWidth: readNumber(o, 'fieldWidth', path, 0, 1),
    vibratoRateHz: readNumber(o, 'vibratoRateHz', path, 0.1, 80),
    vibratoDepthDb: readNumber(o, 'vibratoDepthDb', path, 0, 20),
    highQuality: readBoolean(o, 'highQuality', path),
  }
}

// The dialog's edit box ranges, from Cool Edit's Delay.
function readDelay(v: unknown, path: string): DelayParams {
  const o = readRecord(v, path)
  return {
    leftDelayMs: readNumber(o, 'leftDelayMs', path, -5000, 5000),
    leftMixPercent: readNumber(o, 'leftMixPercent', path, 0, 100),
    leftInvert: readBoolean(o, 'leftInvert', path),
    rightDelayMs: readNumber(o, 'rightDelayMs', path, -5000, 5000),
    rightMixPercent: readNumber(o, 'rightMixPercent', path, 0, 100),
    rightInvert: readBoolean(o, 'rightInvert', path),
  }
}

// The dialog's ranges, from Cool Edit's Flanger: the delay sliders run to 200 ms and the phase slider to 360 degrees.
function readFlanger(v: unknown, path: string): FlangerParams {
  const o = readRecord(v, path)
  return {
    initialDelaySeconds: readNumber(o, 'initialDelaySeconds', path, 0, 0.2),
    finalDelaySeconds: readNumber(o, 'finalDelaySeconds', path, 0, 0.2),
    stereoPhaseDegrees: readNumber(o, 'stereoPhaseDegrees', path, 0, 360),
    rateHz: readNumber(o, 'rateHz', path, 0, 1000),
    mixFraction: readNumber(o, 'mixFraction', path, 0, 1),
    feedbackFraction: readNumber(o, 'feedbackFraction', path, -1, 1),
    inverted: readBoolean(o, 'inverted', path),
    specialEfx: readBoolean(o, 'specialEfx', path),
    sinusoidal: readBoolean(o, 'sinusoidal', path),
  }
}

const MULTITAP_CHANNELS: readonly MultitapChannels[] = [
  'left',
  'right',
  'stereo',
  'swap',
  'leftToRight',
  'rightToLeft',
  'centerToSurround',
]

// The dialog's edit box ranges, from Cool Edit's Multitap Delay: up to 10 taps, times to 10 s, feedback to ±200 %.
function readMultitapTap(v: unknown, path: string): MultitapTap {
  const o = readRecord(v, path)
  return {
    offsetMs: readNumber(o, 'offsetMs', path, 0, 10_000),
    delayMs: readNumber(o, 'delayMs', path, 0, 10_000),
    feedback: readNumber(o, 'feedback', path, -2, 2),
    allpass: readBoolean(o, 'allpass', path),
    channels: readChoice(o, 'channels', path, MULTITAP_CHANNELS),
    lowCutHz: readNumber(o, 'lowCutHz', path, 0, 100_000),
    lowCutBoostDb: readNumber(o, 'lowCutBoostDb', path, -100, 100),
    highCutHz: readNumber(o, 'highCutHz', path, 0, 100_000),
    highCutBoostDb: readNumber(o, 'highCutBoostDb', path, -100, 100),
  }
}

function readMultitapDelay(v: unknown, path: string): MultitapDelayParams {
  const o = readRecord(v, path)
  const taps = readList(o.taps, at(path, 'taps'), readMultitapTap, 10, 'has more than 10 taps')
  return {
    dryGain: readNumber(o, 'dryGain', path, -10, 10),
    unused: readNumber(o, 'unused', path, -10, 10),
    taps,
  }
}

// The dialog's edit box clamps, from Cool Edit's Full Reverb. The frequencies stop at 96 kHz, half the highest rate.
function readFullReverb(v: unknown, path: string): FullReverbParams {
  const o = readRecord(v, path)
  return {
    totalLengthMs: readNumber(o, 'totalLengthMs', path, 0, 10000),
    attackTimeMs: readNumber(o, 'attackTimeMs', path, 0, 10000),
    diffusion: readNumber(o, 'diffusion', path, 0, 1000),
    perception: readNumber(o, 'perception', path, 0, 1000),
    roomSizeM3: readNumber(o, 'roomSizeM3', path, 0.01, 1e6),
    dimension: readNumber(o, 'dimension', path, 0.001, 1000),
    leftRightPercent: readNumber(o, 'leftRightPercent', path, -100, 100),
    highPassHz: readNumber(o, 'highPassHz', path, 1, 96000),
    lowShelfHz: readNumber(o, 'lowShelfHz', path, 1, 96000),
    lowShelfDb: readNumber(o, 'lowShelfDb', path, -100, 100),
    midBandHz: readNumber(o, 'midBandHz', path, 1, 96000),
    midBandDb: readNumber(o, 'midBandDb', path, -100, 100),
    midBandQ: readNumber(o, 'midBandQ', path, 0, 100, true),
    highShelfHz: readNumber(o, 'highShelfHz', path, 1, 96000),
    highShelfDb: readNumber(o, 'highShelfDb', path, -100, 100),
    colorationMs: readNumber(o, 'colorationMs', path, 0, 10000),
    dryPercent: readNumber(o, 'dryPercent', path, 0, 1000),
    earlyPercent: readNumber(o, 'earlyPercent', path, 0, 1000),
    wetPercent: readNumber(o, 'wetPercent', path, 0, 1000),
    includeDirect: readBoolean(o, 'includeDirect', path),
    combine: readBoolean(o, 'combine', path),
  }
}

// The dialog's edit box clamps, from Cool Edit's Reverb.
function readReverb(v: unknown, path: string): ReverbParams {
  const o = readRecord(v, path)
  return {
    totalLengthMs: readNumber(o, 'totalLengthMs', path, 20, 10000),
    attackTimeMs: readNumber(o, 'attackTimeMs', path, 0, 10000),
    hfAbsorptionMs: readNumber(o, 'hfAbsorptionMs', path, 10, 4000),
    perception: readNumber(o, 'perception', path, 0, 200),
    dryPercent: readNumber(o, 'dryPercent', path, 0, 200),
    wetPercent: readNumber(o, 'wetPercent', path, 0, 500),
    combine: readBoolean(o, 'combine', path),
  }
}

// Cool Edit's Sweeping Phaser boxes take any number, so these ranges are wide. The center frequency stops at 96 kHz,
// half the highest rate, and the stepping frequency is floored at 0.5 Hz, as in Cool Edit.
const SWEEPS: readonly SweepingPhaserParams['sweep'][] = ['log', 'linear', 'steppedLog']

function readSweepingPhaser(v: unknown, path: string): SweepingPhaserParams {
  const o = readRecord(v, path)
  return {
    sweepGainDb: readNumber(o, 'sweepGainDb', path, -100, 100),
    resonanceQ: readNumber(o, 'resonanceQ', path, 0, 100),
    centerHz: readNumber(o, 'centerHz', path, 1, 96000),
    depth: readNumber(o, 'depth', path, 0, 100),
    rateHz: readNumber(o, 'rateHz', path, 0, 1000),
    masterGainDb: readNumber(o, 'masterGainDb', path, -100, 100),
    sinusoidal: readBoolean(o, 'sinusoidal', path),
    sweep: readChoice(o, 'sweep', path, SWEEPS),
    lowPass: readBoolean(o, 'lowPass', path),
    stepping: readBoolean(o, 'stepping', path),
    steppingHz: readNumber(o, 'steppingHz', path, 0.5, 1000),
    stereoPhaseDegrees: readNumber(o, 'stereoPhaseDegrees', path, -360, 360),
  }
}

// The dialog's edit box clamps, from Cool Edit's QuickVerb.
function readQuickverb(v: unknown, path: string): QuickverbParams {
  const o = readRecord(v, path)
  return {
    lowCutHz: readNumber(o, 'lowCutHz', path, 20, 20000),
    highCutHz: readNumber(o, 'highCutHz', path, 20, 20000),
    roomSize: readNumber(o, 'roomSize', path, 1, 100),
    decayMs: readNumber(o, 'decayMs', path, 20, 6000),
    diffusionPercent: readNumber(o, 'diffusionPercent', path, 0, 100),
    dryPercent: readNumber(o, 'dryPercent', path, 0, 100),
    wetPercent: readNumber(o, 'wetPercent', path, 0, 100),
  }
}

// Both graphs run 0..10000 on each axis. The delay graph's top is capped at 50 ms. The Frequency and stereo offset
// boxes have no limits, so these ranges are wide.
const DYNAMIC_DELAY_GRAPH_MAX = 10_000

function readDynamicDelay(v: unknown, path: string): DynamicDelayParams {
  const o = readRecord(v, path)
  const graph = (key: string) => readTimeGraph(o[key], at(path, key), DYNAMIC_DELAY_GRAPH_MAX, DYNAMIC_DELAY_GRAPH_MAX)
  return {
    delayPoints: graph('delayPoints'),
    feedbackPoints: graph('feedbackPoints'),
    delaySpline: readBoolean(o, 'delaySpline', path),
    feedbackSpline: readBoolean(o, 'feedbackSpline', path),
    loop: readBoolean(o, 'loop', path),
    loopHz: readNumber(o, 'loopHz', path, 0, 1000),
    mixPercent: readNumber(o, 'mixPercent', path, 0, 100),
    invert: readBoolean(o, 'invert', path),
    maxDelayMs: readNumber(o, 'maxDelayMs', path, 0, 50),
    stereoOffsetMs: readNumber(o, 'stereoOffsetMs', path, -1000, 1000),
  }
}

// The graphs run x 0..1000 and y 0..10000. The loop period is 0.01..1e7 s in every unit the dialog offers (100 Hz and
// 6000 BPM are 0.01 s), and 0.01..1e7 loops for Total Cycles. The Stop Band box has no limits, so its range is wide.
const DYNAMIC_EQ_FILTERS = ['lowPass', 'bandPass', 'highPass'] as const
const DYNAMIC_EQ_UNITS = ['seconds', 'hertz', 'beats', 'cycles'] as const

function readDynamicEq(v: unknown, path: string): DynamicEqParams {
  const o = readRecord(v, path)
  const graph = (key: string) => readTimeGraph(o[key], at(path, key), 1000, 10_000)
  return {
    filterType: readChoice(o, 'filterType', path, DYNAMIC_EQ_FILTERS),
    gainPoints: graph('gainPoints'),
    frequencyPoints: graph('frequencyPoints'),
    qPoints: graph('qPoints'),
    gainSpline: readBoolean(o, 'gainSpline', path),
    frequencySpline: readBoolean(o, 'frequencySpline', path),
    qSpline: readBoolean(o, 'qSpline', path),
    loop: readBoolean(o, 'loop', path),
    loopPeriod: readNumber(o, 'loopPeriod', path, 0.01, 1e7),
    loopUnit: readChoice(o, 'loopUnit', path, DYNAMIC_EQ_UNITS),
    stopBandDb: readNumber(o, 'stopBandDb', path, -1000, 1000),
  }
}

// The graph runs x 0..4096 from 0 Hz to Nyquist and y 0..3600 from Min to Max degrees. Its ends sit at x 0 and 4096,
// because the graph reads 0 past its last point.
const PHASE_SHIFTER_CHANNELS = ['left', 'right', 'both'] as const

// Cool Edit doesn't limit the Notch Filter's numbers, so these only keep them finite.
const NOTCH_TONES = 6
const NOTCH_MAX_HZ = 1e6
const NOTCH_MAX_DB = 1e6

function readNotchFilter(v: unknown, path: string): NotchFilterParams {
  const o = readRecord(v, path)
  const tp = at(path, 'tones')
  if (!Array.isArray(o.tones) || o.tones.length !== NOTCH_TONES) fail(tp, `must be a list of ${NOTCH_TONES} tones`)
  const tones = o.tones.map((t: unknown, i: number) => {
    const p = at(tp, i)
    const r = readRecord(t, p)
    return {
      enabled: readBoolean(r, 'enabled', p),
      frequencyHz: readNumber(r, 'frequencyHz', p, 0, NOTCH_MAX_HZ, true),
      attenuationDb: readNumber(r, 'attenuationDb', p, -NOTCH_MAX_DB, NOTCH_MAX_DB),
    }
  })
  return {
    tones,
    fixAttenuation: readBoolean(o, 'fixAttenuation', path),
    fixedAttenuationDb: readNumber(o, 'fixedAttenuationDb', path, -NOTCH_MAX_DB, NOTCH_MAX_DB),
    dtmfLower: readBoolean(o, 'dtmfLower', path),
    dtmfLowerAttenuationDb: readNumber(o, 'dtmfLowerAttenuationDb', path, -NOTCH_MAX_DB, NOTCH_MAX_DB),
    dtmfUpper: readBoolean(o, 'dtmfUpper', path),
    dtmfUpperAttenuationDb: readNumber(o, 'dtmfUpperAttenuationDb', path, -NOTCH_MAX_DB, NOTCH_MAX_DB),
    width: readChoice(o, 'width', path, NOTCH_FILTER_WIDTHS),
  }
}

// Cool Edit doesn't limit the Parametric Equalizer's numbers, so these only keep them finite.
const PARA_BANDS = 5
const PARA_MAX_HZ = 1e6
const PARA_MAX_DB = 1e6

function readParametricEqualizer(v: unknown, path: string): ParametricEqualizerParams {
  const o = readRecord(v, path)
  const bp = at(path, 'bands')
  if (!Array.isArray(o.bands) || o.bands.length !== PARA_BANDS) fail(bp, `must be a list of ${PARA_BANDS} bands`)
  const bands = o.bands.map((b: unknown, i: number) => {
    const p = at(bp, i)
    const r = readRecord(b, p)
    return {
      enabled: readBoolean(r, 'enabled', p),
      frequencyHz: readNumber(r, 'frequencyHz', p, 0, PARA_MAX_HZ),
      width: readNumber(r, 'width', p, 0, PARA_MAX_HZ),
      gainDb: readNumber(r, 'gainDb', p, -PARA_MAX_DB, PARA_MAX_DB),
    }
  })
  return {
    constantQ: readBoolean(o, 'constantQ', path),
    lowShelfHz: readNumber(o, 'lowShelfHz', path, 0, PARA_MAX_HZ, true),
    lowShelfDb: readNumber(o, 'lowShelfDb', path, -PARA_MAX_DB, PARA_MAX_DB),
    highShelfHz: readNumber(o, 'highShelfHz', path, 0, PARA_MAX_HZ, true),
    highShelfDb: readNumber(o, 'highShelfDb', path, -PARA_MAX_DB, PARA_MAX_DB),
    bands,
    masterGainDb: readNumber(o, 'masterGainDb', path, -PARA_MAX_DB, PARA_MAX_DB),
  }
}

// Cool Edit doesn't limit these numbers either; the design caps the order at 200 / (taps + 1) or less.
const SCIFILT_MAX_ORDER = 200
const SCIFILT_MAX = 1e6

function readScientificFilters(v: unknown, path: string): ScientificFiltersParams {
  const o = readRecord(v, path)
  const ep = at(path, 'edgeFractions')
  if (!Array.isArray(o.edgeFractions) || o.edgeFractions.length !== 4) fail(ep, 'must be a list of 4 numbers')
  const e = o.edgeFractions.map((x: unknown, i: number) => {
    if (typeof x !== 'number' || !Number.isFinite(x) || x <= 0 || x >= 0.5)
      fail(at(ep, i), 'must be above 0 and below 0.5')
    return x
  })
  return {
    type: readChoice(o, 'type', path, SCIENTIFIC_FILTERS_TYPES),
    mode: readChoice(o, 'mode', path, SCIENTIFIC_FILTERS_MODES),
    order: readInteger(o, 'order', path, 1, SCIFILT_MAX_ORDER),
    fixedOrder: readBoolean(o, 'fixedOrder', path),
    stopAttenuationDb: readNumber(o, 'stopAttenuationDb', path, -SCIFILT_MAX, SCIFILT_MAX),
    edgeFractions: [e[0], e[1], e[2], e[3]],
    passRippleDb: readNumber(o, 'passRippleDb', path, -SCIFILT_MAX, SCIFILT_MAX),
    gainLeft: readNumber(o, 'gainLeft', path, -SCIFILT_MAX, SCIFILT_MAX),
    gainRight: readNumber(o, 'gainRight', path, -SCIFILT_MAX, SCIFILT_MAX),
    graphFloorDb: readNumber(o, 'graphFloorDb', path, -SCIFILT_MAX, SCIFILT_MAX),
    showDelay: readBoolean(o, 'showDelay', path),
  }
}

// The Click/Pop Eliminator dialog's limits. A reject of -1 takes its detect value, as Cool Edit's dialog does.
function readClickReject(o: Rec, key: string, path: string, detect: number): number {
  if (o[key] === -1) return detect
  return readNumber(o, key, path, 1, 150)
}

function readClickPopEliminator(v: unknown, path: string): ClickPopEliminatorParams {
  const o = readRecord(v, path)
  const maxDetect = readNumber(o, 'maxDetect', path, 1, 150)
  const avgDetect = readNumber(o, 'avgDetect', path, 1, 150)
  const minDetect = readNumber(o, 'minDetect', path, 1, 150)
  return {
    maxDetect,
    avgDetect,
    minDetect,
    maxReject: readClickReject(o, 'maxReject', path, maxDetect),
    avgReject: readClickReject(o, 'avgReject', path, avgDetect),
    minReject: readClickReject(o, 'minReject', path, minDetect),
    maxThresholdDb: readNumber(o, 'maxThresholdDb', path, -120, 10),
    avgThresholdDb: readNumber(o, 'avgThresholdDb', path, -120, 10),
    minThresholdDb: readNumber(o, 'minThresholdDb', path, -120, 10),
    fftSize: readInteger(o, 'fftSize', path, 8, 4096),
    fftAuto: readBoolean(o, 'fftAuto', path),
    popOversamples: readInteger(o, 'popOversamples', path, 0, 300),
    runSize: readInteger(o, 'runSize', path, 0, 1000),
    secondLevel: readBoolean(o, 'secondLevel', path),
    multiplePass: readBoolean(o, 'multiplePass', path),
    passes: readInteger(o, 'passes', path, 1, 32),
    bigPops: readBoolean(o, 'bigPops', path),
    bigPopsLevel: readNumber(o, 'bigPopsLevel', path, 30, 200),
    smoothCrackle: readBoolean(o, 'smoothCrackle', path),
    sensitivity: readNumber(o, 'sensitivity', path, 4, 50),
    discrimination: readNumber(o, 'discrimination', path, 2, 100),
    pulseTrain: readBoolean(o, 'pulseTrain', path),
    linkChannels: readBoolean(o, 'linkChannels', path),
    keepOnlyClicks: readBoolean(o, 'keepOnlyClicks', path),
  }
}

// The limits Clip Restoration holds each setting to before it runs.
function readClipRestoration(v: unknown, path: string): ClipRestorationParams {
  const o = readRecord(v, path)
  return {
    fftSize: readInteger(o, 'fftSize', path, 8, 128),
    minRunSize: readInteger(o, 'minRunSize', path, 1, 20),
    attenuationDb: readNumber(o, 'attenuationDb', path, -100, 100),
    useFft: readBoolean(o, 'useFft', path),
    overheadPercent: readNumber(o, 'overheadPercent', path, 0, 50),
  }
}

// The dialog's slider limits, and the graph's axes.
function readBrainwaveSynchronizer(v: unknown, path: string): BrainwaveSynchronizerParams {
  const o = readRecord(v, path)
  const L = BRAINWAVE_SYNCHRONIZER_LIMITS
  const num = (key: string, r: { min: number; max: number }) => readNumber(o, key, path, r.min, r.max)
  return {
    points: readTimeGraph(
      o.points,
      at(path, 'points'),
      BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX,
      BRAINWAVE_SYNCHRONIZER_GRAPH_Y_MAX,
    ),
    spline: readBoolean(o, 'spline', path),
    smoothWaves: readBoolean(o, 'smoothWaves', path),
    highFrequencyHz: num('highFrequencyHz', L.frequencyHz),
    highIntensity: num('highIntensity', L.intensity),
    highCentering: num('highCentering', L.centering),
    lowFrequencyHz: num('lowFrequencyHz', L.frequencyHz),
    lowIntensity: num('lowIntensity', L.intensity),
    lowCentering: num('lowCentering', L.centering),
  }
}

// The limits `clampDopplerShifter` holds the settings to.
function readDopplerShifter(v: unknown, path: string): DopplerShifterParams {
  const o = readRecord(v, path)
  return {
    quality: readInteger(o, 'quality', path, 0, 5),
    distanceM: readNumber(o, 'distanceM', path, 0.01, 100000),
    velocityMps: readNumber(o, 'velocityMps', path, 0.1, 355),
    angleDeg: readNumber(o, 'angleDeg', path, 0, 360),
    frontM: readNumber(o, 'frontM', path, -10000, 10000),
    rightM: readNumber(o, 'rightM', path, -10000, 10000),
    circular: readBoolean(o, 'circular', path),
    volumeByDistance: readBoolean(o, 'volumeByDistance', path),
    volumeByDirection: readBoolean(o, 'volumeByDirection', path),
  }
}

// The limits `clampStretch` holds the settings to. The overlap is a fraction, up to 50 as in Cool Edit.
function readStretch(v: unknown, path: string): StretchParams {
  const o = readRecord(v, path)
  return {
    initialRatio: readNumber(o, 'initialRatio', path, STRETCH_RATIO_MIN, STRETCH_RATIO_MAX),
    finalRatio: readNumber(o, 'finalRatio', path, STRETCH_RATIO_MIN, STRETCH_RATIO_MAX),
    gliding: readBoolean(o, 'gliding', path),
    mode: readChoice(o, 'mode', path, ['time', 'pitch', 'resample'] as const),
    precision: readChoice(o, 'precision', path, ['low', 'medium', 'high'] as const),
    spliceHz: readNumber(o, 'spliceHz', path, STRETCH_SPLICE_HZ_MIN, STRETCH_SPLICE_HZ_MAX),
    overlap: readNumber(o, 'overlap', path, 0, 50),
    autoDefaults: readBoolean(o, 'autoDefaults', path),
  }
}

// The dialog's limits, and the graph's axes.
function readPitchBender(v: unknown, path: string): PitchBenderParams {
  const o = readRecord(v, path)
  return {
    points: readTimeGraph(o.points, at(path, 'points'), PITCH_BENDER_GRAPH_MAX, PITCH_BENDER_GRAPH_MAX),
    spline: readBoolean(o, 'spline', path),
    quality: readInteger(o, 'quality', path, 0, PITCH_BENDER_QUALITY_MAX),
    rangeMode: readChoice(o, 'rangeMode', path, PITCH_BENDER_RANGE_MODES),
    rangeSemitones: readInteger(o, 'rangeSemitones', path, PITCH_BENDER_SEMITONES_MIN, PITCH_BENDER_SEMITONES_MAX),
    bpmRange: readInteger(o, 'bpmRange', path, PITCH_BENDER_BPM_MIN, PITCH_BENDER_BPM_MAX),
    baseBpm: readNumber(o, 'baseBpm', path, PITCH_BENDER_BASE_BPM_MIN, PITCH_BENDER_BASE_BPM_MAX),
  }
}

// Staff steps 0..28 reach two octaves either side of the reference line, and accidentals a double flat or sharp.
// That holds a voice's length factor under 2^5.5 before the octave, so a song can't ask for an unbounded buffer.
// The 256-note cap is Cool Edit's note buffer (256 entries of 12 bytes).
const MUSIC_STEP_MAX = 28
const MUSIC_ACCIDENTAL_MAX = 2

function readMusicNote(v: unknown, path: string): MusicNote {
  const o = readRecord(v, path)
  return {
    step: readInteger(o, 'step', path, 0, MUSIC_STEP_MAX),
    duration: readInteger(o, 'duration', path, 0, MUSIC_DURATIONS.length - 1),
    accidental: readInteger(o, 'accidental', path, -MUSIC_ACCIDENTAL_MAX, MUSIC_ACCIDENTAL_MAX),
    mask: readInteger(o, 'mask', path, 0, MUSIC_VOICE_MASK),
  }
}

function readMusic(v: unknown, path: string): MusicParams {
  const o = readRecord(v, path)
  return {
    key: readInteger(o, 'key', path, 0, 11),
    tempo: readInteger(o, 'tempo', path, MUSIC_TEMPO_MIN, MUSIC_TEMPO_MAX),
    octave: readInteger(o, 'octave', path, -3, 3),
    exactTune: readBoolean(o, 'exactTune', path),
    constantDuration: readBoolean(o, 'constantDuration', path),
    chordType: readInteger(o, 'chordType', path, 0, MUSIC_CHORDS.length - 1),
    chordVoices: readInteger(o, 'chordVoices', path, 2, 4),
    notes: readList(o.notes, at(path, 'notes'), readMusicNote, MUSIC_MAX_NOTES),
  }
}

// Both graphs run 0..4096 on each axis.
function readDistortion(v: unknown, path: string): DistortionParams {
  const o = readRecord(v, path)
  const graph = (key: string) => readTimeGraph(o[key], at(path, key), DISTORTION_GRAPH_MAX, DISTORTION_GRAPH_MAX)
  return {
    positive: graph('positive'),
    symmetric: readBoolean(o, 'symmetric', path),
    negative: graph('negative'),
    positiveSpline: readBoolean(o, 'positiveSpline', path),
    negativeSpline: readBoolean(o, 'negativeSpline', path),
  }
}

// Each floor graph runs x 0..4096 from 0 Hz to Nyquist and y 0..8000, ending at x 0 and 4096.
function readHissFloor(v: unknown, pp: string): { x: number; y: number }[] {
  const points = readTimeGraph(v, pp, HISS_FLOOR_X_MAX, HISS_FLOOR_Y_MAX)
  if (points[0].x !== 0) fail(at(at(pp, 0), 'x'), 'must be 0')
  if (points[points.length - 1].x !== HISS_FLOOR_X_MAX)
    fail(at(at(pp, points.length - 1), 'x'), `must be ${HISS_FLOOR_X_MAX}`)
  return points
}

const HISS_MAX_DB = 200

function readHissReduction(v: unknown, path: string): HissReductionParams {
  const o = readRecord(v, path)
  const fftSize = readChoice(o, 'fftSize', path, HISS_REDUCTION_FFT_SIZES)
  return {
    noiseFloorAdjustDb: readNumber(o, 'noiseFloorAdjustDb', path, -40, 40),
    fftSize,
    precisionFactor: readInteger(o, 'precisionFactor', path, 3, fftSize),
    transitionWidthDb: readNumber(o, 'transitionWidthDb', path, 0.5, HISS_MAX_DB),
    keepOnlyHiss: readBoolean(o, 'keepOnlyHiss', path),
    reduceByDb: readNumber(o, 'reduceByDb', path, 0, HISS_MAX_DB),
    spectralDecayPercent: readNumber(o, 'spectralDecayPercent', path, 0, 100),
    leftFloor: readHissFloor(o.leftFloor, at(path, 'leftFloor')),
    rightFloor: readHissFloor(o.rightFloor, at(path, 'rightFloor')),
    noiseFloorPoints: readInteger(o, 'noiseFloorPoints', path, 3, 50),
  }
}

// Noise Reduction's graph: x 0..16384 from 0 Hz to Nyquist, y 0..2000, from x 0 to at least 16383 as Flat sets it.
const NR_GRAPH_X_MAX = 16384
const NR_GRAPH_X_END = 16383
const NR_GRAPH_Y_MAX = 2000
// A profile bin is a magnitude on a full-scale-1 scale; this keeps it finite with room for any real input.
const NR_PROFILE_MAX = 1e6

function readProfileBins(o: Rec, key: string, path: string, bins: number): number[] {
  const v = o[key]
  const p = at(path, key)
  if (!Array.isArray(v) || v.length !== bins) fail(p, `must be a list of ${bins} numbers`)
  return v.map((x, i) => {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > NR_PROFILE_MAX)
      fail(at(p, i), `must be a number from 0 to ${NR_PROFILE_MAX}`)
    return x
  })
}

function readProfileChannel(v: unknown, path: string, bins: number): NoiseProfileChannelData {
  const o = readRecord(v, path)
  return {
    min: readProfileBins(o, 'min', path, bins),
    max: readProfileBins(o, 'max', path, bins),
    rms: readProfileBins(o, 'rms', path, bins),
  }
}

function readNoiseProfile(v: unknown, path: string, fftSize: number): NoiseProfileData {
  const o = readRecord(v, path)
  if (o.fftSize !== fftSize) fail(at(path, 'fftSize'), `must be ${fftSize}, the FFT size`)
  const cp = at(path, 'channels')
  if (!Array.isArray(o.channels) || o.channels.length !== 2) fail(cp, 'must be a list of 2 channels')
  const bins = fftSize / 2
  return {
    fftSize,
    count: readInteger(o, 'count', path, 0, 65535),
    channels: [readProfileChannel(o.channels[0], at(cp, 0), bins), readProfileChannel(o.channels[1], at(cp, 1), bins)],
  }
}

function readNoiseReduction(v: unknown, path: string): NoiseReductionParams {
  const o = readRecord(v, path)
  const fftSize = readChoice(o, 'fftSize', path, NOISE_REDUCTION_FFT_SIZES)
  const pp = at(path, 'points')
  const points = readTimeGraph(o.points, pp, NR_GRAPH_X_MAX, NR_GRAPH_Y_MAX)
  if (points[0].x !== 0) fail(at(at(pp, 0), 'x'), 'must be 0')
  if (points[points.length - 1].x < NR_GRAPH_X_END)
    fail(at(at(pp, points.length - 1), 'x'), `must be at least ${NR_GRAPH_X_END}`)
  return {
    levelPercent: readNumber(o, 'levelPercent', path, 0, 100),
    fftSize,
    snapshots: readInteger(o, 'snapshots', path, 8, 65535),
    precision: readInteger(o, 'precision', path, 3, fftSize),
    reduceByDb: readNumber(o, 'reduceByDb', path, 1, 100),
    smoothingAmount: readNumber(o, 'smoothingAmount', path, 0, 100),
    transitionWidthDb: readNumber(o, 'transitionWidthDb', path, 0, MAX_DB),
    spectralDecayPercent: readNumber(o, 'spectralDecayPercent', path, 0, 100),
    keepOnlyNoise: readBoolean(o, 'keepOnlyNoise', path),
    logScale: readBoolean(o, 'logScale', path),
    points,
    profile: readNoiseProfile(o.profile, at(path, 'profile'), fftSize),
  }
}

export const NOISE_PROFILE_FORMAT = 'cool-edit-pro-noise-profile'
export const NOISE_PROFILE_VERSION = 1
/** The largest profile file read. The largest profile, at FFT size 24000, is under 2 MB. */
export const NOISE_PROFILE_MAX_BYTES = 4 * 1024 * 1024

/** A saved noise profile: the bins, their FFT size, the rate they came from, and whether the right side is its own. */
export interface NoiseProfileFile {
  sampleRate: number
  fftSize: number
  stereo: boolean
  profile: NoiseProfileData
}

/** The JSON text of a profile file. */
export function noiseProfileFileToJson(f: NoiseProfileFile): string {
  return JSON.stringify({ format: NOISE_PROFILE_FORMAT, version: NOISE_PROFILE_VERSION, ...f })
}

/** Reads a profile file's text. Throws an Error a user can read if the file is bad or too big. */
export function readNoiseProfileFile(text: string): NoiseProfileFile {
  if (text.length > NOISE_PROFILE_MAX_BYTES)
    throw new Error(`The file is larger than ${NOISE_PROFILE_MAX_BYTES / 1024 / 1024} MB, so it isn’t a noise profile.`)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('The file isn’t valid JSON.')
  }
  if (!isRecord(data) || data.format !== NOISE_PROFILE_FORMAT)
    throw new Error('The file isn’t a Cool Edit Pro noise profile.')
  if (data.version !== NOISE_PROFILE_VERSION) throw new Error('The noise profile has an unknown version number.')
  const fftSize = readChoice(data, 'fftSize', '', NOISE_REDUCTION_FFT_SIZES)
  return {
    sampleRate: readInteger(data, 'sampleRate', '', 1, 10_000_000),
    fftSize,
    stereo: readBoolean(data, 'stereo', ''),
    profile: readNoiseProfile(data.profile, 'profile', fftSize),
  }
}

// Convolution's Volume and Shift fields aren't capped in Cool Edit; these keep them finite and in reach.
const CONVOLUTION_MAX_VOLUME = 100_000
const CONVOLUTION_MAX_SHIFT_MS = 600_000

function readConvolutionImpulse(v: unknown, path: string): ConvolutionImpulseData | null {
  if (v === null) return null
  const o = readRecord(v, path)
  const channels = readChoice(o, 'channels', path, [1, 2] as const)
  const sp = at(path, 'samples')
  const max = CONVOLUTION_MAX_IMPULSE_FRAMES * channels
  if (!Array.isArray(o.samples) || o.samples.length > max || o.samples.length % channels !== 0)
    fail(sp, `must be a list of at most ${max} numbers, a whole number of frames`)
  const samples = o.samples.map((x: unknown, i) => {
    if (typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > CONVOLUTION_MAX_SAMPLE)
      fail(at(sp, i), `must be a number from -${CONVOLUTION_MAX_SAMPLE} to ${CONVOLUTION_MAX_SAMPLE}`)
    return x
  })
  return { channels, samples }
}

function readConvolution(v: unknown, path: string): ConvolutionParams {
  const o = readRecord(v, path)
  return {
    volumePercent: readNumber(o, 'volumePercent', path, -CONVOLUTION_MAX_VOLUME, CONVOLUTION_MAX_VOLUME),
    shiftMs: readNumber(o, 'shiftMs', path, -CONVOLUTION_MAX_SHIFT_MS, CONVOLUTION_MAX_SHIFT_MS),
    impulse: readConvolutionImpulse(o.impulse, at(path, 'impulse')),
  }
}

// Intensity as the field takes it (under 1 becomes 1), with a cap; the duration and the delay within reach.
const NOISE_INTENSITY_MAX = 1000
const NOISE_MAX_SECONDS = 3600
const NOISE_MAX_DELAY_US = 5000

function readNoise(v: unknown, path: string): NoiseParams {
  const o = readRecord(v, path)
  return {
    color: readChoice(o, 'color', path, ['brown', 'pink', 'white'] as const),
    style: readChoice(o, 'style', path, ['spatial', 'independent', 'mono', 'inverse'] as const),
    intensity: readNumber(o, 'intensity', path, 1, NOISE_INTENSITY_MAX),
    durationSeconds: readNumber(o, 'durationSeconds', path, 0, NOISE_MAX_SECONDS),
    spatialDelayUs: readNumber(o, 'spatialDelayUs', path, 0, NOISE_MAX_DELAY_US),
  }
}

// Tones: the dialog's sliders (volume 0 to -80 dB, phase difference 0 to 360 degrees, amplitudes 0 to 100 %), and
// caps on the fields that the dialog leaves open.
const TONES_COMPONENTS = 5
const TONES_MAX_HZ = 100_000
const TONES_MAX_MULTIPLIER = 1000
const TONES_MAX_CHARACTERISTIC = 100_000
const TONES_MAX_RATE = 1000

function readNumberRow(o: Rec, key: string, path: string, length: number, min: number, max: number): number[] {
  const v = o[key]
  const p = at(path, key)
  if (!Array.isArray(v) || v.length !== length) fail(p, `must be a list of ${length} numbers`)
  return v.map((x: unknown, i) => readNumber({ [i]: x }, String(i), p, min, max))
}

function readTonesSweep(o: Rec, path: string) {
  return {
    baseHz: readNumber(o, 'baseHz', path, 0, TONES_MAX_HZ),
    modulateByHz: readNumber(o, 'modulateByHz', path, 0, TONES_MAX_HZ),
    modulationHz: readNumber(o, 'modulationHz', path, 0, TONES_MAX_HZ),
    amplitudes: readNumberRow(o, 'amplitudes', path, TONES_COMPONENTS, 0, 1),
    multipliers: readNumberRow(o, 'multipliers', path, TONES_COMPONENTS, 0, TONES_MAX_MULTIPLIER),
    characteristic: readNumber(o, 'characteristic', path, 0, TONES_MAX_CHARACTERISTIC),
  }
}

function readTones(v: unknown, path: string): TonesParams {
  const o = readRecord(v, path)
  return {
    ...readTonesSweep(o, path),
    flavor: readChoice(o, 'flavor', path, ['sine', 'triangle', 'square', 'inverseSine'] as const),
    locked: readBoolean(o, 'locked', path),
    final: readTonesSweep(readRecord(o.final, at(path, 'final')), at(path, 'final')),
    durationSeconds: readNumber(o, 'durationSeconds', path, 0, NOISE_MAX_SECONDS),
    volumeLeftDb: readNumber(o, 'volumeLeftDb', path, -80, 0),
    volumeRightDb: readNumber(o, 'volumeRightDb', path, -80, 0),
    phaseDifferenceDeg: readNumber(o, 'phaseDifferenceDeg', path, 0, 360),
    phaseChangeRate: readNumber(o, 'phaseChangeRate', path, -TONES_MAX_RATE, TONES_MAX_RATE),
    startPhaseDeg: readNumber(o, 'startPhaseDeg', path, -360, 360),
    dcOffsetPercent: readNumber(o, 'dcOffsetPercent', path, -100, 100),
    logSweep: readBoolean(o, 'logSweep', path),
    mode: readChoice(o, 'mode', path, ['generate', 'modulate', 'mix', 'demodulate'] as const),
  }
}

// DTMF Signals: the dialog's limits. The dial string holds 255 characters, as Cool Edit's buffer does.
const DTMF_MAX_DIAL = 255
const DTMF_MAX_SECONDS = 10
const DTMF_MAX_HZ = 50_000

function readText(o: Rec, key: string, path: string, min: number, max: number): string {
  const v = o[key]
  const p = at(path, key)
  if (typeof v !== 'string') fail(p, 'must be text')
  if (v.length < min || v.length > max) fail(p, `must be ${min} to ${max} characters`)
  return v
}

function readDtmf(v: unknown, path: string): DtmfParams {
  const o = readRecord(v, path)
  return {
    dialString: readText(o, 'dialString', path, 0, DTMF_MAX_DIAL),
    toneSeconds: readNumber(o, 'toneSeconds', path, 0.001, DTMF_MAX_SECONDS),
    breakSeconds: readNumber(o, 'breakSeconds', path, 0, DTMF_MAX_SECONDS),
    pauseSeconds: readNumber(o, 'pauseSeconds', path, 0.001, DTMF_MAX_SECONDS),
    pauseCharacter: readText(o, 'pauseCharacter', path, 1, 1),
    signals: readChoice(o, 'signals', path, ['dtmf', 'mf', 'custom'] as const),
    amplitude: readNumber(o, 'amplitude', path, 0, 2),
    lowHz: readNumberRow(o, 'lowHz', path, 4, 0, DTMF_MAX_HZ),
    highHz: readNumberRow(o, 'highHz', path, 4, 0, DTMF_MAX_HZ),
    twistDb: readNumber(o, 'twistDb', path, -100, 100),
  }
}

function readGraphicPhaseShifter(v: unknown, path: string): GraphicPhaseShifterParams {
  const o = readRecord(v, path)
  const pp = at(path, 'points')
  const points = readTimeGraph(o.points, pp, PHASE_GRAPH_X_MAX, PHASE_GRAPH_Y_MAX)
  if (points.length < 2) fail(pp, 'must have at least two points')
  if (points[0].x !== 0) fail(at(at(pp, 0), 'x'), 'must be 0')
  if (points[points.length - 1].x !== PHASE_GRAPH_X_MAX)
    fail(at(at(pp, points.length - 1), 'x'), `must be ${PHASE_GRAPH_X_MAX}`)
  return {
    fftSize: readChoice(o, 'fftSize', path, PHASE_SHIFTER_FFT_SIZES),
    points,
    logScale: readBoolean(o, 'logScale', path),
    spline: readBoolean(o, 'spline', path),
    minDegrees: readNumber(o, 'minDegrees', path, -1e6, 1e6),
    maxDegrees: readNumber(o, 'maxDegrees', path, -1e6, 1e6),
    channel: readChoice(o, 'channel', path, PHASE_SHIFTER_CHANNELS),
  }
}

const ECHO_EQ_BANDS = 8

function readEcho(v: unknown, path: string): EchoParams {
  const o = readRecord(v, path)
  const percent = (k: string) => readNumber(o, k, path, 0, 100)
  const eqPath = at(path, 'eqDb')
  if (!Array.isArray(o.eqDb) || o.eqDb.length !== ECHO_EQ_BANDS)
    fail(eqPath, `must be a list of ${ECHO_EQ_BANDS} numbers`)
  const eq: Rec = { ...o.eqDb }
  return {
    leftDecayPercent: percent('leftDecayPercent'),
    leftDelayMs: readNumber(o, 'leftDelayMs', path, 0, 20000),
    leftInitialPercent: percent('leftInitialPercent'),
    rightDecayPercent: percent('rightDecayPercent'),
    rightDelayMs: readNumber(o, 'rightDelayMs', path, 0, 20000),
    rightInitialPercent: percent('rightInitialPercent'),
    echoBounce: readBoolean(o, 'echoBounce', path),
    lockLeftRight: readBoolean(o, 'lockLeftRight', path),
    continueBeyondSelection: readBoolean(o, 'continueBeyondSelection', path),
    eqDb: o.eqDb.map((_, i) => readNumber(eq, String(i), eqPath, -15, 15)),
  }
}

// The dialog has no upper limit on Intensity or the dampings. It caps Echoes at 500,000, and the effect clamps the
// dimensions to 10,000 ft and the damping frequency to 20 Hz..half the rate. 96 kHz covers a 192 kHz file.
const CHAMBER_MAX_FT = 10_000

function readEchoChamber(v: unknown, path: string): EchoChamberParams {
  const o = readRecord(v, path)
  const point = (key: string): [number, number, number] => {
    const p = at(path, key)
    const a = o[key]
    if (!Array.isArray(a) || a.length !== 3) fail(p, 'must be a list of 3 numbers')
    const r: Rec = { ...a }
    return [0, 1, 2].map((i) => readNumber(r, String(i), p, 0, Infinity)) as [number, number, number]
  }
  const d = readRecord(o.damping, at(path, 'damping'))
  const dp = at(path, 'damping')
  const damp = (k: string) => readNumber(d, k, dp, 0, Infinity)
  return {
    intensity: readNumber(o, 'intensity', path, 0, Infinity),
    echoes: readInteger(o, 'echoes', path, 0, 500_000),
    widthFt: readNumber(o, 'widthFt', path, 0, CHAMBER_MAX_FT, true),
    lengthFt: readNumber(o, 'lengthFt', path, 0, CHAMBER_MAX_FT, true),
    heightFt: readNumber(o, 'heightFt', path, 0, CHAMBER_MAX_FT, true),
    sourceLeftFt: point('sourceLeftFt'),
    sourceRightFt: point('sourceRightFt'),
    micLeftFt: point('micLeftFt'),
    micRightFt: point('micRightFt'),
    damping: {
      left: damp('left'),
      right: damp('right'),
      front: damp('front'),
      back: damp('back'),
      ceiling: damp('ceiling'),
      floor: damp('floor'),
    },
    mixLeftRight: readBoolean(o, 'mixLeftRight', path),
    dampingFrequencyHz: readNumber(o, 'dampingFrequencyHz', path, 20, 96_000),
  }
}

// The effect clamps the look-ahead to 10,000 samples, so no rate needs more than 10 s.
const HARD_LIMITING_MAX_LOOK_AHEAD_MS = 10_000

function readHardLimiting(v: unknown, path: string): HardLimitingParams {
  const o = readRecord(v, path)
  const r = HARD_LIMITING_RANGES
  return {
    limitDb: readNumber(o, 'limitDb', path, r.limitDb.min, r.limitDb.max),
    boostDb: readNumber(o, 'boostDb', path, r.boostDb.min, r.boostDb.max),
    lookAheadMs: readNumber(o, 'lookAheadMs', path, 0, HARD_LIMITING_MAX_LOOK_AHEAD_MS),
    releaseMs: readNumber(o, 'releaseMs', path, r.releaseMs.min, r.releaseMs.max),
    linkChannels: readBoolean(o, 'linkChannels', path),
  }
}

function readStep(v: unknown, path: string): EffectStep {
  const o = readRecord(v, path)
  const pp = at(path, 'params')
  const effect = o.effect
  if (effect === 'fft-filter') return { effect, params: readFft(o.params, pp) }
  if (effect === 'dynamics') return { effect, params: readDynamics(o.params, pp) }
  if (effect === 'normalize') return { effect, params: readNormalize(o.params, pp) }
  if (effect === 'amplify') return { effect, params: readAmplify(o.params, pp) }
  if (effect === 'channel-mixer') return { effect, params: readChannelMixer(o.params, pp) }
  if (effect === 'envelope') return { effect, params: readEnvelope(o.params, pp) }
  if (effect === 'stereo-field-rotate') return { effect, params: readStereoFieldRotate(o.params, pp) }
  if (effect === 'chorus') return { effect, params: readChorus(o.params, pp) }
  if (effect === 'delay') return { effect, params: readDelay(o.params, pp) }
  if (effect === 'flanger') return { effect, params: readFlanger(o.params, pp) }
  if (effect === 'multitap-delay') return { effect, params: readMultitapDelay(o.params, pp) }
  if (effect === 'full-reverb') return { effect, params: readFullReverb(o.params, pp) }
  if (effect === 'quickverb') return { effect, params: readQuickverb(o.params, pp) }
  if (effect === 'reverb') return { effect, params: readReverb(o.params, pp) }
  if (effect === 'sweeping-phaser') return { effect, params: readSweepingPhaser(o.params, pp) }
  if (effect === 'dynamic-delay') return { effect, params: readDynamicDelay(o.params, pp) }
  if (effect === 'dynamic-eq') return { effect, params: readDynamicEq(o.params, pp) }
  if (effect === 'graphic-phase-shifter') return { effect, params: readGraphicPhaseShifter(o.params, pp) }
  if (effect === 'notch-filter') return { effect, params: readNotchFilter(o.params, pp) }
  if (effect === 'parametric-equalizer') return { effect, params: readParametricEqualizer(o.params, pp) }
  if (effect === 'scientific-filters') return { effect, params: readScientificFilters(o.params, pp) }
  if (effect === 'click-pop-eliminator') return { effect, params: readClickPopEliminator(o.params, pp) }
  if (effect === 'clip-restoration') return { effect, params: readClipRestoration(o.params, pp) }
  if (effect === 'pitch-bender') return { effect, params: readPitchBender(o.params, pp) }
  if (effect === 'doppler-shifter') return { effect, params: readDopplerShifter(o.params, pp) }
  if (effect === 'stretch') return { effect, params: readStretch(o.params, pp) }
  if (effect === 'music') return { effect, params: readMusic(o.params, pp) }
  if (effect === 'distortion') return { effect, params: readDistortion(o.params, pp) }
  if (effect === 'hiss-reduction') return { effect, params: readHissReduction(o.params, pp) }
  if (effect === 'noise-reduction') return { effect, params: readNoiseReduction(o.params, pp) }
  if (effect === 'convolution') return { effect, params: readConvolution(o.params, pp) }
  if (effect === 'noise') return { effect, params: readNoise(o.params, pp) }
  if (effect === 'tones') return { effect, params: readTones(o.params, pp) }
  if (effect === 'dtmf') return { effect, params: readDtmf(o.params, pp) }
  if (effect === 'brainwave-synchronizer') return { effect, params: readBrainwaveSynchronizer(o.params, pp) }
  if (effect === 'echo') return { effect, params: readEcho(o.params, pp) }
  if (effect === 'echo-chamber') return { effect, params: readEchoChamber(o.params, pp) }
  if (effect === 'pan-expand') return { effect, params: readPanExpand(o.params, pp) }
  if (effect === 'hard-limiting') return { effect, params: readHardLimiting(o.params, pp) }
  fail(at(path, 'effect'), `is “${String(effect)}”, which isn’t a known effect (${EFFECT_IDS.join(', ')})`)
}

function readPreset(v: unknown, path: string): Preset {
  const o = readRecord(v, path)
  const name = readName(o, path)
  const step = readStep(o, path)
  return { effect: step.effect, name, params: step.params } as Preset
}

function readFavorite(v: unknown, path: string): Favorite {
  const o = readRecord(v, path)
  const name = readName(o, path)
  const sp = at(path, 'steps')
  const range = `must have 1 to ${MAX_STEPS} effects`
  const steps = readList(o.steps, sp, readStep, MAX_STEPS, range)
  if (steps.length < 1) fail(sp, range)
  return { name, steps }
}

/** Checks a preset the same way an imported file is checked. Throws an Error a user can read. */
export function checkPreset(p: unknown): Preset {
  return readPreset(p, 'preset')
}

/** Checks a favorite the same way an imported file is checked. Throws an Error a user can read. */
export function checkFavorite(f: unknown): Favorite {
  return readFavorite(f, 'favorite')
}

/** True when two presets or steps have the same effect and settings. Key order doesn't matter. */
export function sameSettings(a: EffectStep, b: EffectStep): boolean {
  return a.effect === b.effect && canonical(a.params) === canonical(b.params)
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (isRecord(v))
    return `{${Object.keys(v)
      .toSorted()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`
  return JSON.stringify(v)
}
