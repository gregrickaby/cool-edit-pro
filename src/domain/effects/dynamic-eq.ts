import type { Channels } from '../audio.ts'
import { extendedPow } from './chorus.ts'
import { valueAtX } from './fft-filter.ts'

export interface DynamicEqPoint {
  x: number
  y: number
}

export type DynamicEqFilterType = 'lowPass' | 'bandPass' | 'highPass'

/** The unit the dialog shows the loop length in. `loopPeriod` is in seconds for all but `cycles`. */
export type DynamicEqLoopUnit = 'seconds' | 'hertz' | 'beats' | 'cycles'

/**
 * Cool Edit's Dynamic EQ. The three graphs run x 0..1000 across the selection (or one loop) and y 0..10000.
 * Gain y maps linearly onto -40..+40 dB. Frequency y maps on a log scale up to half the sample rate, and Q on a log
 * scale from 0.2 to 30. Band pass is a peaking filter, run twice, whose cut is the stop band. Low pass and high pass
 * are a 6th-order Butterworth with the gain applied before it, and ignore Q. `loopPeriod` is one loop in seconds, or
 * the number of loops across the selection when `loopUnit` is `cycles`.
 */
export interface DynamicEqSettings {
  filterType: DynamicEqFilterType
  gainPoints: DynamicEqPoint[]
  frequencyPoints: DynamicEqPoint[]
  qPoints: DynamicEqPoint[]
  gainSpline: boolean
  frequencySpline: boolean
  qSpline: boolean
  loop: boolean
  loopPeriod: number
  loopUnit: DynamicEqLoopUnit
  stopBandDb: number
}

export const dynamicEqDefaults: DynamicEqSettings = {
  filterType: 'bandPass',
  gainPoints: [
    { x: 0, y: 6390 },
    { x: 215, y: 6390 },
    { x: 256, y: 4360 },
    { x: 315, y: 6390 },
    { x: 597, y: 6315 },
    { x: 639, y: 4360 },
    { x: 687, y: 6390 },
    { x: 1000, y: 5112 },
  ],
  frequencyPoints: [
    { x: 0, y: 5563 },
    { x: 103, y: 3233 },
    { x: 245, y: 8947 },
    { x: 494, y: 3233 },
    { x: 625, y: 8947 },
    { x: 854, y: 3308 },
    { x: 1000, y: 8646 },
  ],
  qPoints: [
    { x: 0, y: 9774 },
    { x: 1000, y: 751 },
  ],
  gainSpline: false,
  frequencySpline: false,
  qSpline: false,
  loop: false,
  loopPeriod: 4.093,
  loopUnit: 'seconds',
  stopBandDb: -30,
}

export const DYNAMIC_EQ_FACTORY_PRESETS: readonly string[] = [
  'RhythmicSweep,3,1,8,0,6390,215,6390,256,4360,315,6390,597,6315,639,4360,687,6390,1000,5112,7,0,5563,103,3233,245,8947,494,3233,625,8947,854,3308,1000,8646,2,0,9774,1000,751,0,0,0,1,1,0,0,4.093,0,1000,4,0,-30',
  'Swept From 100hz-10k,3,1,2,0,5939,1000,5939,2,0,2255,1000,8872,2,0,4060,1000,4060,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  'LowMid-->Hi (slowsweep),3,0,2,0,5639,1000,5639,2,0,3834,1000,10000,2,0,4060,1000,4060,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  'Hi-->LowMid (lowpass),3,0,2,0,5639,1000,5639,2,0,8646,1000,2330,2,0,4060,1000,4060,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  '10k-->100hz (highpass),3,2,2,0,5639,1000,5639,2,0,8872,1000,2255,2,0,4060,1000,4060,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  'RaveDimension,3,0,2,0,5639,1000,5639,5,0,3533,293,0,488,10000,812,3984,1000,10000,2,0,2255,1000,2255,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  'ArpeggiatorSweep,3,1,2,0,5000,1000,5000,4,0,8496,226,5563,636,8496,1000,5488,6,0,3533,198,3233,444,7744,689,3157,905,8120,1000,827,0,0,1,1,1,0,0,4.093,0,1000,4,0,-30',
  'SplineSweep,3,1,2,0,6165,1000,6165,7,0,5563,122,2255,268,9398,550,3233,695,9172,840,4210,1000,8872,2,0,10000,1000,0,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  'SweepTheQ (1800hz),3,1,2,0,3233,1000,3233,2,0,6390,1000,6390,6,0,3233,142,9398,435,601,715,9248,863,1127,1000,3308,0,1,0,1,1,0,0,4.093,0,1000,4,0',
  'HeavyHighPass,3,2,2,0,3684,1000,6315,2,0,0,1000,10000,2,0,2255,1000,2255,0,1,0,1,1,0,0,4.093,0,1000,4,0,-30',
  'Subsonic-->HiEnd,3,0,2,0,3684,1000,6315,2,0,0,1000,10000,2,0,2255,1000,2255,0,1,0,1,1,0,0,4.093,0,1000,4,0,-30',
]

// ---------- Graphs ----------

// The graph's x for a position 0..1, as the host forms it: (x span - 1) times the position.
const GRAPH_X = 999
const GRAPH_Y = 10000

// Straight lines, as the host reads them: the first segment whose end is at or right of x, with x clamped to it.
// No such segment, fewer than two points, or a segment with both ends at x 0 reads 0. A vertical one reads its middle.
function lineAt(points: readonly DynamicEqPoint[], x: number): number {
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

// The cubic coefficients (constant, linear, square, cubic) of a uniform B-spline segment over control values a..d.
const bSpline = (a: number, b: number, c: number, d: number): number[] => [
  (a + 4 * b + c) / 6,
  (3 * c - 3 * a) / 6,
  (3 * a - 6 * b + 3 * c) / 6,
  (3 * b - a - 3 * c + d) / 6,
]
const cubic = (k: readonly number[], t: number) => k[0] + t * (k[1] + t * (k[2] + t * k[3]))

// Right of the last point the host keeps its last spline segment, past t = 1, and solves x(t) = x on it. With three
// real roots it takes the first of the third, second and first (in the usual trigonometric order) that lies in 0..1,
// and otherwise the first, which can lie before t = 0. The ends are mirrored, so the last control point is
// 2 * last - previous.
function splinePastEnd(points: readonly DynamicEqPoint[], x: number): number {
  const n = points.length
  if (n < 2) return points[0].y
  const b = points[n - 2]
  const c = points[n - 1]
  const a = n > 2 ? points[n - 3] : { x: 2 * b.x - c.x, y: 2 * b.y - c.y }
  const kx = bSpline(a.x, b.x, c.x, 2 * c.x - b.x)
  const ky = bSpline(a.y, b.y, c.y, 2 * c.y - b.y)
  return cubic(ky, solveCubic(kx, x))
}

const ROOT_LO = -1e-8
const ROOT_HI = 1.0000001

function solveCubic(k: readonly number[], x: number): number {
  if (k[3] === 0) {
    if (k[2] === 0) return (x - k[0]) / k[1]
    const disc = k[1] * k[1] - 4 * k[2] * (k[0] - x)
    const r = Math.sqrt(Math.max(disc, 0))
    const t1 = (-k[1] + r) / (2 * k[2])
    return t1 >= ROOT_LO && t1 <= ROOT_HI ? t1 : (-k[1] - r) / (2 * k[2])
  }
  const a = k[2] / k[3]
  const bb = k[1] / k[3]
  const cc = (k[0] - x) / k[3]
  const q = (a * a - 3 * bb) / 9
  const r = (2 * a * a * a - 9 * a * bb + 27 * cc) / 54
  if (r * r - q * q * q > 0) {
    let u = Math.cbrt(Math.abs(r) + Math.sqrt(r * r - q * q * q))
    u = q / u + u
    if (r > 0) u = -u
    return u - a / 3
  }
  const theta = Math.acos(r / Math.sqrt(q * q * q))
  const m = -2 * Math.sqrt(q)
  for (const shift of [4 * Math.PI, 2 * Math.PI]) {
    const t = Math.cos((shift + theta) / 3) * m - a / 3
    if (t >= ROOT_LO && t <= ROOT_HI) return t
  }
  return Math.cos(theta / 3) * m - a / 3
}

/** A graph axis: linear, or log from `bottom` to `bottom + 10000 * scale` in the axis's own units. */
interface Axis {
  log: boolean
  scale: number
  bottom: number
}

// Moves a linear graph y onto the log axis, as the host does before it returns the value.
function logY(axis: Axis, v: number): number {
  const top = GRAPH_Y * axis.scale + axis.bottom
  const lb = Math.log2(axis.bottom)
  const lt = Math.log2(top)
  const t = Math.LOG2E * ((v / GRAPH_Y) * (Math.LN2 * lt - Math.LN2 * lb) + Math.LN2 * lb)
  const r = Math.round(t)
  const u = (Math.pow(2, t - r) - 1 + 1) * Math.pow(2, r)
  return ((u - axis.bottom) * GRAPH_Y) / (top - axis.bottom)
}

function graphAt(points: readonly DynamicEqPoint[], spline: boolean, axis: Axis, pos: number): number {
  const x = GRAPH_X * pos
  let v: number
  if (!spline) v = lineAt(points, x)
  else if (x < points[0].x) v = points[0].y
  else if (x > points[points.length - 1].x) v = splinePastEnd(points, x)
  else v = valueAtX({ points: points as DynamicEqPoint[], spline }, x)
  return axis.log ? logY(axis, v) : v
}

// ---------- Low pass and high pass ----------

const ORDER = 6
const SECTIONS = ORDER / 2

/** One biquad of the Butterworth cascade, with its last two inputs and outputs. */
interface Section {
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

const newSections = (): Section[] =>
  Array.from({ length: SECTIONS }, () => ({ b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, x1: 0, x2: 0, y1: 0, y2: 0 }))

// The 6th-order Butterworth at `fc` (a fraction of the sample rate): three analog 2-pole sections, scaled to the
// prewarped cutoff and mapped through the bilinear transform s = (1 - 1/z) / (1 + 1/z).
function designButterworth(sections: Section[], highPass: boolean, fc: number): void {
  const w = Math.tan(fc * Math.PI)
  const ww = w * w
  for (let k = 1; k <= SECTIONS; k++) {
    const damping = Math.cos(((ORDER - 1 + k * 2) * Math.PI) / (ORDER * 2)) * -2
    // Coefficients of s^0, s^1, s^2, divided by w^i.
    const n0 = highPass ? 0 : 1
    const n2 = highPass ? 1 / ww : 0
    const d0 = 1
    const d1 = damping / w
    const d2 = 1 / ww
    // Each power i of s becomes (1 - 1/z)^i (1 + 1/z)^(2 - i), summed from i = 0 up. The numerator has no s term.
    const b0 = n2 + n0
    const b1 = n2 * -2 + n0 * 2
    const b2 = n2 + n0
    const a0 = d2 + (d1 + d0)
    const a1 = d2 * -2 + d0 * 2
    const a2 = d2 + (d0 - d1)
    const s = sections[k - 1]
    s.b0 = b0 / a0
    s.b1 = b1 / a0
    s.b2 = b2 / a0
    s.a1 = a1 / a0
    s.a2 = a2 / a0
  }
}

// One sample through the cascade. Each section sums in double and stores its running sum as float32, as Cool Edit does.
function runButterworth(sections: Section[], input: number): number {
  let x = input
  for (const s of sections) {
    let y = Math.fround(x * s.b0)
    y = Math.fround(s.b1 * s.x1 + y - s.y1 * s.a1)
    y = Math.fround(s.b2 * s.x2 + y - s.y2 * s.a2)
    s.x2 = s.x1
    s.x1 = x
    s.y2 = s.y1
    s.y1 = y
    x = y
  }
  return x
}

// ---------- Band pass ----------

interface Peak {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

const SHELF_DB = 6
const SHELF_STEP = 3
const FLAT = 0.0001

// The peaking filter with gain `gainDb` over the stop band, at `freq` Hz and `q`. Run twice, so each pass gets half.
function peakAt(gainDb: number, stopBandDb: number, freq: number, q: number, sampleRate: number): Peak {
  const g = (gainDb - stopBandDb) * 0.5
  const edge = g > SHELF_DB ? g - SHELF_STEP : g > -SHELF_DB ? g * 0.5 : g + SHELF_STEP
  let width = q * (2 / 3)
  if (width < FLAT) width = FLAT
  const unity = extendedPow(10, 0)
  const k = extendedPow(10, g * 0.05) * unity
  const b = extendedPow(10, edge * 0.05) * unity
  if (!(FLAT <= g || g <= -FLAT)) return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 }
  const nyquist = sampleRate * 0.5
  let bw = freq / width
  if (nyquist < bw + freq) bw = nyquist - freq
  const beta =
    Math.tan(((bw * (2 * Math.PI)) / sampleRate) * 0.5) * Math.sqrt((b * b - unity * unity) / (k * k - b * b))
  const betaK = beta * k
  const d = beta + 1
  const c = Math.cos((freq * (2 * Math.PI)) / sampleRate)
  return {
    b0: (betaK + unity) / d,
    b1: ((c * unity) / d) * -2,
    b2: (unity - betaK) / d,
    a1: (c / d) * -2,
    a2: (1 - beta) / d,
  }
}

// ---------- The effect ----------

// Coefficients and gains move to their next value over this many samples.
const RAMP = 32
const RAMP_STEP = 0.03125
const GAIN_SCALE = 0.008
const GAIN_FLOOR = 40
const Q_SCALE = 0.00298
const Q_BOTTOM = 0.2

/**
 * Runs Dynamic EQ over every channel, in place, and returns the same arrays. Mono and stereo only; other channel
 * counts, and empty audio, are returned untouched. Every 32 samples it reads the graphs 32 samples ahead and ramps to
 * that, the band pass's coefficients linearly, and low and high pass's gain linearly while their filter jumps.
 */
export function applyDynamicEq(data: Channels, p: DynamicEqSettings, sampleRate: number): Channels {
  const ch = data.length
  const frames = ch > 0 ? data[0].length : 0
  if ((ch !== 1 && ch !== 2) || frames < 1) return data

  let low = sampleRate * 0.001
  if (low > 20) low = 20
  const high = sampleRate * 0.5
  const freqBottom = sampleRate * 0.5 * 0.001
  const freqAxis: Axis = { log: true, scale: (sampleRate * 0.5 - freqBottom) * 0.0001, bottom: freqBottom }
  const qAxis: Axis = { log: true, scale: Q_SCALE, bottom: Q_BOTTOM }
  const linear: Axis = { log: false, scale: 1, bottom: 0 }

  const gainAt = (pos: number) => graphAt(p.gainPoints, p.gainSpline, linear, pos) * GAIN_SCALE - GAIN_FLOOR
  const freqAt = (pos: number) =>
    (high - low) * graphAt(p.frequencyPoints, p.frequencySpline, freqAxis, pos) * 0.0001 + low
  const qAt = (pos: number) => graphAt(p.qPoints, p.qSpline, qAxis, pos) * Q_SCALE + Q_BOTTOM

  let loopLength = 0
  if (p.loop) {
    const seconds = p.loopUnit === 'cycles' ? (frames - 1) / sampleRate / p.loopPeriod : p.loopPeriod
    loopLength = Math.max(Math.trunc(sampleRate * seconds), Math.trunc(sampleRate / 100))
  }
  const ahead = (i: number) => (p.loop ? ((i + RAMP) / loopLength) % 1 : (i + RAMP) / frames)

  if (p.filterType === 'bandPass') {
    const input = extendedPow(10, p.stopBandDb * 0.05)
    // A spline read past its last point can send the frequency far beyond the graph (SplineSweep reaches about 1e242
    // Hz in its last block), which leaves Cool Edit's output NaN. Holding it to the graph's range keeps the audio finite.
    const freqIn = (pos: number) => Math.min(Math.max(freqAt(pos), low), high)
    const peak = (pos: number) => peakAt(gainAt(pos), p.stopBandDb, freqIn(pos), qAt(pos), sampleRate)
    const cur = peak(0)
    const inc: Peak = { b0: 0, b1: 0, b2: 0, a1: 0, a2: 0 }
    const w = new Float64Array(ch * 4)
    for (let i = 0; i < frames; i++) {
      if (i % RAMP === 0) {
        const t = peak(ahead(i))
        inc.b0 = (t.b0 - cur.b0) * RAMP_STEP
        inc.b1 = (t.b1 - cur.b1) * RAMP_STEP
        inc.b2 = (t.b2 - cur.b2) * RAMP_STEP
        inc.a1 = (t.a1 - cur.a1) * RAMP_STEP
        inc.a2 = (t.a2 - cur.a2) * RAMP_STEP
      }
      cur.b0 += inc.b0
      cur.b1 += inc.b1
      cur.b2 += inc.b2
      cur.a1 += inc.a1
      cur.a2 += inc.a2
      for (let c = 0; c < ch; c++) {
        const o = c * 4
        const [u1, u2, v1, v2] = [w[o], w[o + 1], w[o + 2], w[o + 3]]
        const u = data[c][i] * input * 1 - cur.a1 * u1 - cur.a2 * u2
        const v = cur.b0 * u + cur.b1 * u1 + cur.b2 * u2 - cur.a1 * v1 - cur.a2 * v2
        data[c][i] = cur.b0 * v + cur.b1 * v1 + cur.b2 * v2
        w[o] = u
        w[o + 1] = u1
        w[o + 2] = v
        w[o + 3] = v1
      }
    }
    return data
  }

  const highPass = p.filterType === 'highPass'
  const filters = data.map(() => newSections())
  let gain = extendedPow(10, gainAt(0) * 0.05)
  let gainStep = 0
  for (let i = 0; i < frames; i++) {
    if (i % RAMP === 0) {
      const pos = ahead(i)
      let fc = freqAt(pos) / sampleRate
      if (fc > 0.49) fc = 0.49
      for (const f of filters) designButterworth(f, highPass, fc)
      gainStep = (extendedPow(10, gainAt(pos) * 0.05) - gain) * RAMP_STEP
    }
    for (let c = 0; c < ch; c++) data[c][i] = runButterworth(filters[c], Math.fround(data[c][i] * gain))
    gain += gainStep
  }
  return data
}

// ---------- Presets ----------

const TYPES: readonly DynamicEqFilterType[] = ['lowPass', 'bandPass', 'highPass']
const UNITS: readonly DynamicEqLoopUnit[] = ['seconds', 'hertz', 'beats', 'cycles']
const bad = (why: string) => new Error(`Bad Dynamic EQ preset: ${why}`)

/**
 * Reads a Cool Edit Dynamic EQ preset string: name, version, filter type, then the gain, frequency and Q graphs (a
 * count and x,y pairs each), the three spline flags, the three Multitrack flags, loop, the loop period, the three
 * Multitrack constants, the loop unit, and the stop band in dB. Presets without the stop band get -30 dB.
 */
export function parseDynamicEqPreset(text: string): { name: string; params: DynamicEqSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw bad('not a Cool Edit preset string.')
  const v = tokens.slice(1).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw bad('every field must be a number.')
    return x
  })
  const type = TYPES[v[1]]
  if (!type) throw bad('unknown filter type.')
  let i = 2
  const graph = (): DynamicEqPoint[] => {
    const n = v[i]
    if (!Number.isInteger(n) || n < 2) throw bad('a graph needs at least two points.')
    if (i + 1 + 2 * n > v.length) throw bad('a graph is cut short.')
    const out: DynamicEqPoint[] = []
    for (let k = 0; k < n; k++) out.push({ x: v[i + 1 + 2 * k], y: v[i + 2 + 2 * k] })
    i += 1 + 2 * n
    return out
  }
  const gainPoints = graph()
  const frequencyPoints = graph()
  const qPoints = graph()
  const r = v.slice(i)
  if (r.length !== 12 && r.length !== 13) throw bad('wrong number of fields.')
  const unit = UNITS[r[11]]
  if (!unit) throw bad('unknown loop unit.')
  return {
    name,
    params: {
      filterType: type,
      gainPoints,
      frequencyPoints,
      qPoints,
      gainSpline: r[0] !== 0,
      frequencySpline: r[1] !== 0,
      qSpline: r[2] !== 0,
      loop: r[6] !== 0,
      loopPeriod: r[7],
      loopUnit: unit,
      stopBandDb: r.length === 13 ? r[12] : dynamicEqDefaults.stopBandDb,
    },
  }
}
