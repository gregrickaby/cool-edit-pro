import type { Channels } from '../audio.ts'
import { DYNAMICS_GRAPH_MAX, curveAt, timeCoef, type DynamicsPoint } from './dynamics.ts'

/**
 * Envelope Follower, a multitrack effect: it follows the level of an analysis wave and applies it,
 * shaped by the graph, to a process wave. The graph runs 0..1000 on both axes, where 1000 is 0 dB and 10 units are
 * 1 dB, as in Dynamics Processing. `lowCutHz` and `highCutHz` band-limit the analysis only.
 */
export interface EnvelopeFollowerSettings {
  points: DynamicsPoint[]
  spline: boolean
  attackMs: number
  releaseMs: number
  /** Saved, never read by the effect. */
  auto: boolean
  jointChannels: boolean
  detector: 'peak' | 'rms'
  detectorAttackMs: number
  detectorReleaseMs: number
  lookaheadMs: number
  inputGainDb: number
  outputGainDb: number
  /** Saved, never read by the effect. */
  envelopeOnly: boolean
  lowCutHz: number
  highCutHz: number
}

export const envelopeFollowerDefaults: EnvelopeFollowerSettings = {
  points: [
    { x: 0, y: 0 },
    { x: DYNAMICS_GRAPH_MAX, y: DYNAMICS_GRAPH_MAX },
  ],
  spline: false,
  attackMs: 1,
  releaseMs: 500,
  auto: true,
  jointChannels: false,
  detector: 'peak',
  detectorAttackMs: 0.5,
  detectorReleaseMs: 300,
  lookaheadMs: 3,
  inputGainDb: 0,
  outputGainDb: 0,
  envelopeOnly: false,
  lowCutHz: 0,
  highCutHz: 24000,
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(Math.max(v, lo), hi) : lo)

/** The settings held to ranges the effect can run: graph points in 0..1000, times and cutoffs not negative. */
export function clampEnvelopeFollower(s: EnvelopeFollowerSettings): EnvelopeFollowerSettings {
  const point = (v: number) => Math.round(clamp(v, 0, DYNAMICS_GRAPH_MAX))
  return {
    ...s,
    points: s.points.map((p) => ({ x: point(p.x), y: point(p.y) })),
    attackMs: clamp(s.attackMs, 0, 5000),
    releaseMs: clamp(s.releaseMs, 0, 5000),
    detectorAttackMs: clamp(s.detectorAttackMs, 0, 5000),
    detectorReleaseMs: clamp(s.detectorReleaseMs, 0, 5000),
    lookaheadMs: clamp(s.lookaheadMs, 0, 1000),
    inputGainDb: clamp(s.inputGainDb, -100, 100),
    outputGainDb: clamp(s.outputGainDb, -100, 100),
    lowCutHz: clamp(s.lowCutHz, 0, 1e6),
    highCutHz: clamp(s.highCutHz, 0, 1e6),
  }
}

// ---------- IIR design ----------

/** One section of a cascade: b0..bTaps, a1..aTaps, and its input and output history. */
interface Section {
  b: Float64Array
  a: Float64Array
  x: Float64Array
  y: Float64Array
}

const binomial = (n: number, k: number): number => {
  let r = 1
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i
  return r
}

// x to a whole power by repeated squaring, as Cool Edit computes it.
function ipow(x: number, k: number): number {
  let r = 1
  let b = x
  while (k > 0) {
    if (k & 1) r = b * r
    k >>= 1
    if (k > 0) b = b * b
  }
  return r
}

// The bilinear transform s = (1 - z^-1) / (1 + z^-1) of b(s) / a(s), both of degree m, normalized by a0.
function bilinear(b: number[], a: number[], m: number): { b: Float64Array; a: Float64Array } {
  const mat: number[][] = Array.from({ length: m + 1 }, () => Array.from({ length: m + 1 }, () => 0))
  for (let c = 0; c <= m; c++) {
    for (let r = 0; r <= m; r++) {
      if (c === 0) mat[r][c] = 1
      else if (r === 0) mat[r][c] = binomial(m, c)
      else mat[r][c] = mat[r - 1][c] - mat[r][c - 1] - mat[r - 1][c - 1]
    }
  }
  const outB = new Float64Array(m + 1)
  const outA = new Float64Array(m + 1)
  for (let k = 0; k <= m; k++) {
    let sb = 0
    let sa = 0
    for (let i = 0; i <= m; i++) {
      sb += (b[i] ?? 0) * mat[i][k]
      sa += (a[i] ?? 0) * mat[i][k]
    }
    outB[k] = sb
    outA[k] = sa
  }
  const a0 = outA[0]
  const nb = new Float64Array(m + 1)
  const na = new Float64Array(m)
  for (let k = 0; k <= m; k++) nb[k] = outB[k] / a0
  for (let k = 1; k <= m; k++) na[k - 1] = outA[k] / a0
  return { b: nb, a: na }
}

/**
 * A Butterworth cascade: a low pass at `f1` (`bandPass` false) or a band pass from `f1` to `f2`, in cycles per sample.
 * Each section comes from one pole pair of the analog prototype, scaled and moved by the bilinear transform.
 */
function butterworth(f1: number, f2: number, bandPass: boolean, order: number): Section[] {
  const taps = bandPass ? 4 : 2
  if ((order >> 1) * (taps + 1) + 1 > 99) order = Math.trunc(200 / (taps + 1))
  const count = Math.max(1, (order + 1) >> 1)
  const w1 = Math.tan(Math.PI * f1)
  const sections: Section[] = []
  for (let k = 1; k <= count; k++) {
    let a: number[]
    if (order % 2 === 1 && k === (order + 1) / 2) a = [1, 1]
    else a = [1, -2 * Math.cos(((order - 1 + 2 * k) * Math.PI) / (2 * order)), 1]
    let m = a.length - 1
    let b: number[] = [1]
    if (!bandPass) {
      a = a.map((c, i) => c / ipow(w1, i))
    } else {
      const w2 = Math.tan(Math.PI * f2)
      const bw = w2 - w1
      const w0sq = w2 * w1
      const spread = (p: number[]) => {
        const out = Array.from({ length: 2 * m + 1 }, () => 0)
        for (let i = 0; i <= m; i++) {
          const scaled = ipow(bw, m - i) * (p[i] ?? 0)
          for (let j = 0; j <= i; j++) out[m + i - 2 * j] = ipow(w0sq, j) * scaled * binomial(i, j) + out[m + i - 2 * j]
        }
        return out
      }
      b = spread(b)
      a = spread(a)
      m *= 2
    }
    const d = bilinear(b, a, m)
    const b5 = new Float64Array(taps + 1)
    const a5 = new Float64Array(taps)
    b5.set(d.b.subarray(0, taps + 1))
    a5.set(d.a.subarray(0, taps))
    sections.push({ b: b5, a: a5, x: new Float64Array(taps + 1), y: new Float64Array(taps) })
  }
  return sections
}

// One float32 sample through every section of the cascade, each step rounded to float32 as Cool Edit stores it.
function filterSample(sections: Section[], input: number): number {
  let v = input
  for (const s of sections) {
    const taps = s.a.length
    s.x[0] = v
    let out = Math.fround(v * s.b[0])
    for (let i = 1; i <= taps; i++) out = Math.fround(s.b[i] * s.x[i] + out - s.a[i - 1] * s.y[i - 1])
    for (let i = taps; i > 1; i--) {
      s.x[i] = s.x[i - 1]
      s.y[i - 1] = s.y[i - 2]
    }
    s.x[1] = s.x[0]
    s.y[0] = out
    v = out
  }
  return v
}

// The 35 Hz gain smoother: the first biquad of a 6th-order Butterworth low pass, all in double.
function smootherSample(s: Section, input: number): number {
  s.x[0] = input
  let acc = 0
  for (let i = 0; i <= 2; i++) acc = s.b[i] * s.x[i] + acc
  for (let i = 0; i < 2; i++) acc -= s.a[i] * s.y[i]
  s.x[2] = s.x[1]
  s.x[1] = s.x[0]
  s.y[1] = s.y[0]
  s.y[0] = acc
  return acc
}

// ---------- Processing ----------

// Cool Edit works on 16-bit-scale floats.
const SCALE = 32768
const TABLE_SIZE = 8192
const TABLE_DB = 100
const FLOOR_DB = -100
const START_LEVEL_DB = -96
const PEAK_START_OFFSET_DB = 2.56
const RMS_OFFSET_DB = 89.08
const EPSILON = 1e-10
const SMOOTHER_HZ = 35
const BAND_SKIP_LOW_HZ = 20
const BAND_SKIP_HIGH_FRACTION = 0.49
const PEAK_WEIGHT = 0.05
const RMS_WEIGHT = 0.92

const dbToGain = (db: number) => Math.pow(10, db * 0.05)

/**
 * Runs Envelope Follower: the level of `analysis` (in dB, smoothed and shaped by the graph) scales `process`.
 * Both have the same channels and length, and the output has them too.
 */
export function applyEnvelopeFollower(
  analysis: Channels,
  process: Channels,
  settings: EnvelopeFollowerSettings,
  sampleRate: number,
): Channels {
  const s = settings
  const ch = analysis.length
  const n = analysis[0]?.length ?? 0
  const out: Float32Array[] = process.map(() => new Float32Array(n))
  if (n === 0) return out

  const la = Math.max(0, Math.trunc(sampleRate * s.lookaheadMs * 0.001))
  const detRelease = timeCoef(s.detectorReleaseMs, sampleRate)
  const detAttack = timeCoef(s.detectorAttackMs, sampleRate)
  const gainRelease = timeCoef(s.releaseMs, sampleRate)
  const gainAttack = timeCoef(s.attackMs, sampleRate)
  const inScale = Math.fround(dbToGain(s.inputGainDb))
  const outScale = Math.fround(dbToGain(s.outputGainDb) * inScale)
  const rms = s.detector === 'rms'
  const weight = rms ? RMS_WEIGHT : PEAK_WEIGHT

  let hi = s.highCutHz
  let lo = s.lowCutHz
  if (hi < lo) lo = hi - 100
  if (lo < 0) lo = 0
  if (hi < 0) hi = 0
  const f1 = Math.max(0, (lo / sampleRate) * 0.98)
  const f2 = Math.min((hi / sampleRate) * 1.0204081632653061, 0.4999)
  const useFilter = !(lo < BAND_SKIP_LOW_HZ && f2 > BAND_SKIP_HIGH_FRACTION)
  const filters = analysis.map(() => (f1 > 0 ? butterworth(f1, f2, true, 10) : butterworth(f2, 0, false, 8)))
  const smoothers = analysis.map(() => butterworth(SMOOTHER_HZ / sampleRate, 0, false, 6)[0])

  const table = new Float64Array(TABLE_SIZE)
  for (let i = 0; i < TABLE_SIZE; i++) {
    const d = i / TABLE_SIZE
    table[i] = dbToGain((curveAt(s, 1 - d) - DYNAMICS_GRAPH_MAX) * 0.1 + TABLE_DB * d)
  }
  const top = (curveAt(s, 1) - DYNAMICS_GRAPH_MAX) * 0.1
  const slope = top - (curveAt(s, 0.99) - DYNAMICS_GRAPH_MAX) * 0.1
  // The graph's gain at `level`; above 0 dB the last dB of the curve extends in a straight line, less `minus`.
  const gainAt = (level: number, minus: number) => {
    const idx = Math.trunc(level * -(TABLE_SIZE / TABLE_DB))
    if (idx < 0) return dbToGain(slope * level + top - minus)
    return table[Math.min(idx, TABLE_SIZE - 1)]
  }

  const total = n + la
  const ana: Float32Array[] = analysis.map((a, c) => {
    const v = new Float32Array(total)
    v.set(a.subarray(0, n))
    for (let i = 0; i < total; i++) v[i] = Math.fround(v[i] * SCALE)
    if (useFilter) for (let i = 0; i < total; i++) v[i] = filterSample(filters[c], v[i])
    return v
  })

  const first = Math.min(30, total)
  const levels = ana.map((v) => {
    let m = 0
    for (let i = 0; i < first; i++) m = Math.max(m, Math.abs(v[i]))
    if (rms) return 10 * Math.log10(m + EPSILON) - RMS_OFFSET_DB
    // Only the mono path adds the offset to the peak start level.
    return 20 * Math.log10((m + EPSILON) / SCALE) + (ch === 1 ? PEAK_START_OFFSET_DB : 0)
  })
  if (levels.length === 0) levels.push(START_LEVEL_DB)
  const env = ana.map(() => 0.5)
  const gains = ana.map(() => -1)
  const joint = s.jointChannels && ch === 2

  const detect = (c: number, sample: number) => {
    const x = c === 1 ? Math.fround(inScale * sample) : inScale * sample
    if (rms) {
      env[c] = env[c] * weight + x * x * (1 - weight)
      return 10 * Math.log10(env[c] + EPSILON) - RMS_OFFSET_DB
    }
    env[c] = env[c] * weight + Math.abs(x) * (1 - weight)
    return 20 * Math.log10((env[c] + EPSILON) / SCALE)
  }
  const follow = (c: number, level: number) => {
    const coef = level <= levels[c] ? detRelease : detAttack
    levels[c] = (1 - coef) * (level - levels[c]) + levels[c]
    if (levels[c] < FLOOR_DB) levels[c] = FLOOR_DB
  }
  const ride = (c: number, target: number) => {
    let coef = gainRelease
    if (gains[c] < 0) gains[c] = target
    else if (target < gains[c]) coef = gainAttack
    gains[c] = (1 - coef) * (target - gains[c]) + gains[c]
  }

  for (let t = 0; t < total; t++) {
    const p = t - la
    if (ch === 1 || !joint) {
      for (let c = 0; c < ch; c++) {
        follow(c, detect(c, ana[c][t]))
        ride(c, gainAt(levels[c], levels[0]))
      }
    } else {
      const l = detect(0, ana[0][t])
      const r = detect(1, ana[1][t])
      follow(0, Math.max(l, r))
      ride(0, gainAt(levels[0], levels[0]))
      gains[1] = gains[0]
    }
    for (let c = 0; c < ch; c++) {
      const g = smootherSample(smoothers[c], dbToGain(levels[c]) * outScale * gains[c])
      if (p >= 0) out[c][p] = Math.fround(g * Math.fround(process[c][p] * SCALE)) / SCALE
    }
  }
  return out
}

// ---------- Preset strings ----------

/** Cool Edit's 3 factory presets, as its preset strings. */
export const ENVELOPE_FOLLOWER_FACTORY_PRESETS: readonly string[] = [
  'Follow with +6dB boost,3,2,0,0,1000,1000,1,500,1,0,0,0.5,300,3,0,6,0,0,24000,0',
  'Squash and Follow,3,3,0,0,695,810,1000,806,1,500,1,0,0,0.5,300,3,0,6,0,0,24000,0',
  'Tight & Expanded,3,3,0,0,893,1000,1000,1000,1,250,1,0,0,0.5,300,3,0,0,0,0,24000,1',
]

const PRESET_FIELDS = 14

function presetNumber(token: string | undefined, what: string): number {
  const text = (token ?? '').trim()
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Envelope Follower preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Envelope Follower preset string: name, version, the graph points, then 14 fields. */
export function parseEnvelopeFollowerPreset(text: string): { name: string; params: EnvelopeFollowerSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].split('«').join(',').trim()
  if (!name || tokens.length < 3) throw new Error('Bad Envelope Follower preset: not a Cool Edit preset string.')
  presetNumber(tokens[1], 'the version')
  const count = presetNumber(tokens[2], 'the point count')
  if (!Number.isInteger(count) || count < 0 || tokens.length !== 3 + 2 * count + PRESET_FIELDS)
    throw new Error('Bad Envelope Follower preset: not a Cool Edit preset string.')
  const points: DynamicsPoint[] = []
  for (let k = 0; k < count; k++)
    points.push({ x: presetNumber(tokens[3 + 2 * k], 'a point'), y: presetNumber(tokens[4 + 2 * k], 'a point') })
  const f = tokens.slice(3 + 2 * count)
  const num = (i: number, what: string) => presetNumber(f[i], what)
  return {
    name,
    params: clampEnvelopeFollower({
      points,
      attackMs: num(0, 'the attack time'),
      releaseMs: num(1, 'the release time'),
      auto: num(2, 'Auto') !== 0,
      jointChannels: num(3, 'Joint Channels') !== 0,
      detector: num(4, 'the detector') !== 0 ? 'rms' : 'peak',
      detectorAttackMs: num(5, 'the detector attack time'),
      detectorReleaseMs: num(6, 'the detector release time'),
      lookaheadMs: num(7, 'the look-ahead time'),
      inputGainDb: num(8, 'the input gain'),
      outputGainDb: num(9, 'the output gain'),
      envelopeOnly: num(10, 'Create Envelope Only') !== 0,
      lowCutHz: num(11, 'the low cutoff'),
      highCutHz: num(12, 'the high cutoff'),
      spline: num(13, 'Splines') !== 0,
    }),
  }
}
