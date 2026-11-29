import type { Channels } from '../audio.ts'
import { hostFft } from '../fft.ts'
import { phaseGraphAt } from './graphic-phase-shifter.ts'

/** A point on a noise-floor graph: x 0..4096 from 0 Hz to Nyquist, y 0..8000 in hundredths of a dB above -120 dB. */
export interface HissFloorPoint {
  x: number
  y: number
}

/** The FFT sizes the dialog offers. */
export const HISS_REDUCTION_FFT_SIZES = [
  512, 1024, 1280, 1500, 1728, 2048, 2560, 3000, 3456, 4096, 5120, 6000, 6912, 8192, 12000, 16384, 24000, 30000,
] as const

export const HISS_FLOOR_X_MAX = 4096
export const HISS_FLOOR_Y_MAX = 8000
/** The y the dialog's Hi, Med and Low buttons set across the whole graph. */
export const HISS_FLOOR_RESETS = { high: 7000, medium: 5000, low: 3000 } as const

/**
 * Cool Edit's Hiss Reduction, in the dialog's units. Each FFT bin whose smoothed level sits under the noise floor is
 * turned down, by up to `reduceByDb` once it is `transitionWidthDb` under it. The floor is the channel's graph plus
 * `noiseFloorAdjustDb`. A mono file uses only `leftFloor`.
 */
export interface HissReductionSettings {
  /** Noise Floor Adjust, -40 to 40 dB, added to both graphs. */
  noiseFloorAdjustDb: number
  /** FFT Size, one of `HISS_REDUCTION_FFT_SIZES`. */
  fftSize: number
  /** Precision Factor, 3 to the FFT size: the blocks start fftSize / precision samples apart, twice over. */
  precisionFactor: number
  /** Transition Width, 0.5 dB or more: the span under the floor over which the gain falls to the reduced level. */
  transitionWidthDb: number
  /** Keep Only Hiss: output what Remove Hiss would take away. */
  keepOnlyHiss: boolean
  /** Reduce Hiss By, in dB. */
  reduceByDb: number
  /** Spectral Decay Rate, in %: how slowly a bin's level falls from one block to the next. */
  spectralDecayPercent: number
  leftFloor: HissFloorPoint[]
  rightFloor: HissFloorPoint[]
  /** The Get Noise Floor box, 3 to 50: how many points a captured floor gets. Not read when processing. */
  noiseFloorPoints: number
}

const flatFloor = (): HissFloorPoint[] => [
  { x: 0, y: HISS_FLOOR_RESETS.medium },
  { x: HISS_FLOOR_X_MAX, y: HISS_FLOOR_RESETS.medium },
]

/** The settings Cool Edit loads. */
export const hissReductionDefaults: HissReductionSettings = {
  noiseFloorAdjustDb: 8,
  fftSize: 4096,
  precisionFactor: 5,
  transitionWidthDb: 7,
  keepOnlyHiss: false,
  reduceByDb: 24,
  spectralDecayPercent: 65,
  leftFloor: flatFloor(),
  rightFloor: flatFloor(),
  noiseFloorPoints: 14,
}

export const HISS_REDUCTION_FACTORY_PRESETS: readonly string[] = [
  'Standard Hiss Reduction,3,8,,4096,32,5,0,0,0,0,0,0,0,0,0,7,1,24,65,2,0,5000,4096,5000,2,0,5000,4096,5000,14',
  'High Hiss Reduction,3,8,,6000,32,7,0,0,0,0,0,0,0,0,0,9,1,40,75,2,0,5000,4096,5000,2,0,5000,4096,5000,30',
  'Light Hiss Reduction,3,5,,4096,32,5,0,0,0,0,0,0,0,0,0,5,1,15,50,2,0,5000,4096,5000,2,0,5000,4096,5000,14',
]

const MIN_PRECISION = 3
const MIN_TRANSITION_DB = 0.5
const FLOOR_ADJUST_DB = 40
const MIN_FLOOR_POINTS = 3
const MAX_FLOOR_POINTS = 50
// The dialog's FFT Size box picks this entry when the value isn't in its list.
const FALLBACK_FFT_SIZE = 1500

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const finite = (v: number, fallback: number): number => (Number.isFinite(v) ? v : fallback)

function clampFloor(points: readonly HissFloorPoint[]): HissFloorPoint[] {
  if (points.length < 2) return flatFloor()
  return points.map((p) => ({
    x: clamp(Math.round(finite(p.x, 0)), 0, HISS_FLOOR_X_MAX),
    y: clamp(Math.round(finite(p.y, HISS_FLOOR_RESETS.medium)), 0, HISS_FLOOR_Y_MAX),
  }))
}

/** Holds each setting to the dialog's limits, and to the ones the effect applies before it runs. */
export function clampHissReductionSettings(s: HissReductionSettings): HissReductionSettings {
  const d = hissReductionDefaults
  const fftSize = (HISS_REDUCTION_FFT_SIZES as readonly number[]).includes(s.fftSize) ? s.fftSize : FALLBACK_FFT_SIZE
  return {
    noiseFloorAdjustDb: clamp(finite(s.noiseFloorAdjustDb, d.noiseFloorAdjustDb), -FLOOR_ADJUST_DB, FLOOR_ADJUST_DB),
    fftSize,
    precisionFactor: clamp(Math.trunc(finite(s.precisionFactor, d.precisionFactor)), MIN_PRECISION, fftSize),
    transitionWidthDb: Math.max(finite(s.transitionWidthDb, d.transitionWidthDb), MIN_TRANSITION_DB),
    keepOnlyHiss: s.keepOnlyHiss,
    reduceByDb: finite(s.reduceByDb, d.reduceByDb),
    spectralDecayPercent: finite(s.spectralDecayPercent, d.spectralDecayPercent),
    leftFloor: clampFloor(s.leftFloor),
    rightFloor: clampFloor(s.rightFloor),
    noiseFloorPoints: clamp(
      Math.trunc(finite(s.noiseFloorPoints, d.noiseFloorPoints)),
      MIN_FLOOR_POINTS,
      MAX_FLOOR_POINTS,
    ),
  }
}

// The graph's y is in hundredths of a dB above this.
const FLOOR_BASE_DB = -120
const FLOOR_DB_PER_UNIT = 0.01
// The transition's lower edge is (-50 - width) dB, taken relative to -50 dB.
const TRANSITION_TOP_DB = -50
// Analysis window: a raised cosine that never quite reaches 0.
const WINDOW_BASE = 0.5001
const WINDOW_SWING = 0.4999
const WINDOW_FLOOR = 1e-7
// A rising level follows quickly, with this weight on the new value.
const RISE_WEIGHT = 0.8
// Bin smoothing weights: the bin, its neighbours, and the next ones out.
const SMOOTH_CENTER = 0.4
const SMOOTH_NEAR = 0.2
const SMOOTH_FAR = 0.1
// Bins below this one, and the last two, pass untouched.
const FIRST_BIN = 3
// Cool Edit scales samples by this on the way in and out.
const SAMPLE_SCALE = 32768

/** The noise floor of one channel as an amplitude per FFT bin, mirrored above Nyquist. Bin 0 is 0. */
function floorTable(points: HissFloorPoint[], adjustDb: number, n: number): Float64Array {
  const half = n >> 1
  const table = new Float64Array(n)
  for (let i = 1; i <= half; i++) {
    const y = phaseGraphAt({ points, spline: true, logScale: false }, i / half) * FLOOR_DB_PER_UNIT + FLOOR_BASE_DB
    const v = Math.pow(10, (y + adjustDb) * 0.05)
    table[n - i] = v
    table[i] = v
  }
  return table
}

interface Gains {
  floor: number
  oneMinusFloor: number
  ratio: number
  decay: number
  keep: number
  magScale: number
}

/** The bin's new smoothed level from its raw magnitude and the old level. */
function follow(old: number, s: number, g: Gains): number {
  return s <= old ? s * g.keep + old * g.decay : old * (1 - RISE_WEIGHT) + s * RISE_WEIGHT
}

/** The gain for a bin at level `mag` against floor `fl`. */
function gainAt(mag: number, fl: number, g: Gains): number {
  if (!(mag < fl)) return 1
  const t = g.ratio * fl
  if (mag < t) return g.floor
  return (mag - t) * (1 / (fl - t)) * g.oneMinusFloor + g.floor
}

/** The window over samples 1..n/2 - 1 and their mirrors, and its inverse. */
function windows(n: number): { w: Float64Array; inv: Float64Array } {
  const count = (n >> 1) - 1
  const w = new Float64Array(Math.max(count, 0))
  const inv = new Float64Array(Math.max(count, 0))
  for (let k = 0; k < count; k++) {
    w[k] = WINDOW_BASE - Math.cos((k * (2 * Math.PI)) / n) * WINDOW_SWING
    inv[k] = w[k] > WINDOW_FLOOR ? 1 / w[k] : 0
  }
  return { w, inv }
}

/** Multiplies samples k + 1 and n - 1 - k of both arrays by `w[k]`, in place. */
function applyWindow(re: Float64Array, im: Float64Array, w: Float64Array): void {
  const n = re.length
  for (let k = 0; k < w.length; k++) {
    re[k + 1] *= w[k]
    im[k + 1] *= w[k]
    re[n - 1 - k] *= w[k]
    im[n - 1 - k] *= w[k]
  }
}

/** Mono: one channel in `re`, each bin from 3 to n - 3 scaled by its own gain, in place. */
function reduceMono(
  re: Float64Array,
  im: Float64Array,
  mag: Float64Array,
  table: Float64Array,
  first: boolean,
  g: Gains,
) {
  const n = re.length
  for (let k = FIRST_BIN; k < n - 2; k++) {
    const m = Math.sqrt(im[k] * im[k] + re[k] * re[k]) * g.magScale
    if (first) mag[k] = m
    else {
      const s =
        mag[k + 2] * SMOOTH_FAR +
        mag[k + 1] * SMOOTH_NEAR +
        mag[k - 1] * SMOOTH_NEAR +
        mag[k - 2] * SMOOTH_FAR +
        m * SMOOTH_CENTER
      mag[k] = follow(mag[k], s, g)
    }
    const gain = gainAt(mag[k], table[k], g)
    re[k] *= gain
    im[k] *= gain
  }
}

/** The smoothed level of bin k of a stereo channel, in place in `mag`. */
function stereoLevel(mag: Float64Array, k: number, m: number, first: boolean, g: Gains): number {
  if (first) mag[k] = m
  else {
    const s =
      m * SMOOTH_CENTER +
      mag[k + 2] * SMOOTH_FAR +
      mag[k + 1] * SMOOTH_NEAR +
      mag[k - 1] * SMOOTH_NEAR +
      mag[k - 2] * SMOOTH_FAR
    mag[k] = follow(mag[k], s, g)
  }
  return mag[k]
}

/**
 * Stereo: left in `re`, right in `im`. Each bin pair k, n - k (k from 3 to n/2 - 1) is split into the two channels'
 * spectra, each scaled by its own gain, and packed back, in place.
 */
function reduceStereo(
  re: Float64Array,
  im: Float64Array,
  magL: Float64Array,
  magR: Float64Array,
  tableL: Float64Array,
  tableR: Float64Array,
  first: boolean,
  g: Gains,
) {
  const n = re.length
  const half = n >> 1
  for (let k = FIRST_BIN; k < half; k++) {
    const j = n - k
    const a = (re[k] + re[j]) * 0.5
    const b = (im[k] - im[j]) * 0.5
    const c = (im[k] + im[j]) * 0.5
    const d = (re[j] - re[k]) * 0.5
    const gl = gainAt(stereoLevel(magL, k, Math.sqrt(b * b + a * a) * g.magScale, first, g), tableL[k], g)
    const gr = gainAt(stereoLevel(magR, k, Math.sqrt(d * d + c * c) * g.magScale, first, g), tableR[k], g)
    const al = a * gl
    const bl = b * gl
    const cr = c * gr
    const dr = gr * d
    re[k] = al - dr
    re[j] = dr + al
    im[k] = cr + bl
    im[j] = cr - bl
  }
}

/**
 * Removes hiss from each channel, in place: the selection is cut into windowed FFT blocks, each bin is turned down
 * where its smoothed level falls under the noise floor, and the blocks are crossfaded back together. With
 * `keepOnlyHiss` the result is what Remove Hiss takes away. Audio outside the selection reads as silence.
 */
export function applyHissReduction(data: Channels, settings: HissReductionSettings, _sampleRate: number): Channels {
  const length = data.length ? data[0].length : 0
  if (length === 0) return data
  const p = clampHissReductionSettings(settings)
  const stereo = data.length === 2
  const n = p.fftSize
  const precision = p.precisionFactor
  const hop = Math.trunc(n / precision)
  const off = Math.trunc(Math.trunc(((precision - 1) * n) / precision) / 2)
  const floor = Math.pow(10, p.reduceByDb * -0.025)
  const decay = p.spectralDecayPercent * 0.01
  const g: Gains = {
    floor,
    oneMinusFloor: 1 - floor,
    ratio: Math.pow(10, (TRANSITION_TOP_DB - p.transitionWidthDb) * 0.05) / Math.pow(10, TRANSITION_TOP_DB * 0.05),
    decay,
    keep: 1 - decay,
    magScale: 1 / (n * 0.25),
  }
  const tableL = floorTable(p.leftFloor, p.noiseFloorAdjustDb, n)
  const tableR = stereo ? floorTable(p.rightFloor, p.noiseFloorAdjustDb, n) : tableL
  const { w, inv } = windows(n)
  const outScale = SAMPLE_SCALE / n
  const channels = stereo ? 2 : 1
  const source = data.slice(0, channels).map((x) => Float32Array.from(x))
  const magL = new Float64Array(n + 8)
  const magR = new Float64Array(n + 8)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const cur = Array.from({ length: channels }, () => new Float32Array(n))
  const hold = Array.from({ length: channels }, () => new Float32Array(hop))

  // One block: n samples read from `start`, reduced, and written to `cur`.
  const block = (start: number, first: boolean) => {
    for (let c = 0; c < channels; c++) {
      const dst = c === 0 ? re : im
      const src = source[c]
      for (let i = 0; i < n; i++) {
        const f = start + i
        dst[i] = f >= 0 && f < length ? src[f] : 0
      }
    }
    if (!stereo) im.fill(0)
    applyWindow(re, im, w)
    re[0] = 0
    im[0] = 0
    hostFft(re, im, 1)
    if (stereo) reduceStereo(re, im, magL, magR, tableL, tableR, first, g)
    else reduceMono(re, im, magL, tableL, first, g)
    hostFft(re, im, -1)
    applyWindow(re, im, inv)
    for (let c = 0; c < channels; c++) {
      const y = c === 0 ? re : im
      const out = cur[c]
      for (let i = 0; i < n; i++) {
        const f = start + i
        if (p.keepOnlyHiss) {
          const x = f >= 0 && f < length ? source[c][f] * SAMPLE_SCALE : 0
          out[i] = Math.fround(x - outScale * y[i]) / SAMPLE_SCALE
        } else out[i] = Math.fround(outScale * y[i]) / SAMPLE_SCALE
      }
    }
  }

  let remaining = length
  let pos = 0
  let start = 0
  let first = true
  while (remaining > 0) {
    let chunk = Math.min(remaining, first ? hop : 2 * hop)
    remaining -= chunk
    block(start - off, first)
    for (let c = 0; c < channels; c++) {
      const x = data[c]
      const y = cur[c]
      const h = hold[c]
      let at = pos
      let left = chunk
      if (!first) {
        for (let i = 0; i < hop; i++) h[i] = Math.fround((y[off - hop + i] - h[i]) * (i / hop) + h[i])
        const fade = Math.min(hop, left)
        x.set(h.subarray(0, fade), at)
        at += fade
        left -= fade
      }
      const body = Math.min(hop, left)
      x.set(y.subarray(off, off + body), at)
      h.set(y.subarray(off + hop, off + 2 * hop))
    }
    pos += chunk
    start += 2 * hop
    first = false
  }
  return data
}

// Get Noise Floor: a rising level follows with this weight on the new value, and the floor holds each bin's
// highest level from this block on (0-based), starting at -120 dB.
const CAPTURE_RISE_WEIGHT = 0.92
const CAPTURE_FIRST_HELD_BLOCK = 5
const CAPTURE_START_LEVEL = 1e-6
const CAPTURE_SPAN = 5
const CAPTURE_LAST_SPAN = 7
const CAPTURE_LAST_OFFSET = 9

/** The left and right noise floors Get Noise Floor measures. `right` is null for a mono file. */
export interface HissFloorCapture {
  left: HissFloorPoint[]
  right: HissFloorPoint[] | null
}

/** A graph y from a sum of dB over `span` bins. */
const floorY = (sumDb: number, span: number) =>
  clamp(Math.trunc((sumDb / span - FLOOR_BASE_DB) / FLOOR_DB_PER_UNIT), 0, HISS_FLOOR_Y_MAX - 1)

/** The 4 smoothing neighbours of bin k. */
const nearLevels = (lv: Float64Array, k: number) =>
  lv[k + 2] * SMOOTH_FAR + lv[k + 1] * SMOOTH_NEAR + lv[k - 1] * SMOOTH_NEAR + lv[k - 2] * SMOOTH_FAR

/** One captured graph from a channel's held levels: a point every n / (2 count) bins, each the mean dB of 5 bins. */
function floorPoints(held: Float64Array, n: number, count: number): HissFloorPoint[] {
  const half = n >> 1
  const step = Math.trunc(n / (count * 2))
  const limit = half - Math.trunc(n / (count * 4))
  const meanY = (from: number, span: number) => {
    let sum = 0
    for (let k = from; k < from + span; k++) sum += 20 * Math.log10(held[k])
    return floorY(sum, span)
  }
  const points: HissFloorPoint[] = []
  for (let i = step; i < limit; i += step) {
    const y = meanY(i - 2, CAPTURE_SPAN)
    if (points.length === 0) points.push({ x: 0, y })
    points.push({ x: Math.trunc((i * 8192) / n), y })
  }
  points.push({ x: HISS_FLOOR_X_MAX, y: meanY(half - CAPTURE_LAST_OFFSET, CAPTURE_LAST_SPAN) })
  return points
}

/**
 * Get Noise Floor: measures the selection in the same windowed FFT blocks as `applyHissReduction`, follows each bin's
 * smoothed level, holds its highest level from the sixth block on, and turns the held levels into graphs of
 * `noiseFloorPoints` + 1 points. Returns null when the selection is too short for six blocks.
 */
export function captureHissFloor(data: Channels, settings: HissReductionSettings): HissFloorCapture | null {
  const length = data.length ? data[0].length : 0
  const p = clampHissReductionSettings(settings)
  const stereo = data.length === 2
  const n = p.fftSize
  const hop = Math.trunc(n / p.precisionFactor)
  const blocks = length <= hop ? 1 : 1 + Math.ceil((length - hop) / (2 * hop))
  if (length === 0 || blocks <= CAPTURE_FIRST_HELD_BLOCK) return null
  const off = Math.trunc(Math.trunc(((p.precisionFactor - 1) * n) / p.precisionFactor) / 2)
  const decay = p.spectralDecayPercent * 0.01
  const keep = 1 - decay
  const magScale = 1 / (n * 0.25)
  const { w } = windows(n)
  const channels = stereo ? 2 : 1
  const level = [new Float64Array(n + 8), new Float64Array(n + 8)]
  const held = [new Float64Array(n + 8).fill(CAPTURE_START_LEVEL), new Float64Array(n + 8).fill(CAPTURE_START_LEVEL)]
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  const track = (c: number, k: number, m: number, s: number, first: boolean, hold: boolean) => {
    const lv = level[c]
    if (first) lv[k] = m
    else lv[k] = s <= lv[k] ? lv[k] * decay + s * keep : lv[k] * (1 - CAPTURE_RISE_WEIGHT) + s * CAPTURE_RISE_WEIGHT
    if (hold && lv[k] > held[c][k]) held[c][k] = lv[k]
  }
  let start = 0
  for (let b = 0; b < blocks; b++) {
    const first = b === 0
    const hold = b >= CAPTURE_FIRST_HELD_BLOCK
    const from = start - off
    for (let c = 0; c < channels; c++) {
      const dst = c === 0 ? re : im
      const src = data[c]
      for (let i = 0; i < n; i++) {
        const f = from + i
        dst[i] = f >= 0 && f < length ? Math.fround(src[f]) : 0
      }
    }
    if (!stereo) im.fill(0)
    applyWindow(re, im, w)
    re[0] = 0
    im[0] = 0
    hostFft(re, im, 1)
    for (let k = FIRST_BIN; k < n - 2; k++) {
      if (!stereo) {
        const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * magScale
        track(0, k, m, first ? 0 : nearLevels(level[0], k) + m * SMOOTH_CENTER, first, hold)
        continue
      }
      const j = n - k
      const a = (re[k] + re[j]) * 0.5
      const bb = (im[k] - im[j]) * 0.5
      const cc = (im[k] + im[j]) * 0.5
      const d = (re[j] - re[k]) * 0.5
      const ml = Math.sqrt(a * a + bb * bb) * magScale
      const mr = Math.sqrt(d * d + cc * cc) * magScale
      for (const [c, m] of [
        [0, ml],
        [1, mr],
      ] as const) {
        const lv = level[c]
        const s = first
          ? 0
          : m * SMOOTH_CENTER +
            lv[k + 2] * SMOOTH_FAR +
            lv[k + 1] * SMOOTH_NEAR +
            lv[k - 1] * SMOOTH_NEAR +
            lv[k - 2] * SMOOTH_FAR
        track(c, k, m, s, first, hold)
      }
    }
    start += 2 * hop
  }
  return {
    left: floorPoints(held[0], n, p.noiseFloorPoints),
    right: stereo ? floorPoints(held[1], n, p.noiseFloorPoints) : null,
  }
}

const bad = (why: string) => new Error(`Bad Hiss Reduction preset: ${why}`)

// Fields before the graphs: noise floor adjust, a name field, FFT size, 32, precision, nine unused zeros,
// transition width, output (1 remove, 2 keep), reduce by, decay.
const HEAD_FIELDS = 18
const KEEP_ONLY_HISS = 2

/**
 * Reads a Cool Edit Hiss Reduction preset string: name, version 3, the settings before the graphs, the left and right
 * noise-floor graphs (each a count and x,y pairs), and the Get Noise Floor count.
 */
export function parseHissReductionPreset(text: string): { name: string; params: HissReductionSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3 || tokens[1].trim() !== '3') throw bad('not a Cool Edit preset string.')
  const fields = tokens.slice(2)
  const v = fields.map((t, i) => {
    const s = t.trim()
    if (i === 1) return 0
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw bad('every field must be a number.')
    return x
  })
  if (v.length < HEAD_FIELDS + 1) throw bad('wrong number of fields.')
  let i = HEAD_FIELDS
  const graph = (): HissFloorPoint[] => {
    const count = v[i]
    if (!Number.isInteger(count) || count < 2 || i + 1 + 2 * count > v.length) throw bad('bad noise-floor graph.')
    const pts: HissFloorPoint[] = []
    for (let k = 0; k < count; k++) pts.push({ x: v[i + 1 + 2 * k], y: v[i + 2 + 2 * k] })
    i += 1 + 2 * count
    return pts
  }
  const leftFloor = graph()
  const rightFloor = graph()
  if (i + 1 !== v.length) throw bad('wrong number of fields.')
  if (!(HISS_REDUCTION_FFT_SIZES as readonly number[]).includes(v[2])) throw bad('unknown FFT size.')
  return {
    name,
    params: clampHissReductionSettings({
      noiseFloorAdjustDb: v[0],
      fftSize: v[2],
      precisionFactor: v[4],
      transitionWidthDb: v[14],
      keepOnlyHiss: v[15] === KEEP_ONLY_HISS,
      reduceByDb: v[16],
      spectralDecayPercent: v[17],
      leftFloor,
      rightFloor,
      noiseFloorPoints: v[i],
    }),
  }
}
