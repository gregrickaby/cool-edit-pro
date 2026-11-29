import type { Channels } from '../audio.ts'
import { hostFft } from '../fft.ts'
import { splineAt, splineSegments } from '../bspline.ts'

// Convolves with a FIR and drops `latency` samples so the output lines up with the input.
export type Convolver = (samples: Float32Array, coeffs: Float32Array, latency: number) => Promise<Float32Array>

/** What the graph's vertical axis stands for: a percent of full gain, or a gain in dB. */
export type FilterMode = 'passive' | 'logarithmic'

/** Window names, in Cool Edit's list order. */
export const FILTER_WINDOWS = ['triangular', 'hanning', 'hamming', 'blackman', 'gaussian', 'blackman-harris'] as const
export type FilterWindow = (typeof FILTER_WINDOWS)[number]

/** The FFT sizes the dialog offers. Each is the kernel's length minus one, in samples. */
export const FFT_SIZES = [
  128, 200, 256, 400, 512, 800, 1024, 1280, 1600, 2048, 2560, 3200, 3840, 4096, 5120, 6400, 7680, 8192, 8960, 10240,
  12800, 14336, 16384, 20480, 24000,
] as const

/** Graph units: x runs 0 to `GRAPH_X_MAX` across the file's frequency range, y 0 to `GRAPH_Y_MAX`. */
export const GRAPH_X_MAX = 4096
export const GRAPH_Y_MAX = 100

/** One control point in graph units. Both are whole numbers: x 0..4096 and y 0..100. */
export interface FilterPoint {
  x: number
  y: number
}

/**
 * Settings of the FFT Filter, in Cool Edit's units. Without `variable`, Lock to Constant Filter is on.
 * A point's x is a fraction of the open file's Nyquist frequency, 4096 being Nyquist itself, so one preset suits any sample rate.
 */
export interface FftFilterSettings {
  mode: FilterMode
  /** The value of y = 0, in % (Passive) or dB (Logarithmic). */
  min: number
  /** The value of y = 100, in % (Passive) or dB (Logarithmic). */
  max: number
  /** The kernel has `fftSize + 1` taps. One of `FFT_SIZES`. */
  fftSize: number
  window: FilterWindow
  /** The graph's x axis is log-spaced: 10 octaves from x = 4 to 4096. */
  logScale: boolean
  /** Spline Curves: a smooth curve that doesn't pass through the control points, instead of straight lines. */
  spline: boolean
  /** Sorted by x, at least two. With `variable`, this is the initial curve. */
  points: FilterPoint[]
  /** Lock to Constant Filter off. Absent means locked: one constant filter. */
  variable?: FftFilterVariable
}

/** The time-variable filter: the curve moves from `points` to `finalPoints` as the transition curve says. */
export interface FftFilterVariable {
  /** The final curve, in the same units as `points`. Sorted by x, at least two. */
  finalPoints: FilterPoint[]
  /** How far along the move is (y 0..100) over the selection (x 0..1000). Always straight lines. */
  transitionPoints: FilterPoint[]
  /** Morph: each curve is cut into 21 parts of equal deviation, and the parts slide across frequency. */
  morph: boolean
  /** Samples between blocks, 1 to fftSize / 2. The dialog sets it to trunc(fftSize / factor), factor 2 to 128. */
  precision: number
}

/** Cool Edit's defaults: Passive 0 to 100 %, 2048, Blackman, Log Scale on, two points at y = 50. */
export const fftFilterDefaults: FftFilterSettings = {
  mode: 'passive',
  min: 0,
  max: 100,
  fftSize: 2048,
  window: 'blackman',
  logScale: true,
  spline: false,
  points: [
    { x: 0, y: 50 },
    { x: GRAPH_X_MAX, y: 50 },
  ],
}

/** The Min and Max a mode starts with in Cool Edit. */
export const modeRange = (mode: FilterMode): { min: number; max: number } =>
  mode === 'passive' ? { min: 0, max: 100 } : { min: -15, max: 15 }

/** The smallest entry of `FFT_SIZES` that is at least `n`. Anything above the list is its last entry. */
export const roundUpFftSize = (n: number): number =>
  FFT_SIZES.find((size) => size >= n) ?? FFT_SIZES[FFT_SIZES.length - 1]

// The evaluator reads a log axis between x = 4 and x = 4096.
const LOG_X_START = 4
const LOG_X_OCTAVES = 10
const LOG_X_FLOOR = 1e-8

// Query x on the graph: the top of the range is 4095 for a fraction of 1.
export const QUERY_SPAN = GRAPH_X_MAX - 1

// Maps a graph x (linear) to the log-spaced axis the stored points live on.
export const warpX = (x: number): number =>
  LOG_X_START + ((GRAPH_X_MAX - LOG_X_START) * Math.log2(Math.max(x / LOG_X_START, LOG_X_FLOOR))) / LOG_X_OCTAVES

/** The reverse of `warpX`: the linear graph x that lands on a stored log-axis x. */
export const unwarpX = (x: number): number =>
  LOG_X_START * 2 ** (((x - LOG_X_START) * LOG_X_OCTAVES) / (GRAPH_X_MAX - LOG_X_START))

// Straight lines between the points. Left of the first point the value is its y. Past the last point it is 0.
function lineValue(points: readonly FilterPoint[], x: number): number {
  const k = points.findIndex((p) => p.x >= x)
  if (k < 0) return 0
  if (k === 0) return points[0].y
  const a = points[k - 1]
  const b = points[k]
  if (b.x === a.x) return (a.y + b.y) / 2
  return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)
}

// The spline's y where its x equals `x`.
const splineValue = (points: readonly FilterPoint[], x: number): number => splineAt(points, splineSegments(points), x)

/** The graph's y (0 to 100) at graph x (0 to 4096), on the axis the points are stored in (log-spaced when `logScale` is on). */
export function valueAtX(p: Pick<FftFilterSettings, 'points' | 'spline'>, x: number): number {
  return p.spline ? splineValue(p.points, x) : lineValue(p.points, x)
}

/**
 * The graph's y (0 to 100) at a frequency given as a fraction of Nyquist (0 to 1).
 * The query lands on graph x = 4095 times the fraction, warped to the log axis when `logScale` is on.
 */
export function curveValue(p: Pick<FftFilterSettings, 'points' | 'spline' | 'logScale'>, fraction: number): number {
  const linearX = QUERY_SPAN * fraction
  return valueAtX(p, p.logScale ? warpX(linearX) : linearX)
}

/** The gain (a factor of 1 for no change) at a graph y (0 to 100): linear between Min and Max, in % or in dB. */
export function gainAt(p: Pick<FftFilterSettings, 'mode' | 'min' | 'max'>, y: number): number {
  const v = p.min + ((p.max - p.min) * y) / GRAPH_Y_MAX
  return p.mode === 'passive' ? v / 100 : Math.pow(10, v / 20)
}

// The window at tap distance k from the centre, for a kernel of `size + 1` taps. The divisor is size - 2.
function windowAt(window: FilterWindow, k: number, size: number): number {
  const x = (2 * Math.PI * k) / (size - 2)
  switch (window) {
    case 'triangular':
      return 1 - k / (size / 2)
    case 'hanning':
      return 0.5 + 0.5 * Math.cos(x)
    case 'hamming':
      return 0.54 + 0.46 * Math.cos(x)
    case 'blackman':
      return 0.42 + 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x)
    case 'gaussian':
      return 1 - ((2 * k + 1) / (size - 1)) ** 2
    case 'blackman-harris':
      return 0.35875 + 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) + 0.01168 * Math.cos(3 * x)
  }
}

/**
 * The linear-phase FIR of the filter: `fftSize + 1` taps centred on tap `fftSize / 2`, the outer two taps 0.
 * Samples the gain at `fftSize / 2` frequencies from 0 up to (not including) Nyquist, halves the DC gain,
 * takes the cosine sum, and multiplies by the window.
 */
export function designKernel(p: FftFilterSettings): Float32Array {
  const size = p.fftSize
  const half = size / 2
  const gains = new Float64Array(half)
  for (let i = 0; i < half; i++) gains[i] = gainAt(p, curveValue(p, (2 * i) / size))
  gains[0] *= 0.5
  // cos(pi * i * k / half) repeats every 2 * half steps.
  const cos = new Float64Array(size)
  for (let m = 0; m < size; m++) cos[m] = Math.cos((Math.PI * m) / half)
  const taps = new Float32Array(size + 1)
  for (let k = 0; k < half; k++) {
    let sum = 0
    let m = 0
    for (let i = 0; i < half; i++) {
      sum += gains[i] * cos[m]
      m += k
      if (m >= size) m -= size
    }
    const tap = (sum / half) * windowAt(p.window, k, size)
    taps[half + k] = tap
    taps[half - k] = tap
  }
  taps[0] = 0
  taps[size] = 0
  return taps
}

/**
 * Filters every channel with the same kernel, on a copy. Cool Edit's output sample n is the convolution at n + `fftSize / 2`,
 * so the filter adds no delay. The signal is zero before the first sample and after the last.
 */
export async function filterChannels(
  data: Channels,
  p: FftFilterSettings,
  convolve: Convolver,
  tail?: Channels,
): Promise<Float32Array[]> {
  const kernel = designKernel(p)
  const latency = p.fftSize / 2
  return Promise.all(
    data.map(async (channel, c) => {
      const after = tail?.[c]?.subarray(0, latency)
      if (!after?.length) return convolve(channel, kernel, latency)
      const x = new Float32Array(channel.length + after.length)
      x.set(channel)
      x.set(after, channel.length)
      return (await convolve(x, kernel, latency)).slice(0, channel.length)
    }),
  )
}

// ---------- Lock to Constant Filter off ----------

const f32 = Math.fround
const TWO_PI_32 = f32(2 * Math.PI)
/** The largest block the time-variable filter transforms. Larger FFT sizes pass the rest of each block through. */
const VARIABLE_MAX_BLOCK = 14000
const MORPH_PARTS = 21
const MORPH_SLACK = f32(0.03)
const INT16_LIMIT = 32767
const INT16_SCALE = 32768

/**
 * Cool Edit's analysis window for a block of `size` samples, as `size / 2` float32 values. Entry k weights the samples
 * `size / 2 - 1 - k` and `size / 2 + k`, so it starts at the centre.
 */
export function variableWindowTable(window: FilterWindow, fftSize: number): Float32Array {
  const size = Math.min(fftSize, VARIABLE_MAX_BLOCK)
  const half = size / 2
  const t = new Float32Array(half)
  if (window === 'triangular') {
    for (let k = 0; k < half; k++) t[k] = 1 - k / (half + 1)
    return t
  }
  for (let i = 0; i < half; i++) {
    const x = (i * TWO_PI_32) / size
    let w: number
    switch (window) {
      case 'hanning':
        w = 0.5001 - 0.4999 * Math.cos(x)
        break
      case 'hamming':
        w = 0.54 - 0.46 * Math.cos(x)
        break
      case 'blackman':
        w = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x)
        break
      case 'gaussian':
        w = 1 - ((i - (size - 1) / 2) / ((size + 1) / 2)) ** 2
        break
      default: {
        const y = (i * TWO_PI_32) / (size - 1)
        w = 0.35875 - 0.48829 * Math.cos(y) + 0.14128 * Math.cos(2 * y) - 0.01168 * Math.cos(3 * y)
      }
    }
    t[half - 1 - i] = w
  }
  return t
}

// The gains of a curve at fftSize / 2 frequencies, highest first, as float32.
function variableGains(p: FftFilterSettings, points: FilterPoint[]): Float32Array {
  const n = p.fftSize / 2
  const curve = { points, spline: p.spline, logScale: p.logScale }
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const y = curveValue(curve, (2 * i) / p.fftSize)
    const v = y * 0.01 * (p.max - p.min) + p.min
    out[n - 1 - i] = p.mode === 'passive' ? v * 0.01 : Math.pow(10, v * 0.05)
  }
  return out
}

// 22 indexes that cut the gains into 21 parts of equal deviation from their mean. Unused entries stay 0.
function breakpoints(gains: Float32Array): Int16Array {
  const n = gains.length
  const bp = new Int16Array(MORPH_PARTS + 1)
  let sum = 0
  for (const g of gains) sum += g
  const mean = sum / n
  let total = 0
  for (const g of gains) total = Math.abs(g - mean) + total + MORPH_SLACK
  const step = total / MORPH_PARTS
  let count = 1
  let threshold = step
  let acc = 0
  for (let i = 0; i < n; i++) {
    acc = Math.abs(gains[i] - mean) + acc + MORPH_SLACK
    if (threshold < acc) {
      bp[count++] = i
      threshold += step
      if (count === MORPH_PARTS) break
    }
  }
  bp[count] = n - 1
  return bp
}

/** The Morph breakpoints of the initial and final curves, as Cool Edit computes them. */
export function morphBreakpoints(p: FftFilterSettings): { initial: Int16Array; final: Int16Array } {
  const v = p.variable ?? { finalPoints: p.points }
  return { initial: breakpoints(variableGains(p, p.points)), final: breakpoints(variableGains(p, v.finalPoints)) }
}

interface MixCurves {
  init: Float32Array
  fin: Float32Array
  ib: Int16Array
  fb: Int16Array
}

// Writes the gains at mix m (0 the initial curve, 1 the final one) into `out`. With Morph, each of the 21 parts
// slides from its initial span to its final one, and the bins no part covers keep what `out` held.
function mixGains(c: MixCurves, m: number, morph: boolean, out: Float32Array): void {
  const { init, fin, ib, fb } = c
  if (!morph) {
    const m32 = f32(m)
    for (let i = 0; i < init.length; i++) out[i] = m32 * f32(fin[i] - init[i]) + init[i]
    return
  }
  for (let k = 1; k <= MORPH_PARTS; k++) {
    const a = Math.trunc(ib[k - 1] + (fb[k - 1] - ib[k - 1]) * m)
    const b = Math.trunc(ib[k] + (fb[k] - ib[k]) * m)
    if (b <= a) continue
    const len = b - a
    for (let j = a; j < b; j++) {
      const r = (j - a) / len
      const i0 = Math.trunc(r * (ib[k] - ib[k - 1]) + ib[k - 1])
      const i1 = Math.trunc(r * (fb[k] - fb[k - 1]) + fb[k - 1])
      out[j] = (fin[i1] - init[i0]) * m + init[i0]
    }
  }
}

/**
 * What the Transition Curve dialog's response box plots at mix m, per bin, highest frequency first. Like Cool Edit,
 * it reads both curves through the Passive formula and `passive` range whatever the mode. Without Morph each value
 * is the mixed gain; with Morph it is that gain back on the graph's 0..1 scale, and bins no part covers are NaN.
 */
export function transitionResponse(
  p: FftFilterSettings,
  passive: { min: number; max: number },
  m: number,
): Float64Array {
  const q: FftFilterSettings = { ...p, mode: 'passive', min: passive.min, max: passive.max }
  const init = variableGains(q, q.points)
  const fin = variableGains(q, q.variable?.finalPoints ?? q.points)
  const morph = q.variable?.morph ?? false
  const gains = new Float32Array(init.length).fill(NaN)
  mixGains({ init, fin, ib: breakpoints(init), fb: breakpoints(fin) }, m, morph, gains)
  const span = passive.max - passive.min
  return Float64Array.from(gains, (g) => (morph ? ((g - passive.min * 0.01) * 100) / span : g))
}

const toInt16 = (v: number) => Math.trunc(Math.min(INT16_LIMIT, Math.max(-INT16_LIMIT, v)))

/**
 * The FFT Filter with Lock to Constant Filter off, on a copy. Blocks of fftSize samples, `precision` apart, are
 * windowed, multiplied by a curve between the initial and final ones, and overlapped with a short crossfade.
 * The output is 16-bit, as in Cool Edit.
 */
export function applyFftFilterVariable(data: Channels, p: FftFilterSettings): Float32Array[] {
  const v = p.variable
  if (!v) throw new Error('applyFftFilterVariable needs a time-variable filter.')
  const ch = data.length
  const total = data[0]?.length ?? 0
  const out = data.map(() => new Float32Array(total))
  if (total === 0) return out
  const size = p.fftSize
  const block = Math.min(size, VARIABLE_MAX_BLOCK)
  const half = block / 2
  const hop = v.precision
  const lead = Math.trunc((size - hop) / 2)
  const fade = Math.trunc(hop / 4)
  const table = variableWindowTable(p.window, size)
  const init = variableGains(p, p.points)
  const fin = variableGains(p, v.finalPoints)
  const ib = breakpoints(init)
  const fb = breakpoints(fin)
  const gains = Float32Array.from(init)
  const input = data.map((c) =>
    Int16Array.from(c, (x) => Math.max(-INT16_SCALE, Math.min(INT16_LIMIT, Math.round(x * INT16_SCALE)))),
  )
  const buf = Array.from({ length: ch }, () => new Float64Array(size))
  const prev = Array.from({ length: ch }, () => new Float64Array(fade))
  const re = new Float64Array(block)
  const im = new Float64Array(block)
  let pos = 0
  let first = true
  while (pos < total) {
    const b0 = Math.min(hop, total - pos)
    const t = (pos + b0) / total
    const m = lineValue(v.transitionPoints, 999 * t) * 0.01
    mixGains({ init, fin, ib, fb }, m, v.morph, gains)
    const start = pos - lead
    for (let c = 0; c < ch; c++)
      for (let j = 0; j < size; j++) {
        const f = start + j
        buf[c][j] = f >= 0 && f < total ? input[c][f] : 0
      }
    filterBlock(buf, block, half, table, gains, re, im)
    for (let c = 0; c < ch; c++) {
      const b = buf[c]
      if (!first) {
        let w = 0
        for (let j = 0; j < fade && j < b0; j++) {
          b[lead + j] = Math.trunc((b[lead + j] - prev[c][j]) * w + prev[c][j])
          w += 1 / fade
        }
      }
      for (let j = 0; j < b0; j++) out[c][pos + j] = b[lead + j] / INT16_SCALE
      for (let j = 0; j < fade; j++) prev[c][j] = b[lead + hop + j]
    }
    first = false
    pos += b0
  }
  return out
}

// One block, in place on the 16-bit buffers: window, FFT, gains, inverse FFT, unwindow, back to 16 bits.
function filterBlock(
  buf: Float64Array[],
  block: number,
  half: number,
  table: Float32Array,
  gains: Float32Array,
  re: Float64Array,
  im: Float64Array,
): void {
  const stereo = buf.length > 1
  for (let j = 0; j < block; j++) {
    re[j] = f32(buf[0][j] / INT16_SCALE)
    im[j] = stereo ? f32(buf[1][j] / INT16_SCALE) : 0
  }
  for (let k = 0; k < half; k++) {
    const w = table[k]
    for (const j of [half - 1 - k, half + k]) {
      re[j] = f32(re[j] * w)
      if (stereo) im[j] = f32(im[j] * w)
    }
  }
  hostFft(re, im, -1)
  for (let k = 0; k < half; k++) {
    const g = gains[k]
    for (const j of [half - 1 - k, half + k]) {
      re[j] = f32(re[j] * g)
      im[j] = f32(im[j] * g)
    }
  }
  hostFft(re, im, 1)
  for (let k = 0; k < half; k++) {
    const w = table[k]
    for (const j of [half - 1 - k, half + k]) {
      re[j] = f32(re[j] / w)
      if (stereo) im[j] = f32(im[j] / w)
    }
  }
  if (stereo) {
    const scale = f32(INT16_SCALE / block)
    for (let j = 0; j < block; j++) {
      buf[0][j] = toInt16(scale * re[j])
      buf[1][j] = toInt16(scale * im[j])
    }
  } else for (let j = 0; j < block; j++) buf[0][j] = toInt16((re[j] / block) * INT16_SCALE)
}

// ---------- Cool Edit preset strings ----------

class Reader {
  readonly #tokens: string[]
  #at = 0
  constructor(tokens: string[]) {
    this.#tokens = tokens
  }
  number(what: string): number {
    const token = this.#tokens[this.#at++]
    const v = token === undefined || token.trim() === '' ? NaN : Number(token)
    if (!Number.isFinite(v)) throw new Error(`Bad FFT Filter preset: ${what} is missing or not a number.`)
    return v
  }
  int(what: string): number {
    const v = this.number(what)
    if (!Number.isInteger(v)) throw new Error(`Bad FFT Filter preset: ${what} must be a whole number.`)
    return v
  }
  curve(what: string): FilterPoint[] {
    const count = this.int(`${what} point count`)
    if (count < 0 || count > MAX_STRING_POINTS) throw new Error(`Bad FFT Filter preset: ${what} has ${count} points.`)
    return Array.from({ length: count }, (_, i) => ({
      x: this.int(`${what} point ${i + 1} x`),
      y: this.int(`${what} point ${i + 1} y`),
    }))
  }
}

const MAX_STRING_POINTS = 1000

/**
 * Cool Edit's 21 factory FFT Filter presets, in registration order.
 * Only Inharmonic Resonance Slide has Lock to Constant Filter off (a time-variable filter with Morph).
 */
export const FILTER_FACTORY_PRESETS: readonly string[] = [
  'C Major Triad,3,32,0,0,626,0,656,100,685,0,865,0,895,100,924,0,1172,0,1202,100,1231,0,1445,0,1475,100,1504,0,1684,0,1714,100,1743,0,1991,0,2021,100,2050,0,2264,0,2294,100,2323,0,2503,0,2533,100,2562,0,2810,0,2841,100,2869,0,3083,0,3114,100,3142,0,4096,0,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,100,-15,15,8192,2,1,1,0,44100',
  'Cassette Tape Frequency Response,3,7,0,41,195,50,605,50,3496,50,3901,25,3903,25,4096,25,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,1,44100',
  'De-Esser,3,6,0,50,1300,50,1301,20,1856,20,1857,50,4096,50,6,0,50,1300,50,1301,20,1856,20,1857,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,0,1,44100',
  'Inharmonic Resonance,3,71,0,0,195,0,196,50,234,50,235,0,408,0,409,50,448,50,449,0,650,0,651,0,652,50,688,50,689,0,858,0,859,50,895,50,896,0,1097,0,1098,50,1131,50,1132,0,1305,0,1306,50,1337,50,1338,0,1542,0,1543,50,1577,50,1578,0,1748,0,1749,50,1782,50,1783,0,1987,0,1988,50,2021,50,2022,0,2192,0,2193,50,2226,50,2227,0,2431,0,2432,50,2465,50,2466,0,2636,0,2637,50,2670,50,2671,0,2875,0,2876,50,2909,50,2910,0,3079,0,3080,50,3114,50,3115,0,3318,0,3319,50,3352,50,3353,0,3523,0,3524,50,3557,50,3558,0,3762,0,3763,50,3796,50,3797,0,4096,0,34,0,0,408,0,409,50,448,50,449,0,858,0,859,50,895,50,896,0,1305,0,1306,50,1337,50,1338,0,1748,0,1749,50,1782,50,1783,0,2192,0,2193,50,2226,50,2227,0,2636,0,2637,50,2670,50,2671,0,3079,0,3080,50,3114,50,3115,0,3523,0,3524,50,3557,50,3558,0,4096,0,1,1,4096,1,2,0,0,1000,100,3,0,200,-15,15,8192,1,1,1,0,44100',
  'Inharmonic Resonance Slide,3,38,0,0,195,0,196,50,234,50,235,0,651,0,652,50,688,50,689,0,1097,0,1098,50,1131,50,1132,0,1542,0,1543,50,1577,50,1578,0,1987,0,1988,50,2021,50,2022,0,2431,0,2432,50,2465,50,2466,0,2875,0,2876,50,2909,50,2910,0,3318,0,3319,50,3352,50,3353,0,3762,0,3763,50,3796,50,3797,0,4096,0,34,0,0,408,0,409,50,448,50,449,0,858,0,859,50,895,50,896,0,1305,0,1306,50,1337,50,1338,0,1748,0,1749,50,1782,50,1783,0,2192,0,2193,50,2226,50,2227,0,2636,0,2637,50,2670,50,2671,0,3079,0,3080,50,3114,50,3115,0,3523,0,3524,50,3557,50,3558,0,4096,0,1,1,4096,0,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Kill The 60 Hz  Ground Loop,3,29,0,100,585,100,605,0,624,100,995,100,1015,0,1034,100,1404,100,1424,0,1444,100,1814,100,1834,0,1853,100,2223,100,2243,0,2263,100,2633,100,2653,0,2672,100,3043,100,3063,0,3082,100,3452,100,3472,0,3492,100,3862,100,3882,0,3901,100,4096,100,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,100,-15,15,8192,2,1,1,0,44100',
  'Kill The Mic Rumble,3,4,0,0,775,0,907,50,4096,50,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Kill The Subharmonics,3,4,0,0,0,0,351,50,4096,50,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Mastering - Gentle & Narrow,3,6,0,35,1,35,365,50,3686,50,3925,70,4096,70,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Mastering - Gentle & Wide,3,6,0,35,360,35,775,50,3276,50,3686,70,4096,70,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Mastering - Heavy & Narrow,3,6,0,25,1,25,365,50,3686,50,3924,100,4096,100,6,0,0,1,0,365,50,3686,50,3925,70,4096,70,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Mastering - Heavy & Wide,3,6,0,25,365,25,775,50,3276,50,3686,100,4096,100,6,0,25,1,25,365,50,3686,50,3924,100,4096,100,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Only The Subwoofer,3,4,0,50,737,50,1147,0,4096,0,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Only The Tweeter,3,4,0,0,2268,0,2677,50,4096,50,2,0,50,4096,50,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Telephone - Receiver,3,9,0,0,1539,0,1966,6,2205,12,2375,25,2504,50,2952,50,3085,0,4096,0,10,0,0,1539,0,1540,6,1958,11,2205,18,2375,30,2504,50,2952,50,3085,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'Telephone - Voice Mail,3,15,0,0,888,0,1308,1,1553,3,1723,6,1855,12,1963,25,2057,50,2677,50,2781,25,2872,12,2952,6,3022,3,3085,0,4096,0,15,0,0,888,0,1308,1,1553,3,1723,6,1855,12,1963,25,2057,50,2677,50,2781,25,2872,12,2952,6,3022,3,3085,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,0,44100',
  'The Club Downstairs,3,7,0,37,643,50,1462,50,2121,37,2134,5,2691,0,4096,0,7,0,37,643,50,1053,50,2125,37,2134,5,3101,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,1,44100',
  'Underwater - Deep,3,5,0,50,1147,50,1148,0,3326,0,4096,0,4,0,50,1726,50,1727,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,1,44100',
  'Underwater- Shallow,3,4,0,50,1726,50,2545,0,4096,0,4,0,50,1726,50,2545,0,4096,0,1,1,2048,1,4,0,0,648,31,831,57,1000,100,3,0,200,-15,15,8192,2,1,1,1,44100',
  'OnHold EQ,3,6,0,0,1336,0,1337,100,3045,100,3046,0,4096,0,6,0,0,1336,0,1337,100,3045,100,3046,0,4096,0,1,0,1024,1,2,0,0,1000,100,3,0,100,-15,15,2048,1,0,1,0,48000',
  'OnHold 400-->4k,3,6,0,0,1780,0,1781,100,3094,100,3095,0,4096,0,6,0,0,1380,0,1380,100,3094,100,3095,0,4096,0,1,0,1024,1,2,0,0,1000,100,3,0,100,-15,15,2048,1,0,1,0,44100',
]

/**
 * Reads a Cool Edit FFT Filter preset string: the name, a header value, the initial and final curves, the mode and
 * time-variable fields, the transition curve, the window, the four Min and Max values, the FFT size, and the flags.
 * Returns the constant filter's settings: the initial curve with the active mode's Min and Max.
 * `locked` is Lock to Constant Filter. An unlocked preset also gets `variable`: the final and transition curves, Morph
 * and the precision.
 */
export function parseFilterPreset(text: string): { name: string; locked: boolean; params: FftFilterSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw new Error('Bad FFT Filter preset: not a Cool Edit preset string.')
  const r = new Reader(tokens.slice(2))
  const points = r.curve('initial curve')
  const finalPoints = r.curve('final curve')
  const modeCode = r.int('mode')
  const morph = r.int('Morph') !== 0
  const precision = r.int('Precision Factor')
  const locked = r.int('Lock to Constant Filter') !== 0
  const transitionPoints = r.curve('transition curve')
  const windowCode = r.int('window')
  const passive = { min: r.number('Passive Min'), max: r.number('Passive Max') }
  const log = { min: r.number('Logarithmic Min'), max: r.number('Logarithmic Max') }
  const fftSize = r.int('FFT size')
  r.int('Transition mode')
  r.int('Transition Morph')
  const logScale = r.int('Log Scale') !== 0
  const spline = r.int('Spline Curves') !== 0
  if (modeCode !== 1 && modeCode !== 2) throw new Error('Bad FFT Filter preset: the mode must be 1 or 2.')
  if (windowCode < 0 || windowCode >= FILTER_WINDOWS.length) throw new Error('Bad FFT Filter preset: unknown window.')
  if (!(FFT_SIZES as readonly number[]).includes(fftSize)) throw new Error('Bad FFT Filter preset: unknown FFT size.')
  if (points.length < 2) throw new Error('Bad FFT Filter preset: the initial curve needs at least 2 points.')
  if (!locked) {
    if (finalPoints.length < 2) throw new Error('Bad FFT Filter preset: the final curve needs at least 2 points.')
    if (transitionPoints.length < 2)
      throw new Error('Bad FFT Filter preset: the transition curve needs at least 2 points.')
    if (precision < 1 || precision > fftSize / 2)
      throw new Error(`Bad FFT Filter preset: Precision Factor must be 1 to ${fftSize / 2} samples.`)
  }
  const range = modeCode === 1 ? passive : log
  const variable = locked ? {} : { variable: { finalPoints, transitionPoints, morph, precision } }
  return {
    name,
    locked,
    params: {
      mode: modeCode === 1 ? 'passive' : 'logarithmic',
      min: range.min,
      max: range.max,
      fftSize,
      window: FILTER_WINDOWS[windowCode],
      logScale,
      spline,
      points,
      ...variable,
    },
  }
}
