// Generate > Noise in Cool Edit's units: samples are made on the 16-bit scale and divided by 32768 at the end.

export type NoiseColor = 'brown' | 'pink' | 'white'

/** Spatial delays the left and right sources against each other; Inverse makes the right 255 minus the left. */
export type NoiseStyle = 'spatial' | 'independent' | 'mono' | 'inverse'

export interface NoiseSettings {
  color: NoiseColor
  style: NoiseStyle
  intensity: number
  durationSeconds: number
  spatialDelayUs: number
}

export const noiseDefaults: NoiseSettings = {
  color: 'brown',
  style: 'spatial',
  intensity: 12,
  durationSeconds: 10,
  spatialDelayUs: 500,
}

/**
 * The two tick counts Cool Edit seeds from: `rand` goes to srand (as a 16-bit signed value), and `lcg`
 * seeds its own generator. In Cool Edit both come from a timer at the start of a run.
 */
export interface NoiseSeed {
  rand: number
  lcg: number
}

const SCALE = 32768
const INTENSITY_MIN = 1
const INTENSITY_MAX = 1000
const LCG_MULTIPLIER = 524309
const LCG_MASK = 0x1fffff
const LCG_RANGE = 0x200000
const LCG_SEED_MOD = 0x649db
const LAG_LONG = 55
const LAG_NEAR = 1
const LAG_FAR = 32
const LAG_MOD = 10000
const WHITE_TERMS = 3
const WHITE_CENTER = Math.sqrt(9)
const WHITE_GAIN = (WHITE_CENTER + WHITE_CENTER) / (LAG_MOD * 3)
const BROWN_START = 128
const BROWN_LIMIT = 25600
const BROWN_STEP = 21.333333333333332
const WHITE_PER_INTENSITY = 2.5
const WHITE_MAX = 50
const WHITE_UNIT = 256
const PINK_RANGE = 65534
const PINK_MAX_STAGES = 16
const PINK_SOURCES = 6
const RING = 44
const MAX_DELAY = 42
const INVERSE_TOP = 255

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The settings held to the dialog's limits: intensity 1 or more (capped at 1000 here), times not negative. */
export function clampNoise(p: NoiseSettings): NoiseSettings {
  return {
    ...p,
    intensity: clamp(p.intensity, INTENSITY_MIN, INTENSITY_MAX),
    durationSeconds: Math.max(0, p.durationSeconds),
    spatialDelayUs: Math.max(0, p.spatialDelayUs),
  }
}

/** The number of frames a run makes: rate times duration, truncated. */
export function noiseFrames(durationSeconds: number, sampleRate: number): number {
  return Math.max(0, Math.trunc(sampleRate * durationSeconds))
}

/** The classic 15-bit rand() LCG (214013, 2531011). */
class Lcg15Random {
  private state: number

  constructor(seed: number) {
    this.state = seed >>> 0
  }

  next(): number {
    this.state = (Math.imul(this.state, 214013) + 2531011) >>> 0
    return (this.state >>> 16) & 0x7fff
  }
}

/** Cool Edit's 21-bit LCG, scaled to 0..range, rounding half away from zero. */
class ScaledLcg {
  private state: number

  constructor(seed: number) {
    this.state = (seed >>> 0) % LCG_SEED_MOD
  }

  next(range: number): number {
    this.state = (Math.imul(this.state, LCG_MULTIPLIER) + 1) & LCG_MASK
    return Math.floor((this.state * range + LCG_RANGE / 2) / LCG_RANGE)
  }
}

/** An additive lagged Fibonacci generator (55 entries, lags 1 and 32) modulo 10256, filled from the LCG. */
class LaggedFibonacci {
  private readonly table: Int16Array
  private index = 0

  constructor(lcg: ScaledLcg) {
    this.table = new Int16Array(LAG_LONG)
    for (let i = 0; i < LAG_LONG; i++) this.table[i] = lcg.next(LAG_MOD)
  }

  next(): number {
    this.index = (this.index + 1) % LAG_LONG
    const a = this.table[(this.index + LAG_LONG - LAG_NEAR) % LAG_LONG] ?? 0
    const b = this.table[(this.index + LAG_LONG - LAG_FAR) % LAG_LONG] ?? 0
    const v = (a + b) % LAG_MOD
    this.table[this.index] = v
    return v
  }
}

/** Pink noise as the sum of stages, where stage i is redrawn each time bit i of a counter flips. */
interface PinkSource {
  stages: number
  size: number
  counter: number
  step: number
  sum: number
  values: Int32Array
}

function pinkSource(samplesPerStage: number, rand: Lcg15Random): PinkSource {
  if (samplesPerStage < 4) throw new Error('Bad Noise settings: pink needs 4 or more samples per stage')
  const stages = Math.min(PINK_MAX_STAGES, 31 - Math.clz32(samplesPerStage))
  const size = 1 << stages
  const counter = (rand.next() % (size - 2)) + 1
  const step = Math.trunc(PINK_RANGE / stages)
  const values = new Int32Array(stages).fill(step >> 1)
  return { stages, size, counter, step, sum: 0, values }
}

function nextPink(s: PinkSource, lcg: ScaledLcg): number {
  const old = s.counter
  s.counter = old + 1 >= s.size ? 0 : old + 1
  const flipped = s.counter ^ old
  for (let i = 0; i < s.stages; i++) {
    if ((flipped & (1 << i)) === 0) continue
    const v = lcg.next(s.step)
    s.sum += v - (s.values[i] ?? 0)
    s.values[i] = v
  }
  return s.sum
}

type Draw = (source: number) => number

function makeDraw(p: NoiseSettings, sampleRate: number, seed: NoiseSeed): Draw {
  const rand = new Lcg15Random((seed.rand << 16) >> 16)
  const lcg = new ScaledLcg(seed.lcg)
  const fib = new LaggedFibonacci(lcg)
  const white = (amp: number) => {
    let sum = 0
    for (let i = 0; i < WHITE_TERMS; i++) sum += fib.next()
    return (WHITE_GAIN * sum - WHITE_CENTER) * amp
  }
  if (p.color === 'brown') {
    const amp = p.intensity * BROWN_STEP
    const leak = 1 / (p.intensity * SCALE)
    const level = [BROWN_START, BROWN_START, BROWN_START]
    return (k) => {
      const s = level[k] ?? 0
      let y: number
      do y = white(amp) + -s * leak * amp + s
      while (y < -BROWN_LIMIT || y > BROWN_LIMIT)
      level[k] = y
      return y
    }
  }
  if (p.color === 'pink') {
    const perStage = Math.trunc(sampleRate / p.intensity)
    const sources: PinkSource[] = []
    for (let k = 0; k < PINK_SOURCES; k++) sources.push(pinkSource(perStage, rand))
    return (k) => {
      const s = sources[k]
      return s ? nextPink(s, lcg) : 0
    }
  }
  const amp = Math.min(p.intensity * WHITE_PER_INTENSITY, WHITE_MAX) * WHITE_UNIT
  return () => white(amp)
}

/**
 * Generates `noiseFrames(durationSeconds, sampleRate)` frames of noise, as Noise writes them from the start of
 * the selection. A mono file gets the left channel of the chosen style. Pink noise throws when the sample rate over
 * the intensity is under 4, where Cool Edit divides by zero.
 */
export function generateNoise(p: NoiseSettings, channels: 1 | 2, sampleRate: number, seed: NoiseSeed): Float32Array[] {
  const frames = noiseFrames(p.durationSeconds, sampleRate)
  const draw = makeDraw(p, sampleRate, seed)
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  const delay = Math.min(MAX_DELAY, Math.trunc(sampleRate * p.spatialDelayUs * 1e-6))
  const offset = RING - 1 - delay
  const direct = Math.max(0, 1 - p.spatialDelayUs * 0.001)
  const cross = Math.min(0.7, p.spatialDelayUs * 0.00125)
  const ringA = new Float64Array(RING).fill(BROWN_START)
  const ringB = new Float64Array(RING).fill(BROWN_START)
  let index = 0
  for (let i = 0; i < frames; i++) {
    let l: number
    let r: number
    if (p.style === 'spatial') {
      const a = draw(0)
      const b = draw(1)
      const c = draw(2)
      ringA[index] = a
      ringB[index] = b
      index = index + 1 >= RING ? 0 : index + 1
      const j = (offset + index) % RING
      const shared = c * direct
      l = ((ringA[j] ?? 0) + b) * cross + shared
      r = ((ringB[j] ?? 0) + a) * cross + shared
    } else if (p.style === 'independent') {
      l = draw(0)
      r = draw(2)
    } else if (p.style === 'mono') {
      l = draw(0)
      r = l
    } else {
      l = draw(0)
      r = INVERSE_TOP - l
    }
    left[i] = Math.fround(l) / SCALE
    right[i] = Math.fround(r) / SCALE
  }
  return channels === 1 ? [left] : [left, right]
}
