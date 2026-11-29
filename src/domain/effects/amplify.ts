import type { Channels } from '../audio.ts'

/**
 * Settings of Amplify. Gains are linear factors, so 1 is 100% and 0 dB. DC values are fractions of full scale.
 * Mono files use only the left values.
 */
export interface AmplifySettings {
  /** Constant applies the initial gain throughout and ignores the final gains. Fade moves from initial to final. */
  mode: 'constant' | 'fade'
  initialLeft: number
  initialRight: number
  finalLeft: number
  finalRight: number
  /** Left and right are edited together in the dialog. It has no effect on the audio. */
  lock: boolean
  /** Linear adds a fixed step per sample. Logarithmic multiplies by a fixed ratio, so the dB change per sample is constant. */
  fadeKind: 'linear' | 'logarithmic'
  /** DC Bias Adjust: removes the measured DC, then adds `dcLeft` and `dcRight`. */
  dcAdjust: boolean
  /** Differential shifts the signal by the entered amount. Absolute blocks DC with a high-pass filter first. */
  dcMode: 'differential' | 'absolute'
  dcLeft: number
  dcRight: number
}

/** Cool Edit's defaults: 100% with no fade, locked, linear fades, DC Bias Adjust off, Absolute. */
export const amplifyDefaults: AmplifySettings = {
  mode: 'constant',
  initialLeft: 1,
  initialRight: 1,
  finalLeft: 1,
  finalRight: 1,
  lock: true,
  fadeKind: 'linear',
  dcAdjust: false,
  dcMode: 'absolute',
  dcLeft: 0,
  dcRight: 0,
}

/** Cool Edit's dB to gain. Its constant is a hair under ln(10) / 20, so +6.0206 dB gives 1.99999726. */
export const amplifyDbToGain = (db: number) => Math.exp(db * 0.11512902546497024)

/** Gain to dB, with the floor of -240 dB Cool Edit shows for 0%. */
export const amplifyGainToDb = (gain: number) => 20 * Math.log10(Math.max(gain, GAIN_FLOOR))

// Logarithmic fades raise any endpoint below this to it, so a fade to 0% ends near -240 dB.
const GAIN_FLOOR = 1e-12
// The DC blocker is a one-pole high-pass: pole radius POLE, input gain HALF_SUM = (1 + POLE) / 2.
const POLE = 0.99989739504964
const HALF_SUM = (1 + POLE) / 2
// The filter starts from the state left by running over the first block this many times, up to this many samples.
const BLOCK_SAMPLES = 65536
const WARM_START_BLOCKS = 64
const WARM_START_MAX = 98304
const MEAN_STEP = 1e4

// Rounds half away from zero.
const roundAway = (v: number) => (v < 0 ? -Math.round(-v) : Math.round(v))

interface Fade {
  start: number
  /** Added (linear) or multiplied (logarithmic) per sample. */
  step: number
}

function fadeOf(initial: number, final: number, samples: number, s: AmplifySettings): Fade {
  if (s.mode === 'constant') return { start: initial, step: s.fadeKind === 'linear' ? 0 : 1 }
  if (s.fadeKind === 'linear') return { start: initial, step: (final - initial) / samples }
  const from = Math.max(initial, GAIN_FLOOR)
  const to = Math.max(final, GAIN_FLOOR)
  return { start: from, step: Math.pow(2, Math.log2(to / from) / samples) }
}

/** The mean of the channel, rounded to 1e-4 of full scale and negated: the offset that cancels it. */
function measuredOffset(x: Float32Array): number {
  let sum = 0
  for (let i = 0; i < x.length; i++) sum += x[i]
  return -roundAway((sum / x.length) * MEAN_STEP) / MEAN_STEP
}

function amplifyChannel(x: Float32Array, fade: Fade, s: AmplifySettings, target: number, log: boolean): void {
  const n = x.length
  let g = fade.start
  const advance = () => {
    g = log ? g * fade.step : g + fade.step
  }
  if (!s.dcAdjust) {
    for (let i = 0; i < n; i++) {
      x[i] = x[i] * g
      advance()
    }
    return
  }
  const offset = measuredOffset(x)
  if (s.dcMode === 'differential') {
    for (let i = 0; i < n; i++) {
      x[i] = (x[i] + offset) * g + (target - offset)
      advance()
    }
    return
  }
  // The filter state is warmed up on the first block at the initial gain, so the output doesn't start with a transient.
  let state = 0
  const block = Math.min(n, BLOCK_SAMPLES)
  const warm = Math.min(block * WARM_START_BLOCKS, WARM_START_MAX)
  for (let i = 0; i < warm; i++) state = (x[i % block] + offset) * g + POLE * state
  for (let i = 0; i < n; i++) {
    const next = (x[i] + offset) * g + POLE * state
    x[i] = HALF_SUM * (next - state) + target
    state = next
    advance()
  }
}

/**
 * Amplifies the channels in place, as Cool Edit Pro 2.1 does (one or two channels).
 * The gain of sample k is `initial + k * (final - initial) / N` for a linear fade and `initial * ratio^k` for a
 * logarithmic one, with ratio = (final / initial)^(1 / N). The last sample never reaches the final gain.
 * The gain is a double, and each product is rounded once to a 32-bit float.
 */
export function amplifyChannels(data: Channels, params: AmplifySettings): Channels {
  const s = { ...amplifyDefaults, ...params }
  if (data.length === 0 || data[0].length === 0) return data
  const n = data[0].length
  const log = s.fadeKind === 'logarithmic'
  const pairs: [number, number, number][] = [
    [s.initialLeft, s.finalLeft, s.dcLeft],
    [s.initialRight, s.finalRight, s.dcRight],
  ]
  data.forEach((x, c) => {
    const [initial, final, target] = pairs[Math.min(c, 1)]
    amplifyChannel(x, fadeOf(initial, final, n, s), s, target, log)
  })
  return data
}

// ---------- Preset strings ----------

// Calculate Now treats a silent selection as having this peak.
const SILENT_PEAK = 0.1

/** A left and a right value. Mono files give the same value on both sides. */
export interface AmplifyPair {
  left: number
  right: number
}

function peakOf(x: Float32Array | undefined): number {
  let peak = 0
  if (x) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]))
  return peak
}

const nonSilent = (peak: number) => (peak === 0 ? SILENT_PEAK : peak)

/**
 * Calculate Now: the gains that bring each channel's peak to `target` (a linear level, 1 for 100%). Locked, both
 * use the louder channel's peak. A silent channel counts as a peak of 0.1.
 */
export function amplifyPeakGains(data: Channels, target: number, lock: boolean): AmplifyPair {
  const left = peakOf(data[0])
  const right = data.length > 1 ? peakOf(data[1]) : left
  if (lock) {
    const gain = target / nonSilent(Math.max(left, right))
    return { left: gain, right: gain }
  }
  return { left: target / nonSilent(left), right: target / nonSilent(right) }
}

const offsetOf = (x: Float32Array | undefined) => (x && x.length > 0 ? measuredOffset(x) : 0)
const roundDc = (v: number) => roundAway(v * MEAN_STEP) / MEAN_STEP

/**
 * Find Zero Now: the DC values (fractions of full scale, to 0.01%) that cancel each channel's mean in Differential
 * mode. When stereo means differ, unlocked scales each by its initial gain, and locked uses their average for both.
 */
export function amplifyZeroDc(data: Channels, initialLeft: number, initialRight: number, lock: boolean): AmplifyPair {
  const left = offsetOf(data[0])
  const right = data.length > 1 ? offsetOf(data[1]) : left
  if (left === right) return { left, right }
  if (lock) {
    const mean = roundDc((left + right) * 0.5)
    return { left: mean, right: mean }
  }
  return { left: roundDc(left * initialLeft), right: roundDc(right * initialRight) }
}

/**
 * Cool Edit's factory Amplify presets: name, version, the initial and final gains of left and right in percent,
 * then DC Bias Adjust on, the DC offset in percent, and logarithmic fades. "none" stands for 0.
 */
export const AMPLIFY_FACTORY_PRESETS: readonly string[] = [
  'Fade In,3,0,0,100,100,0,none,0',
  'Fade Out,3,100,100,0,0,0,none,0',
  'Pan L->R,2,100,0,0,100,0,none,0',
  'Pan R->L,2,0,100,100,0,0,none,0',
  'Center Wave,3,100,100,100,100,1,0,0',
  '3dB Cut,3,70.79,70.79,70.79,70.79,0,none,0',
  '3dB Boost,3,141.254,141.254,141.254,141.254,0,0,0',
  '6dB Boost,3,199.526,199.526,199.526,199.526,1,0,0',
  '6dB Cut,3,50.1188,50.1188,50.1188,50.1188,1,0,0',
  'Pan Hard Right,2,0,100,0,100,0,0,0',
  'Pan Hard Left,2,100,0,100,0,0,0,0',
  'Fade In Right,2,100,0,100,100,0,0,0',
  'Fade In Left,2,0,100,100,100,0,0,0',
  '10dB Boost,3,316.227,316.227,316.227,316.227,1,0,0',
  '10dB Cut,3,31.6228,31.6593,31.6228,31.6593,1,0,0',
  'Pan Right 3dB,3,70.7946,100,70.7946,100,0,0,0',
  'Pan Left 3dB,3,100,70.7946,100,70.7946,0,0,0',
]

const PRESET_TOKENS = 9

function presetNumber(token: string, what: string): number {
  const text = token.trim()
  if (text === 'none') return 0
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Amplify preset: ${what} must be a number.`)
  return v
}

/**
 * Reads a Cool Edit Amplify preset string: the name, a version, the four gains in percent, then DC Bias Adjust on,
 * the DC offset in percent, and logarithmic fades. It's a Fade preset when a gain differs from its final value, and
 * Lock is on when left and right match. The DC mode isn't stored, so it's Absolute.
 */
export function parseAmplifyPreset(text: string): { name: string; params: AmplifySettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== PRESET_TOKENS) throw new Error('Bad Amplify preset: not a Cool Edit preset string.')
  const version = presetNumber(tokens[1], 'the version')
  if (!Number.isInteger(version)) throw new Error('Bad Amplify preset: the version must be a whole number.')
  const [initialLeft, initialRight, finalLeft, finalRight] = [
    'initial left',
    'initial right',
    'final left',
    'final right',
  ].map((what, i) => presetNumber(tokens[2 + i], what) * 0.01)
  const dcAdjust = presetNumber(tokens[6], 'DC Bias Adjust') !== 0
  const dc = presetNumber(tokens[7], 'the DC offset') * 0.01
  const logarithmic = presetNumber(tokens[8], 'logarithmic fades') !== 0
  return {
    name,
    params: {
      mode: initialLeft !== finalLeft || initialRight !== finalRight ? 'fade' : 'constant',
      initialLeft,
      initialRight,
      finalLeft,
      finalRight,
      lock: initialLeft === initialRight && finalLeft === finalRight,
      fadeKind: logarithmic ? 'logarithmic' : 'linear',
      dcAdjust,
      dcMode: 'absolute',
      dcLeft: dc,
      dcRight: dc,
    },
  }
}
