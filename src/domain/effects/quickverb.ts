import type { Channels } from '../audio.ts'

/** QuickVerb settings, in the units of Cool Edit's dialog. */
export interface QuickverbSettings {
  /** High-pass cutoff on the reverb's feedback, 20..20000 Hz. */
  lowCutHz: number
  /** Low-pass cutoff on the reverb's input, 20..20000 Hz. */
  highCutHz: number
  /** 1..100. Sets the delay line lengths and the pre-delay. */
  roomSize: number
  /** 20..6000 ms. */
  decayMs: number
  /** 0 (Echoey) .. 100 (Smooth). */
  diffusionPercent: number
  dryPercent: number
  wetPercent: number
}

/** Cool Edit's defaults, the same as its Smooth Plate preset. */
export const quickverbDefaults: QuickverbSettings = {
  lowCutHz: 500,
  highCutHz: 6000,
  roomSize: 48,
  decayMs: 2800,
  diffusionPercent: 100,
  dryPercent: 80,
  wetPercent: 25,
}

/** The low-pass on the feedback is always at this frequency. */
const FEEDBACK_LOWPASS_HZ = 5000
const MAX_CUTOFF = 0.49

/** Second-order Butterworth section, direct form I, rounding its output to float32 at each step. */
interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
  x1: number
  x2: number
  y1: number
  y2: number
}

/** Bilinear transform of a Butterworth prototype, with the cutoff pre-warped through tan. */
function biquad(cutoffHz: number, sampleRate: number, highPass: boolean): Biquad {
  const fc = Math.min(cutoffHz / sampleRate, MAX_CUTOFF)
  const t = Math.tan(fc * Math.PI)
  const tt = t * t
  const proto = [1, -2 * Math.cos((3 * Math.PI) / 4), 1]
  const num = highPass ? [0, 0, 1] : [1, 0, 0]
  const den = highPass ? [proto[2], proto[1], proto[0]] : proto
  const n = [num[0], num[1] / t, num[2] / tt]
  const d = [den[0], den[1] / t, den[2] / tt]
  // Rows are (1 - z^-1)^r (1 + z^-1)^(2 - r).
  const m = [
    [1, 2, 1],
    [1, 0, -1],
    [1, -2, 1],
  ]
  const b = [0, 0, 0]
  const a = [0, 0, 0]
  for (let k = 0; k < 3; k++) {
    for (let j = 0; j < 3; j++) {
      b[k] = n[j] * m[j][k] + b[k]
      a[k] = d[j] * m[j][k] + a[k]
    }
  }
  return {
    b0: b[0] / a[0],
    b1: b[1] / a[0],
    b2: b[2] / a[0],
    a1: a[1] / a[0],
    a2: a[2] / a[0],
    x1: 0,
    x2: 0,
    y1: 0,
    y2: 0,
  }
}

function runBiquad(f: Biquad, x: number): number {
  let y = Math.fround(x * Math.fround(f.b0))
  y = Math.fround(f.b1 * f.x1 + y - f.a1 * f.y1)
  y = Math.fround(f.b2 * f.x2 + y - f.a2 * f.y2)
  f.x2 = f.x1
  f.x1 = x
  f.y2 = f.y1
  f.y1 = y
  return y
}

/** A delay line that returns the value written `length` samples ago. */
class Line {
  private readonly buf: Float64Array
  private i = 0
  constructor(length: number) {
    this.buf = new Float64Array(length)
  }
  /** Writes `v` and returns the oldest value. */
  swap(v: number): number {
    const old = this.buf[this.i]
    this.buf[this.i] = v
    this.i = (this.i + 1) % this.buf.length
    return old
  }
}

/** Delay line lengths as fractions of a second, scaled by the room factor A (first group) or B (second). */
const A_LINES = [0.008, 0.003, 0.012, 0.007, 0.004, 0.017, 0.025, 0.062]
const B_LINES = [0.031, 0.003, 0.12, 0.076, 0.03]
const PRE_DELAY_S = 0.034

const roomScaleA = (roomSize: number) => (roomSize + 40) * 0.0125

/** The reverb of one channel. The right channel's room is a little different, which widens the image. */
class Reverb {
  private readonly pre: Line
  private readonly lines: Line[]
  private readonly g: number
  private readonly blend: number
  private readonly dry: number
  private readonly wet: number
  private readonly input: Biquad
  private readonly fbHigh: Biquad
  private readonly fbLow: Biquad
  private readonly z = new Float64Array(11)
  private fb = 0

  constructor(p: QuickverbSettings, sampleRate: number, right: boolean, latency: number) {
    let a = roomScaleA(p.roomSize)
    let b = (p.roomSize + 100) * 0.005
    if (right) {
      a *= 0.98743
      b = Math.min(b * 1.011374, 1)
    }
    const decay = p.decayMs / (a * 87)
    this.g = Math.min(10 ** (-3 / decay), 0.8)
    this.blend = p.diffusionPercent * 0.01 + 0.5
    this.dry = p.dryPercent * 0.01
    this.wet = p.wetPercent * 0.01
    const len = (scale: number, s: number) => Math.trunc(sampleRate * scale * s + 0.5)
    this.pre = new Line(latency)
    this.lines = [...A_LINES.map((s) => new Line(len(a, s))), ...B_LINES.map((s) => new Line(len(b, s)))]
    this.input = biquad(p.highCutHz, sampleRate, false)
    this.fbHigh = biquad(p.lowCutHz, sampleRate, true)
    this.fbLow = biquad(FEEDBACK_LOWPASS_HZ, sampleRate, false)
  }

  /** One sample in, one out. The dry part is `latency` samples late. */
  step(x: number): number {
    const { g, z, lines: L } = this
    const old = this.pre.swap(x)
    const w = runBiquad(this.input, Math.fround(this.wet * x))
    const f = runBiquad(this.fbLow, runBiquad(this.fbHigh, Math.fround(this.fb)))
    // Six allpasses in series: the first four at 0.3, the last two at 0.5.
    let u = f * g * 0.375 + w
    let diffuse = 0
    for (let k = 0; k < 6; k++) {
      const c = k < 4 ? 0.3 : 0.5
      const v = z[k] - g * u * c
      z[k] = L[k].swap(g * v * c + u)
      u = v
      if (k === 4) diffuse = v
    }
    const a = z[7] - g * z[6] * 0.25
    const c = a - u * g * 0.5
    z[6] = L[6].swap(g * c * 0.5 + u)
    z[7] = L[7].swap(g * a * 0.25 + z[6])
    const tapA = L[8].swap(c)
    const tapB = L[9].swap(tapA)
    const e = z[9] - g * z[8] * 0.25
    const h = z[10] - e * g * 0.25
    const fb = h - g * tapB * 0.5
    z[8] = L[10].swap(g * fb * 0.5 + tapB)
    z[9] = L[11].swap(g * e * 0.25 + z[8])
    z[10] = L[12].swap(g * h * 0.25 + e)
    this.fb = fb
    return Math.fround((fb + tapA) * 0.8 * (2 - this.blend) + this.blend * diffuse * 1.2 + old * this.dry)
  }
}

const BLOCK_FRAMES = 4096

/**
 * Runs Cool Edit's QuickVerb on each channel, in place, and returns `data`. The output is shifted back by the left
 * channel's pre-delay plus one sample, so the dry signal stays in time, and the reverb's tail is cut at the end.
 *
 * To flush that delay, Cool Edit feeds `latency` frames after the selection from its block buffer, but zeroes only
 * `latency` floats of it. In stereo the rest of those frames still hold the last outputs it wrote there, interleaved,
 * and they go into the reverb as input. This code does the same, so its output matches.
 */
export function applyQuickverb(data: Channels, p: QuickverbSettings, sampleRate: number): Channels {
  const frames = data[0]?.length ?? 0
  if (frames === 0) return data
  const latency = Math.trunc(sampleRate * roomScaleA(p.roomSize) * PRE_DELAY_S + 0.5) + 1
  const n = data.length
  const reverbs = data.map((_, c) => new Reverb(p, sampleRate, c === 1, latency))
  const block = new Float32Array(Math.max(BLOCK_FRAMES, latency) * n)
  const shift = Math.min(frames, latency)
  for (let i = 0; i < frames; i++) {
    const at = (i % BLOCK_FRAMES) * n
    for (let c = 0; c < n; c++) {
      const y = reverbs[c].step(data[c][i])
      block[at + c] = y
      if (i >= shift) data[c][i - shift] = y
    }
  }
  block.fill(0, 0, latency)
  for (let j = 0; j < shift; j++) {
    for (let c = 0; c < n; c++) data[c][frames - shift + j] = reverbs[c].step(block[j * n + c])
  }
  return data
}

/**
 * Cool Edit's factory QuickVerb presets: name, a version, then Low Cutoff, High Cutoff, Room Size, Decay, Diffusion,
 * dry and wet.
 */
export const QUICKVERB_FACTORY_PRESETS: readonly string[] = [
  'Vocal Chamber,3,200,6300,80,3000,85,72,28',
  'Vocal Stage - Warm,3,150,6975,100,1534,100,90,30',
  'Drum Echo-Plate,3,400,10100,40,1042,70,80,40',
  'Smooth Plate,3,500,6000,48,2800,100,80,25',
  'Outdoor Venue,3,250,7300,1,2000,30,86,14',
  'Live Reflection Chamber,3,250,3940,19,2518,86,78,24',
  'Classical Cathedral,3,200,4000,74,3650,95,70,50',
  'Pre-Delay Rock Room,3,1000,6800,35,2064,100,90,10',
  'Ethereal,3,140,5250,90,5000,88,80,35',
]

/** Reads a Cool Edit QuickVerb preset string. */
export function parseQuickverbPreset(text: string): { name: string; params: QuickverbSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 9) throw new Error('Bad QuickVerb preset: not a Cool Edit preset string.')
  const v = tokens.slice(2).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad QuickVerb preset: every field must be a number.')
    return x
  })
  return {
    name,
    params: {
      lowCutHz: v[0],
      highCutHz: v[1],
      roomSize: v[2],
      decayMs: v[3],
      diffusionPercent: v[4],
      dryPercent: v[5],
      wetPercent: v[6],
    },
  }
}
