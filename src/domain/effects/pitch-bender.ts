import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** One control point of the bend graph, in Cool Edit's units: x 0..2000 across the selection, y 0..2000. */
export interface PitchBenderPoint {
  x: number
  y: number
}

/** What the graph's y axis spans: a pitch range in semitones, or a tempo range in BPM around a base tempo. */
export const PITCH_BENDER_RANGE_MODES = ['semitones', 'bpm'] as const
export type PitchBenderRangeMode = (typeof PITCH_BENDER_RANGE_MODES)[number]

/** Settings of Pitch Bender, in Cool Edit's units. */
export interface PitchBenderSettings {
  /** The bend over the selection. Sorted by x, at least two. */
  points: PitchBenderPoint[]
  /** Spline: a smooth curve that doesn't pass through the points, instead of straight lines. */
  spline: boolean
  /** Quality Level, 0 to 5: 0 is a cubic read, 1 to 5 a windowed sinc of 16 times the level in taps. */
  quality: number
  rangeMode: PitchBenderRangeMode
  /** Semitones at the top and bottom of the graph, 1 to 60. */
  rangeSemitones: number
  /** BPM above and below the base at the top and bottom of the graph, 1 to 800. */
  bpmRange: number
  /** The base tempo, at least 12 BPM. */
  baseBpm: number
}

export const PITCH_BENDER_GRAPH_MAX = 2000
/** The graph's y for no change in pitch. */
export const PITCH_BENDER_CENTER_Y = 1000
export const PITCH_BENDER_QUALITY_MAX = 5
export const PITCH_BENDER_SEMITONES_MIN = 1
export const PITCH_BENDER_SEMITONES_MAX = 60
export const PITCH_BENDER_BPM_MIN = 1
export const PITCH_BENDER_BPM_MAX = 800
export const PITCH_BENDER_BASE_BPM_MIN = 12
/** Cool Edit sets no top for the base tempo. Imported presets and the dialog hold it under this. */
export const PITCH_BENDER_BASE_BPM_MAX = 10_000
// The bottom of the BPM range never goes under this.
const LOW_BPM_FLOOR = 10

/** Cool Edit's defaults: the Turntable Losing Power curve with Spline, quality 4, 48 semitones; 40 around 120 BPM. */
export const pitchBenderDefaults: PitchBenderSettings = {
  points: [
    { x: 0, y: 1000 },
    { x: 312, y: 1019 },
    { x: 1849, y: 882 },
    { x: 1988, y: 225 },
    { x: 2000, y: 0 },
  ],
  spline: true,
  quality: 4,
  rangeMode: 'semitones',
  rangeSemitones: 48,
  bpmRange: 40,
  baseBpm: 120,
}

const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(v)))

/** Holds each setting to the dialog's limits, as the effect does before it runs. */
export function clampPitchBender(p: PitchBenderSettings): PitchBenderSettings {
  return {
    ...p,
    quality: clampInt(p.quality, 0, PITCH_BENDER_QUALITY_MAX),
    rangeSemitones: clampInt(p.rangeSemitones, PITCH_BENDER_SEMITONES_MIN, PITCH_BENDER_SEMITONES_MAX),
    bpmRange: clampInt(p.bpmRange, PITCH_BENDER_BPM_MIN, PITCH_BENDER_BPM_MAX),
    baseBpm: Math.max(PITCH_BENDER_BASE_BPM_MIN, p.baseBpm),
  }
}

// The graph is read at x = 1999 times the fraction of the selection.
const QUERY_SPAN = PITCH_BENDER_GRAPH_MAX - 1
const Y_SCALE = 0.001
const BPM_Y_SCALE = 0.0005
// ln 2 / 12, as Cool Edit stores it.
const SEMITONE_LN = 0.05776226504666249

// Rounds half to even.
function roundEven(v: number): number {
  const r = Math.round(v)
  return r - v === 0.5 && r % 2 !== 0 ? r - 1 : r
}

/** How far the read point moves per output frame for a graph y: 1 is no change, 2 an octave up. */
function stepFor(p: PitchBenderSettings, y: number, lowBpm: number, highBpm: number): number {
  if (p.rangeMode === 'bpm') return ((highBpm - lowBpm) * (y * BPM_Y_SCALE) + lowBpm) / p.baseBpm
  const e = (y * Y_SCALE - 1) * (p.rangeSemitones * SEMITONE_LN) * Math.LOG2E
  const whole = roundEven(e)
  // 2^e as Cool Edit builds it: 2^fraction - 1, plus 1, scaled by 2^whole. The - 1 + 1 rounds as Cool Edit's arithmetic does.
  return (Math.pow(2, e - whole) - 1 + 1) * 2 ** whole
}

/** How far the read point moves per output frame at graph `y`, for the clamped settings: 1 is no change. */
export function pitchBenderRate(settings: PitchBenderSettings, y: number): number {
  const p = clampPitchBender(settings)
  const highBpm = p.bpmRange + p.baseBpm
  return stepFor(p, y, Math.max(LOW_BPM_FLOOR, p.baseBpm - p.bpmRange), highBpm)
}

// The windowed-sinc table: PHASES rows of `taps` float32 weights, one row per fraction of a frame.
const PHASES = 4000
const WINDOW_A = 0.5001
const WINDOW_B = 0.4999
const sincTables = new Map<number, Float32Array>()

function sincTable(taps: number): Float32Array {
  const cached = sincTables.get(taps)
  if (cached) return cached
  const table = new Float32Array(PHASES * taps)
  const half = (taps - 1) >> 1
  for (let i = 0; i < PHASES; i++) {
    const shift = i / PHASES
    for (let j = 0; j < taps; j++) {
      const x = j - shift
      const arg = ((x - half) / half) * (taps - 1) * (Math.PI / 2)
      const sinc = arg === 0 ? 1 : Math.sin(arg) / arg
      table[i * taps + j] = (WINDOW_A - Math.cos(((2 * half - x) / half) * Math.PI) * WINDOW_B) * sinc
    }
  }
  sincTables.set(taps, table)
  return table
}

const sampleAt = (s: Float32Array, k: number) => (k >= 0 && k < s.length ? s[k] : 0)

// Cubic Hermite read between frames k and k + 1, at t (a float32 fraction).
function cubicRead(s: Float32Array, k: number, t: number): number {
  const p0 = sampleAt(s, k)
  const p1 = sampleAt(s, k + 1)
  const m0 = (p1 - sampleAt(s, k - 1)) * 0.5
  const m1 = (sampleAt(s, k + 2) - p0) * 0.5
  const t2 = t * t
  const a3 = 2 * (p0 - p1) + m1 + m0
  const a2 = (p1 - p0) * 3 - 2 * m0 - m1
  return p0 + (a3 * (t2 * t) + a2 * t2 + m0 * t)
}

// Windowed-sinc read: two neighbouring table rows, each summed over the taps, blended by the fraction between them.
function sincRead(s: Float32Array, k: number, t: number, table: Float32Array, taps: number): number {
  const u = t * PHASES
  let row = Math.trunc(u)
  const between = u - row
  let first = k + 1 - (taps >> 1)
  if (row >= PHASES) {
    row -= PHASES
    first += 1
  }
  const next = (row + 1) % PHASES
  const second = first + (next === 0 ? 1 : 0)
  let a = 0
  let b = 0
  for (let j = 0; j < taps; j++) {
    a += sampleAt(s, first + j) * table[row * taps + j]
    b += sampleAt(s, second + j) * table[next * taps + j]
  }
  return (1 - between) * a + between * b
}

/**
 * Pitch Bender: reads the selection at a moving point whose speed follows the graph, so the pitch and the length
 * change together. Frames outside `data` read as silence. Returns new channels; their length is the new length of
 * the selection, the count of read points that fall inside it.
 */
export function applyPitchBender(data: Channels, settings: PitchBenderSettings): Channels {
  const p = clampPitchBender(settings)
  const frames = data[0]?.length ?? 0
  if (frames === 0) return data.map(() => new Float32Array(0))
  let lowBpm = p.baseBpm - p.bpmRange
  if (lowBpm < LOW_BPM_FLOOR) lowBpm = LOW_BPM_FLOOR
  const highBpm = p.bpmRange + p.baseBpm
  const taps = p.quality * 16
  const table = taps > 0 ? sincTable(taps) : null
  const out = data.map(() => [] as number[])
  for (let pos = 0; pos < frames;) {
    const y = valueAtX(p, QUERY_SPAN * (pos / frames))
    const step = stepFor(p, y, lowBpm, highBpm)
    const k = Math.trunc(pos)
    const t = Math.fround(pos - k)
    for (let c = 0; c < data.length; c++) {
      out[c].push(table ? sincRead(data[c], k, t, table, taps) : cubicRead(data[c], k, t))
    }
    pos += step
  }
  return out.map((v) => Float32Array.from(v))
}

/**
 * Cool Edit's factory Pitch Bender presets: name, a version, the point count, x and y of each point, Spline, the
 * quality, then the range in semitones. They don't hold the BPM settings.
 */
export const PITCH_BENDER_FACTORY_PRESETS: readonly string[] = [
  'Down a Whole Step,3,10,0,1000,133,1000,191,0,308,0,349,0,1635,0,1676,0,1725,0,1833,1000,2000,1000,1,2,2',
  'Turntable Losing Power,3,5,0,1000,312,1019,1849,882,1988,225,2000,0,1,4,48',
  'Up a Whole Step,3,10,0,1000,56,1000,135,2000,229,2000,312,2000,1699,2000,1778,2000,1864,2000,1928,1019,2000,1000,1,2,2',
  'Just Winding Up,3,4,0,0,214,0,420,1000,2000,1000,1,3,24',
  'Squirrely,3,15,0,1000,75,1147,109,1500,202,1490,327,58,374,725,375,2000,462,2000,620,284,683,225,684,1823,1176,1519,1319,549,1639,1000,2000,1000,1,2,8',
]

const TAIL_TOKENS = 3
const notPreset = () => new Error('Bad Pitch Bender preset: not a Cool Edit preset string.')

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Pitch Bender preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Pitch Bender preset string. The BPM settings, which presets don't hold, are the defaults. */
export function parsePitchBenderPreset(text: string): { name: string; params: PitchBenderSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw notPreset()
  presetNumber(tokens[1], 'the version')
  const count = presetNumber(tokens[2], 'the point count')
  if (!Number.isInteger(count) || count < 2 || tokens.length !== 3 + 2 * count + TAIL_TOKENS) throw notPreset()
  const points = Array.from({ length: count }, (_, k) => ({
    x: presetNumber(tokens[3 + 2 * k], 'a point x'),
    y: presetNumber(tokens[4 + 2 * k], 'a point y'),
  }))
  const [spline, quality, rangeSemitones] = tokens
    .slice(3 + 2 * count)
    .map((t, k) => presetNumber(t, `field ${k + 1} after the points`))
  return {
    name,
    params: clampPitchBender({ ...pitchBenderDefaults, points, spline: spline !== 0, quality, rangeSemitones }),
  }
}
