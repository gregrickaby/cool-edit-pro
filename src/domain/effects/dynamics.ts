import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** The graph runs 0 to 1000 on both axes. On x, 1000 is 0 dB and 0 is -100 dB, 10 units per dB. y is the output level the same way. */
export const DYNAMICS_GRAPH_MAX = 1000

/** One control point of the graph, in graph units. Both are whole numbers from 0 to 1000. */
export interface DynamicsPoint {
  x: number
  y: number
}

/**
 * Settings of Dynamics Processing, in Cool Edit's units: graph points, times in ms, gains in dB, cutoffs in Hz.
 * Mono and stereo files are supported. Joint Channels only has an effect on two channels.
 */
export interface DynamicsSettings {
  /** The transfer curve: level in against level out. Sorted by x, at least two. */
  points: DynamicsPoint[]
  /** Splines: a smooth curve that doesn't pass through the control points, instead of straight lines. */
  spline: boolean
  /** Gain processor: how fast the gain falls when the level rises. */
  attackMs: number
  /** Gain processor: how fast the gain rises when the level falls. */
  releaseMs: number
  /** Auto is stored in presets, but the run doesn't read it. */
  auto: boolean
  /** Joint Channels: one level and one gain for both channels, from the louder of the two. */
  jointChannels: boolean
  detector: 'rms' | 'peak'
  detectorAttackMs: number
  detectorReleaseMs: number
  /** The audio is delayed by this much against the detector. 0 to 30. */
  lookaheadMs: number
  /** Level detector input gain. It also scales the audio. */
  inputGainDb: number
  /** Gain processor output gain. */
  outputGainDb: number
  /** Create Envelope Only: writes the detector level times the gain as a positive signal, not audio. */
  envelopeOnly: boolean
  /** Band limiting: only the band between these cutoffs is compressed. Off when low is under 20 Hz and high is above 0.49 of the sample rate. */
  lowCutHz: number
  highCutHz: number
  /** Noise Gating: the gain attack and release swap, and with look-ahead the level is low-passed. */
  noiseGate: boolean
}

/** Cool Edit's defaults: a 2:1 curve above -20 dB, 24 / 100 ms gain times, RMS 0.5 / 300 ms, 3 ms look-ahead, full range. */
export const dynamicsDefaults: DynamicsSettings = {
  points: [
    { x: 0, y: 0 },
    { x: 800, y: 800 },
    { x: 1000, y: 900 },
  ],
  spline: false,
  attackMs: 24,
  releaseMs: 100,
  auto: true,
  jointChannels: false,
  detector: 'rms',
  detectorAttackMs: 0.5,
  detectorReleaseMs: 300,
  lookaheadMs: 3,
  inputGainDb: 0,
  outputGainDb: 0,
  envelopeOnly: false,
  lowCutHz: 0,
  highCutHz: 24000,
  noiseGate: false,
}

// Cool Edit's effect code reads 16-bit-scale floats, so levels are measured against 32768.
const SCALE = 32768
const RMS_SMOOTH = 0.92
const PEAK_SMOOTH = 0.05
const RMS_REF_DB = 89.08
const EPS = 1e-10
const LEVEL_FLOOR_DB = -200
const TABLE_SIZE = 8192
const TABLE_DB = 100
const GAIN_DB_STEP = 0.05
const MAX_FIR_HALF = 256
const DEFAULT_FIR_HALF = 160
const BAND_SKIP_LOW_HZ = 20
const BAND_SKIP_HIGH_FRACTION = 0.49
const FIRST_LEVEL_FRAMES = 30
const ENVELOPE_PEAK = 32767

const UNITS_PER_DB = DYNAMICS_GRAPH_MAX / TABLE_DB

/** The graph x or y of a level in dB (0 dB or below). Both axes use the same scale. */
const dbToGraph = (db: number): number => DYNAMICS_GRAPH_MAX + db * UNITS_PER_DB

/** The level in dB of a graph x or y. */
export const graphToDb = (v: number): number => (v - DYNAMICS_GRAPH_MAX) / UNITS_PER_DB

const clampGraph = (v: number) => Math.min(DYNAMICS_GRAPH_MAX, Math.max(0, Math.round(v)))

/**
 * The graph for one knee: `ratio`:1 above `thresholdDb` and 1:1 below, from -100 dB to 0 dB in.
 * It is (0, 0), the knee, and the output at 0 dB in, rounded to whole graph units. A knee at either end drops out.
 */
export function kneePoints(thresholdDb: number, ratio: number): DynamicsPoint[] {
  const knee = clampGraph(dbToGraph(thresholdDb))
  const outAtZeroDb = thresholdDb < 0 ? thresholdDb - thresholdDb / ratio : 0
  const points = [{ x: 0, y: 0 }]
  if (knee > 0 && knee < DYNAMICS_GRAPH_MAX) points.push({ x: knee, y: knee })
  points.push({ x: DYNAMICS_GRAPH_MAX, y: clampGraph(dbToGraph(outAtZeroDb)) })
  return points
}

/**
 * The threshold in dB and the ratio of a graph of the shape `kneePoints` makes, or null for any other shape.
 * The ratio is Infinity when the output stops rising above the knee.
 */
export function kneeOf(points: readonly DynamicsPoint[]): { thresholdDb: number; ratio: number } | null {
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || first.x !== 0 || first.y !== 0 || last.x !== DYNAMICS_GRAPH_MAX) return null
  if (points.length === 2) return last.y === DYNAMICS_GRAPH_MAX ? { thresholdDb: 0, ratio: 1 } : null
  const knee = points[1]
  if (points.length !== 3 || knee.x !== knee.y) return null
  const rise = last.y - knee.y
  return { thresholdDb: graphToDb(knee.x), ratio: rise > 0 ? (DYNAMICS_GRAPH_MAX - knee.x) / rise : Infinity }
}

/** The coefficient of a one-pole smoother that reaches 99% of a step after `ms` at `sampleRate`. 0 for no time at all. */
export function timeCoef(ms: number, sampleRate: number): number {
  const samples = ms * sampleRate * 0.001
  return samples > 0 ? Math.pow(0.01, 1 / samples) : 0
}

// The graph's y at a fraction 0..1 of its x range. The query lands on x = 999 times the fraction.
const QUERY_SPAN = DYNAMICS_GRAPH_MAX - 1
/** The graph's y (0 to 1000) at a fraction 0 to 1 of its x range, as Cool Edit's host evaluates it. */
export const curveAt = (s: Pick<DynamicsSettings, 'points' | 'spline'>, fraction: number): number =>
  valueAtX(s, QUERY_SPAN * fraction)

/**
 * The curve at a level in dB (0 down to -100): output level in dB from the graph, which is y on the same 10 units per dB axis.
 * Because the query lands on x = 999 times the fraction, 0 dB in reads graph x = 999, not 1000.
 */
export function curveOutputDb(s: Pick<DynamicsSettings, 'points' | 'spline'>, inputDb: number): number {
  const y = curveAt(s, 1 + inputDb / TABLE_DB)
  return (y - DYNAMICS_GRAPH_MAX) / 10
}

// 8192 linear gains for the levels 0 to just above -100 dB. Entry i is the gain at -100 * i / 8192 dB.
function gainTable(s: DynamicsSettings): Float64Array {
  const table = new Float64Array(TABLE_SIZE)
  for (let i = 0; i < TABLE_SIZE; i++) {
    const d = i / TABLE_SIZE
    const gainDb = (curveAt(s, 1 - d) - DYNAMICS_GRAPH_MAX) / 10 + TABLE_DB * d
    table[i] = Math.pow(10, gainDb * GAIN_DB_STEP)
  }
  return table
}

interface Band {
  halfLength: number
  low: number
  high: number
}

/** The FIR half length and the cutoffs (in cycles per sample) of the band filter, or null when band limiting is off. */
export function bandOf(sampleRate: number, lowHz: number, highHz: number): Band | null {
  const nyquist = sampleRate / 2
  let low = Math.min(Math.max(lowHz, 0), nyquist)
  let high = Math.min(Math.max(highHz, 0), nyquist)
  if (high < low) [low, high] = [high, low]
  let half = DEFAULT_FIR_HALF
  if ((low < 2 && high < 2) || (low >= nyquist && high >= nyquist)) {
    low = 0
    high = nyquist
    if (high >= 40) half = Math.min(Math.trunc((1.5 * sampleRate) / high), MAX_FIR_HALF)
  } else if (low >= 40) {
    half = Math.min(Math.trunc((1.5 * sampleRate) / low), MAX_FIR_HALF)
  } else if (high >= 40) {
    half = Math.min(Math.trunc((1.5 * sampleRate) / high), MAX_FIR_HALF)
  }
  const highFraction = high / sampleRate
  if (low < BAND_SKIP_LOW_HZ && highFraction > BAND_SKIP_HIGH_FRACTION) return null
  return { halfLength: half, low: low < BAND_SKIP_LOW_HZ ? 0 : low / sampleRate, high: highFraction }
}

// A Blackman-windowed sinc low-pass of `size + 1` taps with cutoff `fc` in cycles per sample, rounded to float32.
function sincKernel(size: number, fc: number): Float32Array {
  const half = size / 2
  const fc2 = 2 * fc
  const taps = new Float32Array(size + 1)
  for (let i = 0; i <= size; i++) {
    const n = i - half
    const a = Math.PI * n * fc2
    const sinc = a === 0 ? 1 : Math.sin(a) / a
    const w = 0.42 + 0.5 * Math.cos((Math.PI * n) / half) + 0.08 * Math.cos((2 * Math.PI * n) / half)
    taps[i] = w * sinc * fc2
  }
  return taps
}

/** The band-pass FIR: a low-pass at the high cutoff minus one at the low cutoff. It has `2 * halfLength + 1` taps. */
export function bandKernel(band: Band): Float32Array {
  const size = 2 * band.halfLength
  const kernel = sincKernel(size, band.high)
  if (band.low !== 0) {
    const low = sincKernel(size, band.low)
    for (let i = 0; i < size; i++) kernel[i] = kernel[i] - low[i]
  }
  return kernel
}

// Convolves with taps 1 to size - 1 of the kernel, centred on the sample. Samples outside the signal are 0.
function bandFilter(x: Float32Array, kernel: Float32Array): Float32Array {
  const size = kernel.length - 1
  const half = size / 2
  const n = x.length
  const out = new Float32Array(n)
  for (let j = 0; j < n; j++) {
    const from = Math.max(1, half - j)
    const to = Math.min(size - 1, n - 1 - j + half)
    let acc = 0
    for (let m = from; m <= to; m++) acc += kernel[m] * x[j + m - half]
    out[j] = acc
  }
  return out
}

// The first biquad of Cool Edit's 6th-order Butterworth low-pass (damping sin 15 degrees), in direct form.
class GateSmoother {
  readonly #b: [number, number, number]
  readonly #a: [number, number]
  #x1 = 0
  #x2 = 0
  #y1 = 0
  #y2 = 0

  constructor(cutoffHz: number, sampleRate: number) {
    const zeta = Math.sin(Math.PI / 12)
    const w = Math.tan((Math.PI * cutoffHz) / sampleRate)
    const d = 1 + 2 * zeta * w + w * w
    this.#b = [(w * w) / d, (2 * w * w) / d, (w * w) / d]
    this.#a = [(2 * (w * w - 1)) / d, (1 - 2 * zeta * w + w * w) / d]
  }

  next(x: number): number {
    const y =
      this.#b[0] * x + this.#b[1] * this.#x1 + this.#b[2] * this.#x2 - this.#a[0] * this.#y1 - this.#a[1] * this.#y2
    this.#x2 = this.#x1
    this.#x1 = x
    this.#y2 = this.#y1
    this.#y1 = y
    return y
  }
}

/**
 * Dynamics Processing on one or two channels, in place, as Cool Edit Pro 2.1 does (`sampleRate` in Hz).
 * A level detector (RMS or peak, on a 16-bit scale) feeds attack and release smoothing on the dB level, the graph's
 * curve gives the gain, and attack and release smoothing on the linear gain follow. The audio is delayed by the
 * look-ahead. With band limiting only the band is compressed and the rest passes untouched.
 * The detector and the band filter read `tail`, the frames after the channels in the file, past their end, as Cool
 * Edit does; samples past the tail are silence. Nothing before the channels is read.
 */
export function dynamicsChannels(
  data: Channels,
  sampleRate: number,
  params: DynamicsSettings,
  tail?: Channels,
): Channels {
  const count = data.length
  const n = data[0]?.length ?? 0
  if (count === 0 || n === 0) return data
  const s = { ...dynamicsDefaults, ...params }
  const look = Math.max(0, Math.trunc(sampleRate * s.lookaheadMs * 0.001))
  const total = n + look
  const rms = s.detector === 'rms'
  const smooth = rms ? RMS_SMOOTH : PEAK_SMOOTH
  const joint = s.jointChannels && count === 2

  const table = gainTable(s)
  const above = curveOutputDb(s, 0)
  const aboveSlope = above - curveOutputDb(s, -1)

  const detectorRelease = timeCoef(s.detectorReleaseMs, sampleRate)
  const detectorAttack = timeCoef(s.detectorAttackMs, sampleRate)
  let gainRelease = timeCoef(s.releaseMs, sampleRate)
  let gainAttack = timeCoef(s.attackMs, sampleRate)
  if (s.noiseGate) [gainRelease, gainAttack] = [gainAttack, gainRelease]
  const inputGain = Math.fround(Math.pow(10, s.inputGainDb * GAIN_DB_STEP))
  const outputScale = Math.fround(Math.pow(10, s.outputGainDb * GAIN_DB_STEP) * inputGain)

  const band = bandOf(sampleRate, s.lowCutHz, s.highCutHz)
  const kernel = band ? bandKernel(band) : null
  const read = total + (band?.halfLength ?? 0)
  const dry = data.map((channel, c) => {
    const x = new Float32Array(read)
    for (let i = 0; i < n; i++) x[i] = channel[i] * SCALE
    const after = tail?.[c] ?? []
    for (let i = 0; i < Math.min(after.length, read - n); i++) x[n + i] = after[i] * SCALE
    return x
  })
  const side = dry.map((x) => (kernel ? bandFilter(x, kernel) : x).subarray(0, total))

  // The level starts from the peak of the first 30 samples: read as 10*log10 of the amplitude for RMS.
  const lvl = side.map((x) => {
    let m = 0
    for (let i = 0; i < Math.min(FIRST_LEVEL_FRAMES, total); i++) m = Math.max(m, Math.abs(x[i]))
    return rms ? 10 * Math.log10(m + EPS) - RMS_REF_DB : 20 * Math.log10((m + EPS) / SCALE)
  })
  const env = new Float64Array(count).fill(0.5)
  const g = new Float64Array(count).fill(1)
  const level = new Float64Array(count)
  const gains = side.map(() => new Float32Array(total))
  const levels = s.envelopeOnly ? side.map(() => new Float64Array(total)) : []
  const gate =
    s.noiseGate && s.lookaheadMs > 0 ? side.map(() => new GateSmoother(1000 / s.lookaheadMs, sampleRate)) : []

  for (let t = 0; t < total; t++) {
    for (let c = 0; c < count; c++) {
      const x = inputGain * side[c][t]
      if (rms) {
        env[c] = env[c] * smooth + x * x * (1 - smooth)
        level[c] = 10 * Math.log10(env[c] + EPS) - RMS_REF_DB
      } else {
        env[c] = env[c] * smooth + Math.abs(x) * (1 - smooth)
        level[c] = 20 * Math.log10((env[c] + EPS) / SCALE)
      }
    }
    if (joint && level[0] <= level[1]) level[0] = level[1]
    for (let c = 0; c < count; c++) {
      if (joint && c === 1) {
        gains[1][t] = gains[0][t]
        continue
      }
      lvl[c] += (1 - (level[c] <= lvl[c] ? detectorRelease : detectorAttack)) * (level[c] - lvl[c])
      if (gate.length > 0) lvl[c] = gate[c].next(lvl[c])
      if (lvl[c] < LEVEL_FLOOR_DB) lvl[c] = LEVEL_FLOOR_DB
      const position = lvl[c] * -(TABLE_SIZE / TABLE_DB)
      let index = Math.trunc(position)
      let target: number
      if (index < 0) {
        // Above 0 dB the curve continues in a straight line. The right channel subtracts the left channel's level here.
        const reference = c === 1 ? lvl[0] : lvl[c]
        target = Math.pow(10, (aboveSlope * lvl[c] + above - reference) * GAIN_DB_STEP)
      } else {
        index = Math.min(index, TABLE_SIZE - 2)
        const frac = position - index
        target = (1 - frac) * table[index] + frac * table[index + 1]
      }
      const coef = g[c] <= target ? gainRelease : gainAttack
      g[c] = Math.fround((1 - coef) * (target - g[c]) + g[c])
      gains[c][t] = g[c]
      if (levels.length > 0) levels[c][t] = lvl[c]
    }
  }

  for (let c = 0; c < count; c++) {
    const out = data[c]
    for (let u = 0; u < n; u++) {
      const gain = gains[c][u + look]
      if (s.envelopeOnly) {
        out[u] = (Math.pow(10, levels[c][u + look] * GAIN_DB_STEP) * outputScale * gain * ENVELOPE_PEAK) / SCALE
      } else if (kernel) {
        const b = side[c][u]
        out[u] = (Math.fround(gain * b * outputScale) + (dry[c][u] - b)) / SCALE
      } else {
        out[u] = Math.fround(gain * dry[c][u] * outputScale) / SCALE
      }
    }
  }
  return data
}

// ---------- Preset strings ----------

const PRESET_VERSION_TOKENS = 3
const PRESET_FIELDS = 15
// Cool Edit stores a comma inside a name as this character.
const NAME_COMMA = '«'

function presetNumber(token: string, what: string): number {
  const text = token.trim()
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Dynamics preset: ${what} must be a number.`)
  return v
}

/**
 * Reads a Cool Edit Dynamics Processing preset string: the name, a version, the point count and the points, then up to
 * 15 fields in the order gain attack, gain release, Auto, Joint Channels, RMS, detector attack, detector release,
 * look-ahead, input gain, output gain, Create Envelope Only, low cut, high cut, Splines and Noise Gating.
 * Older presets stop early, and the fields they leave out keep Cool Edit's defaults.
 */
export function parseDynamicsPreset(text: string): { name: string; params: DynamicsSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].split(NAME_COMMA).join(',').trim()
  if (!name || tokens.length < PRESET_VERSION_TOKENS)
    throw new Error('Bad Dynamics preset: not a Cool Edit preset string.')
  const version = presetNumber(tokens[1], 'the version')
  if (!Number.isInteger(version)) throw new Error('Bad Dynamics preset: the version must be a whole number.')
  const pointCount = presetNumber(tokens[2], 'the point count')
  if (!Number.isInteger(pointCount) || pointCount < 2)
    throw new Error('Bad Dynamics preset: the point count must be a whole number of at least 2.')
  const fieldStart = PRESET_VERSION_TOKENS + 2 * pointCount
  if (tokens.length < fieldStart || tokens.length - fieldStart > PRESET_FIELDS)
    throw new Error('Bad Dynamics preset: the number of fields is wrong.')
  const points: DynamicsPoint[] = []
  for (let i = 0; i < pointCount; i++) {
    const x = presetNumber(tokens[PRESET_VERSION_TOKENS + 2 * i], 'a point')
    const y = presetNumber(tokens[PRESET_VERSION_TOKENS + 2 * i + 1], 'a point')
    const whole = (v: number) => Number.isInteger(v) && v >= 0 && v <= DYNAMICS_GRAPH_MAX
    if (!whole(x) || !whole(y)) throw new Error('Bad Dynamics preset: points must be whole numbers from 0 to 1000.')
    if (i > 0 && x < points[i - 1].x) throw new Error('Bad Dynamics preset: points are out of order.')
    points.push({ x, y })
  }
  const v = tokens.slice(fieldStart).map((token, i) => presetNumber(token, `field ${i + 1}`))
  const d = dynamicsDefaults
  const at = (i: number, fallback: number) => v[i] ?? fallback
  const flag = (i: number, fallback: boolean) => (i < v.length ? v[i] !== 0 : fallback)
  return {
    name,
    params: {
      points,
      spline: flag(13, d.spline),
      attackMs: at(0, d.attackMs),
      releaseMs: at(1, d.releaseMs),
      auto: flag(2, d.auto),
      jointChannels: flag(3, d.jointChannels),
      detector: flag(4, d.detector === 'rms') ? 'rms' : 'peak',
      detectorAttackMs: at(5, d.detectorAttackMs),
      detectorReleaseMs: at(6, d.detectorReleaseMs),
      lookaheadMs: at(7, d.lookaheadMs),
      inputGainDb: at(8, d.inputGainDb),
      outputGainDb: at(9, d.outputGainDb),
      envelopeOnly: flag(10, d.envelopeOnly),
      lowCutHz: at(11, d.lowCutHz),
      highCutHz: at(12, d.highCutHz),
      noiseGate: flag(14, d.noiseGate),
    },
  }
}

/** Cool Edit's 33 factory Dynamics Processing presets as preset strings. A comma in a name is stored as U+00AB. */
export const DYNAMICS_FACTORY_PRESETS: readonly string[] = [
  'VocalComp« -24« +12dB« Fast,3,4,0,0,62,0,760,880,1000,924,1,250,1,0,1,0.5,300,3,0,0,0,0,24000,0,0',
  'Noise Gate @ 10dB,3,4,0,0,804,43,900,900,1000,1000,1,500,1,0,1',
  'Noise Gate @ 20dB,3,4,0,0,692,37,800,800,1000,1000,1,500,1,0,1',
  'RadioLimit« FastRelease« Boost,3,3,0,180,700,880,1000,895,50,1,1,0,1,0.5,300,3,0,0,0,0,24000,0,0',
  '3:1« -18« +3dB« Drums,3,3,0,0,820,820,1000,880,31,75,1,0,1,0.5,300,3,0,3,0,0,24000,0,0',
  'VocalLimit« -26thresh« +16dB,3,3,0,160,740,900,1000,900,1,1000,1,0,1,0.5,300,3,0,0,0,0,24000,0,0',
  'Heavy Master Limit« -18 thresh,3,3,0,60,820,880,1000,880,29,54,1,1,1,0.5,300,3,0,2,0,0,24000,0,0',
  '3:1 Expander < 10dB,3,4,0,0,612,40,900,900,1000,1000,1,500,1,0,1',
  'VocalComp« 8:1« -24« FastAttack,3,3,0,80,760,840,1000,870,1,50,1,0,1,0.5,300,3,0,0,0,0,24000,0,0',
  'Gate That Compressor! (-50 Thresh),3,5,0,0,501,0,543,604,760,956,1000,1000,1,250,1,0,1,0.5,300,3,0,0,0,0,24000',
  'RealAudio® Compander,3,5,0,0,281,0,600,640,910,913,1000,937,0,40,1,0,0',
  'De-Esser Medium,3,3,0,0,700,700,1000,850,1,400,1,0,0,1,300,2,0,0,0,4000,12000,0',
  'De-Esser Light,3,3,0,0,760,760,1000,920,1,400,1,0,0,1,300,2,0,0,0,4000,12000,0',
  'De-Esser Hard,3,3,0,0,650,650,1000,767,1,400,1,0,0,1,300,2,0,0,0,4000,12000,0',
  'De-Esser (High S),3,3,0,0,700,700,1000,820,1,400,1,0,0,1,300,2,0,0,0,5500,14000,0',
  'Classic SoftKnee,3,6,0,0,26,0,600,717,760,824,900,880,1000,900,10,250,1,1,1,0.5,300,3,0,0,0,0,24000,0,0',
  'ElecGuitGate,3,5,0,0,507,0,543,528,760,880,1000,924,1,250,1,0,1,0.5,300,3,0,0,0,0,24000,0',
  'Drum Machine Limiter,3,4,0,0,58,0,820,960,1000,993,10,250,1,0,1,0.5,300,3,0,0,0,0,24000,0,0',
  'NoisyHotGuitar,3,5,0,0,653,0,710,796,800,940,1000,977,2,750,1,1,1,0.5,500,7,0,-2,0,0,24000,0',
  'SharpAttackBass,3,3,0,536,820,810,1000,990,15,54,1,0,1,1,300,3,0,2,0,0,24000,0',
  'uber-punch 1,3,3,0,0,800,1000,1000,900,50,300,1,1,1,0.5,50,3,0,-7,0,0,24000,1',
  'limit hard -3 dB,3,3,0,0,970,970,1000,970,5,15,1,1,1,0.5,300,3,0,0,0,0,24000,0',
  'limit hard -6 dB,3,3,0,0,940,940,1000,940,5,15,1,1,1,0.5,300,3,0,0,0,0,24000,0',
  'limit hard -9 dB,3,3,0,0,910,910,1000,910,5,15,1,1,1,0.5,300,3,0,0,0,0,24000,0',
  'limit hard -12 dB,3,3,0,0,880,880,1000,880,5,15,1,1,1,0.5,300,3,0,0,0,0,24000,0',
  'limit soft -6 dB w/boost,3,3,0,0,940,940,1000,940,5,15,1,1,1,0.5,300,3,0,4,0,0,24000,1',
  'limit soft -12 dB w/boost,3,3,0,0,880,880,1000,880,5,15,1,1,1,0.5,300,3,0,8,0,0,24000,1',
  'limit soft -18 dB w/boost,3,3,0,0,820,820,1000,820,5,15,1,1,1,0.5,300,3,0,12,0,0,24000,1',
  'limit soft -24 dB w/boost,3,3,0,0,760,760,1000,760,5,15,1,1,1,0.5,300,3,0,16,0,0,24000,1',
  'ThumpBass Comp,3,3,0,60,800,860,1000,940,20,50,1,0,1,0.5,300,3,0,2,0,0,24000,0',
  'PowerDrums,3,3,0,0,820,820,1000,820,30,15,1,1,1,0.5,300,3,0,12,0,0,24000,1,0',
  '2:1« -20« Fast Drums,3,3,0,0,800,800,1000,900,24,100,1,0,1,0.5,300,3,0,6,0,0,24000,0,0',
  '4:1« -24« Very Fast Attack,3,3,0,0,760,760,1000,820,1,500,1,0,1,0.5,300,3,0,6,0,0,24000,0,0',
]
