import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** A point on a Distortion graph: x is the input level and y the output level, each 0 (-60 dB) to 4096 (0 dB). */
export interface DistortionPoint {
  x: number
  y: number
}

/** Settings of Distortion: a transfer curve for positive samples and one for negative samples. */
export interface DistortionSettings {
  /** Sorted by x, from x = 0 to x = 4096. */
  positive: DistortionPoint[]
  /** Uses the positive graph for negative samples too. The negative graph and its Splines box are then ignored. */
  symmetric: boolean
  /** Sorted by x, from x = 0 to x = 4096. */
  negative: DistortionPoint[]
  positiveSpline: boolean
  negativeSpline: boolean
}

export const DISTORTION_GRAPH_MAX = 4096

const flat = (): DistortionPoint[] => [
  { x: 0, y: 0 },
  { x: DISTORTION_GRAPH_MAX, y: DISTORTION_GRAPH_MAX },
]

/** Cool Edit's dialog defaults: both graphs flat, Symmetric on, Splines off. */
export const distortionDefaults: DistortionSettings = {
  positive: flat(),
  symmetric: true,
  negative: flat(),
  positiveSpline: false,
  negativeSpline: false,
}

// The graph's dB range: x and y 0 are -60 dB, 4096 is 0 dB.
const RANGE_DB = 60
// The graph is read at x = 4095 times the input level's fraction of the range.
const QUERY_SPAN = DISTORTION_GRAPH_MAX - 1
// The table covers every 15-bit magnitude. The lowest few levels pass through unchanged.
const TABLE_MAX = 16383
const TABLE_SIZE = TABLE_MAX + 2
const IDENTITY_ENTRIES = 5

/**
 * The transfer table of one graph: for each 15-bit magnitude (0 to 16384), the magnitude it maps to. Each magnitude
 * becomes a dB level, is placed on the graph's x, and the graph's y turns back into a magnitude.
 */
function distortionTable(points: readonly DistortionPoint[], spline: boolean): Int16Array {
  const curve = { points: [...points], spline }
  const table = new Int16Array(TABLE_SIZE)
  for (let i = 0; i < IDENTITY_ENTRIES; i++) table[i] = i
  for (let i = IDENTITY_ENTRIES; i < TABLE_SIZE; i++) {
    const x = Math.max((Math.log10(i * (1 / TABLE_MAX)) * 20 + RANGE_DB) * (1 / RANGE_DB), 0)
    const y = valueAtX(curve, QUERY_SPAN * x)
    table[i] = Math.trunc(10 ** ((y * (1 / DISTORTION_GRAPH_MAX) * RANGE_DB - RANGE_DB) * 0.05) * TABLE_MAX + 0.5)
  }
  return table
}

// Float to 16-bit, as the host hands the effect its samples: nearest, ties to even, held to the 16-bit range.
function toInt16(v: number): number {
  const scaled = v * 32768
  if (!(scaled > -32768)) return scaled > 0 ? 32767 : Number.isNaN(scaled) ? 0 : -32768
  if (scaled >= 32767) return 32767
  const r = Math.round(scaled)
  return r - scaled === 0.5 && r % 2 !== 0 ? r - 1 : r
}

/**
 * Distortion on every channel, in place. Each sample is quantized to 16 bits, then its magnitude goes through the
 * positive or negative graph's table. The low bit of the sample passes through, so the output stays on 16 bits. The
 * settings are clamped first, so every table entry stays on the 16-bit scale.
 */
export function applyDistortion(data: Channels, settings: DistortionSettings): Channels {
  const p = clampDistortion(settings)
  const positive = distortionTable(p.positive, p.positiveSpline)
  const negative = p.symmetric ? positive : distortionTable(p.negative, p.negativeSpline)
  for (const channel of data) {
    for (let i = 0; i < channel.length; i++) {
      const s = toInt16(channel[i])
      let out: number
      if (s >= 0) out = 2 * positive[s >> 1] + (s & 1)
      else {
        const u = -1 - s
        out = -(2 * negative[u >> 1] + (u & 1))
      }
      channel[i] = out / 32768 + 0
    }
  }
  return data
}

const MIN_POINTS = 2
const hold = (v: number) => Math.min(Math.max(Math.round(v), 0), DISTORTION_GRAPH_MAX)

function clampPoints(points: readonly DistortionPoint[]): DistortionPoint[] {
  if (points.length < MIN_POINTS || points.some((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y))) return flat()
  return points.map((q) => ({ x: hold(q.x), y: hold(q.y) })).toSorted((a, b) => a.x - b.x)
}

/** Holds the graphs to whole numbers in 0..4096, sorted by x, with at least two points. A bad graph turns flat. */
export function clampDistortion(p: DistortionSettings): DistortionSettings {
  return {
    positive: clampPoints(p.positive),
    symmetric: p.symmetric,
    negative: clampPoints(p.negative),
    positiveSpline: p.positiveSpline,
    negativeSpline: p.negativeSpline,
  }
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Distortion presets: name, a version, the positive graph's point count and points, Symmetric,
 * the negative graph's point count and points, then the positive and negative Splines boxes.
 */
export const DISTORTION_FACTORY_PRESETS: readonly string[] = [
  'bow curve 1,3,3,0,0,1638,2560,4096,3925,1,2,0,0,4096,4096,1,0',
  'bow curve 2,3,3,0,0,1228,2730,4096,3754,1,2,0,0,4096,4096,1,0',
  'hump 1,3,3,0,0,3549,4096,4096,3686,1,2,0,0,4096,4096,1,1',
  'hump 2,3,3,0,0,3003,4096,4096,3276,1,2,0,0,4096,4096,1,1',
  'high-level cut,3,5,0,0,1365,1365,2730,2730,4095,2730,4096,4096,1,2,0,0,4096,4096,1,0',
  'mid-level boost,3,5,0,0,1365,1365,1366,2730,2730,2730,4096,4096,1,2,0,0,4096,4096,1,0',
  'low-level cut,3,5,0,0,1364,0,1365,1365,2730,2730,4096,4096,1,2,0,0,4096,4096,1,0',
  'mid-level expansion 3,3,12,0,0,681,409,682,955,1363,819,1365,1911,2047,1228,2048,2867,2729,2184,2730,3276,3411,' +
    '3140,3413,3686,4096,4096,1,2,0,0,4096,4096,1,0',
  'mid-level expansion 4,3,12,0,0,681,136,682,1228,1363,273,1365,2457,2047,409,2048,3686,2729,1638,2730,3822,3411,' +
    '2867,3413,3959,4096,4096,1,2,0,0,4096,4096,1,0',
  'obliteration 2a,3,3,0,0,1365,3413,4096,0,1,2,0,0,4096,4096,0,0',
  'background noise,3,3,0,2048,1,0,4096,4096,1,2,0,0,4096,4096,0,0',
  'Flat (no distortion),3,2,0,0,4096,4096,1,2,0,0,4096,4096,0,0',
  'Super Loud!,3,4,0,0,2289,3979,3877,4096,4096,2547,1,2,0,0,4096,4096,1,1',
  'Light Grunge,3,10,0,0,498,1981,1027,382,1448,2564,2149,1348,2460,3313,3052,2181,3301,4046,3753,3013,4096,4096,1,' +
    '2,0,0,4096,4096,1,1',
  'Maximum Jam!,3,9,0,0,311,2514,700,2281,1059,1781,1277,1814,1495,1631,2164,3230,2959,3929,4096,4096,0,5,0,0,763,' +
    '3479,1759,3762,3893,2048,4096,4096,1,1',
  'Sharp Fuzzzz,3,11,0,0,918,965,919,2164,1386,1415,1977,2081,1978,3180,2382,2530,2974,3047,2975,3862,3332,3446,4096,' +
    '4096,0,11,0,0,420,499,421,1698,1012,1065,1588,1631,1589,2747,2040,2064,2663,2730,2664,3762,3114,3213,4096,4096,0,0',
  'Distort Bass,3,6,0,0,1136,1298,1697,1048,2320,2680,3301,2980,4096,4096,0,6,0,0,1230,882,1619,1914,2709,2464,3254,' +
    '3563,4096,4096,1,1',
  'Mondo Messed Up,3,10,0,0,451,715,903,66,934,2863,1930,2897,1931,3646,2040,3230,2103,2880,3052,2797,4096,4096,0,12,' +
    '0,0,93,732,545,1898,1137,1848,1386,2597,1945,2930,1946,666,2040,566,2195,3047,2196,2813,2881,2813,4096,3946,1,1',
  'Tube Drive,3,4,0,0,573,2497,2711,2484,4096,2547,1,2,0,0,4096,4096,1,1',
  'Cover and Distort,3,11,0,0,337,1347,978,872,1800,621,1801,1942,2486,1281,2487,2497,2868,3197,3263,3078,3454,3567,' +
    '4096,4096,1,2,0,0,4096,4096,0,0',
  '70s FuzzGuitar,3,5,0,0,1261,2031,3379,3363,3831,1964,4096,0,1,2,0,0,4096,4096,1,1',
  'GrooveDist,3,6,0,0,1,1598,1479,2014,1480,2880,2803,2414,4096,3363,1,2,0,0,4096,4096,1,1',
  'Groove2,3,9,0,0,1,1598,1479,2014,1480,2880,2803,2414,2804,3263,3628,2830,3675,3479,4096,3363,1,2,0,0,4096,4096,1,1',
  'B3-Overdrive,3,4,0,0,1713,2164,4095,3912,4096,0,1,2,0,0,4096,4096,1,0',
  'DirtyDrums,3,4,0,0,1245,2264,2460,3013,4096,0,1,2,0,0,4096,4096,1,0',
]

const notPreset = () => new Error('Bad Distortion preset: not a Cool Edit preset string.')

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Distortion preset: ${what} must be a number.`)
  return v
}

function readPoints(tokens: readonly string[], at: number): { points: DistortionPoint[]; next: number } {
  const count = presetNumber(tokens[at], 'the point count')
  if (!Number.isInteger(count) || count < MIN_POINTS || tokens.length < at + 1 + 2 * count) throw notPreset()
  const points = Array.from({ length: count }, (_, k) => ({
    x: presetNumber(tokens[at + 1 + 2 * k], 'a point x'),
    y: presetNumber(tokens[at + 2 + 2 * k], 'a point y'),
  }))
  return { points, next: at + 1 + 2 * count }
}

/** Reads a Cool Edit Distortion preset string. */
export function parseDistortionPreset(text: string): { name: string; params: DistortionSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw notPreset()
  presetNumber(tokens[1], 'the version')
  const positive = readPoints(tokens, 2)
  const symmetric = presetNumber(tokens[positive.next], 'Symmetric')
  const negative = readPoints(tokens, positive.next + 1)
  if (tokens.length !== negative.next + 2) throw notPreset()
  const positiveSpline = presetNumber(tokens[negative.next], 'the positive Splines box')
  const negativeSpline = presetNumber(tokens[negative.next + 1], 'the negative Splines box')
  return {
    name,
    params: {
      positive: positive.points,
      symmetric: symmetric !== 0,
      negative: negative.points,
      positiveSpline: positiveSpline !== 0,
      negativeSpline: negativeSpline !== 0,
    },
  }
}
