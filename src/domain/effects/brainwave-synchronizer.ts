import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** A point on the frequency graph: x is time across the selection (0 to 1000), y is 0 (Low) to 100 (High). */
export interface BrainwaveSynchronizerPoint {
  x: number
  y: number
}

/**
 * Settings of Brainwave Synchronizer: a delay between the ears that swings on a sine wave. The graph blends the Low
 * settings (y = 0) into the High ones (y = 100) over the selection.
 */
export interface BrainwaveSynchronizerSettings {
  /** Sorted by x, from x = 0 to x = 1000. */
  points: BrainwaveSynchronizerPoint[]
  spline: boolean
  /** Smooth Waves: delays the other channel too, by half the swing. */
  smoothWaves: boolean
  highFrequencyHz: number
  /** The swing's size, 0 to 100. One unit is 10 µs of delay. */
  highIntensity: number
  /** The swing's center, -100 (Left) to 100 (Right). */
  highCentering: number
  lowFrequencyHz: number
  lowIntensity: number
  lowCentering: number
}

export const BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX = 1000
export const BRAINWAVE_SYNCHRONIZER_GRAPH_Y_MAX = 100

/** The dialog's slider limits. */
export const BRAINWAVE_SYNCHRONIZER_LIMITS = {
  frequencyHz: { min: 0.01, max: 30 },
  intensity: { min: 0, max: 100 },
  centering: { min: -100, max: 100 },
} as const

/** Cool Edit's factory defaults: 7 Hz, intensity 50, centered, Smooth Waves on, and the graph flat at 50. */
export const brainwaveSynchronizerDefaults: BrainwaveSynchronizerSettings = {
  points: [
    { x: 0, y: 50 },
    { x: BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX, y: 50 },
  ],
  spline: false,
  smoothWaves: true,
  highFrequencyHz: 7,
  highIntensity: 50,
  highCentering: 0,
  lowFrequencyHz: 7,
  lowIntensity: 50,
  lowCentering: 0,
}

const clamp = (v: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, v))

/** Holds each setting to the dialog's slider limits, and the graph's points to its axes. */
export function clampBrainwaveSynchronizer(p: BrainwaveSynchronizerSettings): BrainwaveSynchronizerSettings {
  const L = BRAINWAVE_SYNCHRONIZER_LIMITS
  return {
    points: p.points.map((pt) => ({
      x: clamp(pt.x, { min: 0, max: BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX }),
      y: clamp(pt.y, { min: 0, max: BRAINWAVE_SYNCHRONIZER_GRAPH_Y_MAX }),
    })),
    spline: p.spline,
    smoothWaves: p.smoothWaves,
    highFrequencyHz: clamp(p.highFrequencyHz, L.frequencyHz),
    highIntensity: clamp(p.highIntensity, L.intensity),
    highCentering: clamp(p.highCentering, L.centering),
    lowFrequencyHz: clamp(p.lowFrequencyHz, L.frequencyHz),
    lowIntensity: clamp(p.lowIntensity, L.intensity),
    lowCentering: clamp(p.lowCentering, L.centering),
  }
}

// ---------- Interpolation ----------

const PHASES = 300
const TAPS = 30
const HALF = 14

// A windowed-sinc table: for each of 300 phases, 30 taps centred 14 frames after the first.
const TABLE = (() => {
  const t = new Float32Array(PHASES * TAPS)
  for (let k = 0; k < PHASES; k++) {
    for (let j = 0; j < TAPS; j++) {
      const u = j - k / PHASES
      const a = ((u - HALF) / HALF) * (TAPS - 1) * 1.5707963267948966
      const sinc = a === 0 ? 1 : Math.sin(a) / a
      const w = 0.5001 - Math.cos(((2 * HALF - u) / HALF) * Math.PI) * 0.4999
      t[k * TAPS + j] = w * sinc
    }
  }
  return t
})()

/** The sample `t` (0..1, a float) of a frame after frame `at` of `buf`, blending the two nearest of the 300 phases. */
function interpolate(t: number, buf: Float32Array, at: number): number {
  const q = t * PHASES
  let k = Math.trunc(q)
  const frac = q - k
  if (k >= PHASES) {
    k -= PHASES
    at += 1
  }
  const k2 = (k + 1) % PHASES
  const curBase = at - HALF
  const nextBase = at - HALF + (k2 === 0 ? 1 : 0)
  let cur = 0
  let next = 0
  for (let j = 0; j < TAPS; j++) {
    cur += buf[curBase + j] * TABLE[k * TAPS + j]
    next += buf[nextBase + j] * TABLE[k2 * TAPS + j]
  }
  return (1 - frac) * cur + frac * next
}

// ---------- The effect ----------

// Cool Edit reads 16 frames before the selection and keeps 1500 frames of read-ahead. The graph's fraction divides by
// the frame count plus that read-ahead, so it never reaches the graph's right end.
const LAG = 16
const LOOKAHEAD = 1500
const GRAPH_SPAN = BRAINWAVE_SYNCHRONIZER_GRAPH_X_MAX - 1
const TWO_PI = 6.283185307
const UNIT_SECONDS = 1e-5

/** The sine's step per frame for the Low and High settings, and the weight of High at each frame of the selection. */
function sweep(p: BrainwaveSynchronizerSettings, sampleRate: number, frames: number) {
  const curve = { points: p.points, spline: p.spline }
  const denominator = frames + LOOKAHEAD
  return {
    highStep: (p.highFrequencyHz * TWO_PI) / sampleRate,
    lowStep: (p.lowFrequencyHz * TWO_PI) / sampleRate,
    highAt: (i: number) => valueAtX(curve, GRAPH_SPAN * (i / denominator)) * 0.01,
  }
}

/**
 * The phase a run of `frames` frames on `channels` channels ends on, from `startPhase`. It's the phase Cool Edit
 * keeps for the next run. Mono audio and audio of 0 or 1 frames is left alone, so the phase stays.
 */
export function brainwaveSynchronizerEndPhase(
  p: BrainwaveSynchronizerSettings,
  sampleRate: number,
  channels: number,
  frames: number,
  startPhase: number,
): number {
  p = clampBrainwaveSynchronizer(p)
  if (channels !== 2 || frames < 2) return startPhase
  const { highStep, lowStep, highAt } = sweep(p, sampleRate, frames)
  let phase = startPhase
  for (let i = 0; i < frames; i++) {
    const high = highAt(i)
    phase = (1 - high) * lowStep + high * highStep + phase
  }
  return phase
}

/** Reads frame `at` of a delayed copy. Positions are whole numbers plus a float32 fraction. */
function readAt(buf: Float32Array, pos: number, i: number): number {
  const n = Math.trunc(pos)
  return interpolate(Math.fround(pos - n), buf, LAG + i + n)
}

/**
 * Brainwave Synchronizer on a stereo selection, in place. One channel is read ahead of the other by a delay that
 * swings on a sine wave; with Smooth Waves on, the other channel swings by half as much the opposite way. The frames
 * around the selection count as silence. Mono audio, and audio of 0 or 1 frames, is left alone.
 *
 * `startPhase` is the sine's phase in radians at the first frame. Cool Edit keeps the phase a run ends on and starts
 * the next run there; `brainwaveSynchronizerEndPhase` gives that phase. The settings are clamped to the dialog's limits
 * first, so every read stays in the padding.
 */
export function applyBrainwaveSynchronizer(
  data: Channels,
  p: BrainwaveSynchronizerSettings,
  sampleRate: number,
  startPhase = 0,
): Channels {
  p = clampBrainwaveSynchronizer(p)
  if (data.length !== 2) return data
  const frames = data[0].length
  if (frames < 2) return data

  const toFrames = (units: number) => sampleRate * units * UNIT_SECONDS
  const highLeft = toFrames(p.highCentering - p.highIntensity)
  const highRight = toFrames(p.highCentering + p.highIntensity)
  const lowLeft = toFrames(p.lowCentering - p.lowIntensity)
  const lowRight = toFrames(p.lowCentering + p.lowIntensity)
  const highSwing = (highRight - highLeft) * 0.5
  const highCenter = (highRight + highLeft) * 0.5
  const lowSwing = (lowRight - lowLeft) * 0.5
  const lowCenter = (lowRight + lowLeft) * 0.5
  const { highStep, lowStep, highAt } = sweep(p, sampleRate, frames)
  const smooth = p.smoothWaves ? 0.5 : 0

  // Each channel with LAG frames of silence before it and the read-ahead after it.
  const pad = (ch: Float32Array) => {
    const b = new Float32Array(LAG + frames + LOOKAHEAD)
    b.set(ch, LAG)
    return b
  }
  const inL = pad(data[0])
  const inR = pad(data[1])
  const [outL, outR] = data
  let phase = startPhase

  for (let i = 0; i < frames; i++) {
    const s = Math.sin(phase)
    const high = highAt(i)
    const low = 1 - high
    const swing = low * lowSwing + high * highSwing
    phase = low * lowStep + high * highStep + phase
    const other = swing * smooth
    const offset = low * lowCenter + high * highCenter + s * swing
    const q = s * other
    if (offset < 0) {
      const r = other + other - -2 * q
      outL[i] = readAt(inL, r - (offset + offset), i)
      outR[i] = other !== 0 ? readAt(inR, r, i) : inR[i]
    } else {
      const l = other + other - (q + q)
      outR[i] = readAt(inR, offset + offset + l, i)
      outL[i] = other !== 0 ? readAt(inL, l, i) : inL[i]
    }
  }
  return data
}
