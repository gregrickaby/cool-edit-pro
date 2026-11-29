import type { Channels } from '../audio.ts'
import { valueAtX, warpX } from './fft-filter.ts'

/** A point on the phase graph: x 0..4096 from 0 Hz to Nyquist, y 0..3600 from Min to Max degrees. */
export interface PhaseShifterPoint {
  x: number
  y: number
}

/** Which channels of a stereo file are shifted. A mono file is always shifted. */
export type PhaseShifterChannel = 'left' | 'right' | 'both'

/** The FFT sizes the dialog offers. */
export const PHASE_SHIFTER_FFT_SIZES = [1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144] as const

export const PHASE_GRAPH_X_MAX = 4096
export const PHASE_GRAPH_Y_MAX = 3600

/**
 * Cool Edit's Graphic Phase Shifter. The graph sets the phase shift of each frequency, from `minDegrees` at y 0 to
 * `maxDegrees` at y 3600. With `logScale` the points are stored on a log frequency axis. The dialog's +/-360° Range
 * box picks -360..360, otherwise -180..180.
 */
export interface GraphicPhaseShifterSettings {
  fftSize: number
  points: PhaseShifterPoint[]
  logScale: boolean
  spline: boolean
  minDegrees: number
  maxDegrees: number
  channel: PhaseShifterChannel
}

export const graphicPhaseShifterDefaults: GraphicPhaseShifterSettings = {
  fftSize: 32768,
  points: [
    { x: 0, y: 1800 },
    { x: 4096, y: 1800 },
  ],
  logScale: true,
  spline: false,
  minDegrees: -360,
  maxDegrees: 360,
  channel: 'left',
}

export const GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS: readonly string[] = [
  '+ 90 degrees,3,16384,2,0,2700,4096,2700,1,0,-180,180,3',
  '- 90 degrees,3,16384,2,0,900,4096,900,1,0,-180,180,3',
  'Linear Shift over 360 degrees,3,16384,2,0,1800,4096,3600,0,0,-360,360,3',
  '90-degree sep below 100Hz,2,16384,6,0,2700,754,2700,873,2700,936,1800,1015,1800,4096,1800,1,1,-180,180,2',
  '180-degree flip at 1KHz,3,16384,7,0,1800,2193,1800,2196,3600,2268,3600,2361,3600,2362,1800,4096,1800,1,1,-180,' +
    '180,3',
  'Mono to Stereo,2,32768,30,0,2588,278,3002,505,3052,827,1808,1899,1791,2275,1841,2557,1808,2722,1758,3169,1128,' +
    '3489,1493,3524,3201,3543,3566,3544,3301,3659,1327,3660,0,3677,0,3738,2156,3740,3600,3751,3600,3752,2355,3782,0,' +
    '3795,0,3796,3600,3813,3600,3814,1343,3825,0,3845,0,3846,1310,3889,3351,4096,1800,1,1,-180,180,2',
]

// The graph is read at x = 4095 times the fraction of Nyquist.
const QUERY_SPAN = PHASE_GRAPH_X_MAX - 1
const DEGREES_PER_UNIT = 1 / PHASE_GRAPH_Y_MAX
const RADIANS_PER_DEGREE = 0.017453292519943295
// The crossfade uses this rounded pi.
const CROSSFADE_PI = 3.1415926535
// The overlap is a quarter of the block, capped as Cool Edit caps it.
const MAX_OVERLAP = 0x66666

// Straight lines, as the host reads them: the first segment whose end is at or right of x, with x clamped into it.
function lineAt(points: readonly PhaseShifterPoint[], x: number): number {
  for (let k = 1; k < points.length; k++) {
    const b = points[k]
    if (x > b.x) continue
    const a = points[k - 1]
    if (a.x === 0 && b.x === 0) return 0
    if (a.x === b.x) return (b.y + a.y) * 0.5
    const c = Math.min(Math.max(x, a.x), b.x)
    return (b.y - a.y) * ((c - a.x) / (b.x - a.x)) + a.y
  }
  return 0
}

/** The graph's y (0 to 3600) at a frequency given as a fraction of Nyquist. */
export function phaseGraphAt(p: Pick<GraphicPhaseShifterSettings, 'points' | 'spline' | 'logScale'>, f: number) {
  const linear = QUERY_SPAN * f
  const x = p.logScale ? warpX(linear) : linear
  if (!p.spline) return lineAt(p.points, x)
  if (x <= p.points[0].x) return p.points[0].y
  return valueAtX({ points: p.points, spline: true }, x)
}

/** The phase shift in degrees at a graph y. */
export const degreesAt = (p: Pick<GraphicPhaseShifterSettings, 'minDegrees' | 'maxDegrees'>, y: number) =>
  (p.maxDegrees - p.minDegrees) * y * DEGREES_PER_UNIT + p.minDegrees

// In-place radix-2 complex FFT. `sign` -1 is forward, +1 inverse (unscaled).
function fft(re: Float64Array, im: Float64Array, sign: number): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
      const ti = im[i]
      im[i] = im[j]
      im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const step = (sign * 2 * Math.PI) / len
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(step * k)
      const wi = Math.sin(step * k)
      for (let s = k; s < n; s += len) {
        const t = s + half
        const xr = re[t] * wr - im[t] * wi
        const xi = re[t] * wi + im[t] * wr
        re[t] = re[s] - xr
        im[t] = im[s] - xi
        re[s] += xr
        im[s] += xi
      }
    }
  }
}

// The filter's spectrum: e^(-i·phase) at each bin below Nyquist, its mirror above, 1 at DC and 0 at Nyquist.
// Cool Edit stores the cosine and sine as float32.
function spectrum(p: GraphicPhaseShifterSettings, n: number): { re: Float64Array; im: Float64Array } {
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  re[0] = 1
  for (let i = 1; i < n / 2; i++) {
    const rad = degreesAt(p, phaseGraphAt(p, (2 * i) / n)) * RADIANS_PER_DEGREE
    const c = Math.fround(Math.cos(rad))
    const s = Math.fround(Math.sin(rad))
    re[i] = c
    im[i] = -s
    re[n - i] = c
    im[n - i] = s
  }
  return { re, im }
}

// Blocks of n samples, `hop` apart, each filtered on its own; the last `overlap` samples of one block crossfade with
// a raised cosine into the first samples of the next.
function shiftChannel(
  x: Float32Array,
  h: { re: Float64Array; im: Float64Array },
  fadeOut: Float32Array,
  fadeIn: Float32Array,
  n: number,
): void {
  const overlap = fadeOut.length
  const hop = n - overlap
  const length = x.length
  const acc = new Float32Array(n)
  const out = new Float32Array(length)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let b = 0; b < length; b += hop) {
    re.fill(0)
    im.fill(0)
    re.set(x.subarray(b, Math.min(b + n, length)))
    fft(re, im, -1)
    for (let k = 0; k < n; k++) {
      const r = re[k] * h.re[k] - im[k] * h.im[k]
      im[k] = re[k] * h.im[k] + im[k] * h.re[k]
      re[k] = r
    }
    fft(re, im, 1)
    const first = b === 0
    for (let k = 0; k < n; k++) {
      const y = Math.fround(re[k] / n)
      acc[k] = first || k >= overlap ? acc[k] + y : acc[k] * fadeOut[k] + fadeIn[k] * y
    }
    out.set(acc.subarray(0, Math.min(hop, length - b)), b)
    acc.copyWithin(0, hop)
    acc.fill(0, overlap)
  }
  x.set(out)
}

/**
 * Shifts the phase of each frequency by the graph, in place. A stereo file's `channel` picks the channels; a mono
 * file is always shifted.
 */
export function applyGraphicPhaseShifter(
  data: Channels,
  p: GraphicPhaseShifterSettings,
  _sampleRate: number,
): Channels {
  const n = p.fftSize
  if (data.length === 0 || data[0].length === 0) return data
  const overlap = Math.min(n >> 2, MAX_OVERLAP)
  const fadeOut = new Float32Array(overlap)
  const fadeIn = new Float32Array(overlap)
  for (let k = 0; k < overlap; k++) {
    const w = (Math.cos((k * CROSSFADE_PI) / (overlap - 1)) + 1) * 0.5
    fadeOut[k] = w
    fadeIn[k] = 1 - w
  }
  const h = spectrum(p, n)
  data.forEach((x, c) => {
    if (data.length === 2 && p.channel !== 'both' && (c === 0) !== (p.channel === 'left')) return
    shiftChannel(x, h, fadeOut, fadeIn, n)
  })
  return data
}

const CHANNELS: readonly PhaseShifterChannel[] = ['left', 'right', 'both']
const bad = (why: string) => new Error(`Bad Graphic Phase Shifter preset: ${why}`)

/**
 * Reads a Cool Edit Graphic Phase Shifter preset string: name, version, FFT size, the graph (a count and x,y pairs),
 * Log Frequency Scale, Splines, Min and Max degrees, and the channel (1 left, 2 right, 3 both).
 */
export function parseGraphicPhaseShifterPreset(text: string): { name: string; params: GraphicPhaseShifterSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 4) throw bad('not a Cool Edit preset string.')
  const v = tokens.slice(1).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw bad('every field must be a number.')
    return x
  })
  const fftSize = v[1]
  if (!(PHASE_SHIFTER_FFT_SIZES as readonly number[]).includes(fftSize)) throw bad('unknown FFT size.')
  const count = v[2]
  if (!Number.isInteger(count) || count < 2) throw bad('the graph needs at least two points.')
  const rest = v.slice(3 + 2 * count)
  if (rest.length !== 5) throw bad('wrong number of fields.')
  const points: PhaseShifterPoint[] = []
  for (let k = 0; k < count; k++) points.push({ x: v[3 + 2 * k], y: v[4 + 2 * k] })
  const channel = CHANNELS[rest[4] - 1]
  if (!channel) throw bad('unknown channel.')
  return {
    name,
    params: {
      fftSize,
      points,
      logScale: rest[0] !== 0,
      spline: rest[1] !== 0,
      minDegrees: rest[2],
      maxDegrees: rest[3],
      channel,
    },
  }
}
