// The psychoacoustic model of the MPEG-1 Layer III encoder, after ISO/IEC 11172-3 Annex D (model 2): a 1024-point
// FFT and three 256-point FFTs per granule, an unpredictability measure from the two previous spectra, spreading
// over Bark partitions, a tonality-dependent signal-to-mask offset, the absolute threshold, pre-echo control, and
// conversion of the partition thresholds to scalefactor bands. A `PsyState` owns one channel's history and every
// scratch array, so a granule is analysed without allocating.

import { hostFft } from './fft.ts'
import { MPEG1_RATES } from './mp3-tables.ts'

const GRANULE_LINES = 576
const SHORT_LINES = 192
const LONG_SFB = 22
const SHORT_SFB = 13
const SHORT_WINDOWS = 3

const LONG_FFT_SIZE = 1024
const SHORT_FFT_SIZE = 256

/**
 * Samples from a granule's first input sample back to the centre of the filterbank's MDCT window for that granule.
 * The polyphase window's 512 taps centre 256 samples behind a slot's newest sample, and the MDCT window's centre
 * is the boundary between its two 18-slot halves, which is 16 samples before the first new slot's centre.
 */
const MDCT_CENTRE_DELAY_SAMPLES = 241
/** The long FFT window is centred on the MDCT window. */
const LONG_WINDOW_START_SAMPLES = -MDCT_CENTRE_DELAY_SAMPLES - LONG_FFT_SIZE / 2
/** Short windows are centred on the three short MDCT windows, 6 slots (192 samples) apart. */
const SHORT_WINDOW_SPACING_SAMPLES = 192
const SHORT_WINDOW_START_SAMPLES = -MDCT_CENTRE_DELAY_SAMPLES - SHORT_WINDOW_SPACING_SAMPLES - SHORT_FFT_SIZE / 2

/**
 * Energy scale from the FFT's to the encoder's MDCT spectrum. The filterbank's 576 lines of a granule hold 2 times
 * the signal's power per sample (1/288 per line and sample; the test measures it on noise and on a sine). A
 * Hann-windowed 1024-point FFT of the same signal holds 1024 * 384 / 2 times the power over its positive lines (the
 * window's squared sum is 3N/8 and the negative half is dropped). The ratio is 2 / 196608. The short FFT holds
 * 256 * 96 / 2 times the power. The filterbank scales a short block's lines by 1/3 where a long block's get 1/9, so
 * a short window's 192 lines hold 3 times the energy a long window's share would: measured on noise and on a sine,
 * a short granule's 576 lines hold 6 times the signal's power per sample against 2 for a long one.
 */
const LONG_MDCT_PER_FFT_ENERGY = 2 / (LONG_FFT_SIZE * 384 * 0.5)
const SHORT_MDCT_PER_FFT_ENERGY = (3 * SHORT_LINES) / 288 / (SHORT_FFT_SIZE * 96 * 0.5)

/** The standard's Layer III threshold: a granule whose perceptual entropy passes it switches to short blocks. */
export const PE_SWITCH_BITS = 1800

/** Signal-to-noise offsets of a fully tonal and a fully noise-like partition (the standard's TMN and NMT). */
const TONE_MASKING_NOISE_DB = 18
const NOISE_MASKING_TONE_DB = 6
/** Pre-echo control: a threshold may grow at most this far over the previous window's, and the one before. */
const PREV_THRESHOLD_LIMIT = 2
const PREV2_THRESHOLD_LIMIT = 16
/** A previous threshold before any window was analysed: no limit. */
const NO_PREVIOUS_THRESHOLD = 1e30

/**
 * Absolute threshold of hearing: Terhardt's formula in dB SPL, clamped to at least 0 dB SPL and to frequencies
 * below 16 kHz (it rises steeply above). 0 dB SPL is placed at -96 dBFS, one 16-bit step, so the floor is a sine of
 * amplitude 10^(-96/20) in a line; a partition takes the lowest threshold among its lines.
 */
const ATH_FLOOR_DB_SPL = 0
const ATH_CEILING_HZ = 16000
const ATH_ZERO_DB_SPL_DBFS = -96

/** FFT line energy of a unit sine on a line under a Hann window: (N / 4)^2. */
const LONG_SINE_LINE_ENERGY = (LONG_FFT_SIZE / 4) ** 2
const SHORT_SINE_LINE_ENERGY = (SHORT_FFT_SIZE / 4) ** 2

/** Partition width: the larger of one FFT line and a third of a Bark. */
const PARTITION_BARK = 1 / 3

function bark(freqHz: number): number {
  return 13 * Math.atan(0.00076 * freqHz) + 3.5 * Math.atan((freqHz / 7500) ** 2)
}

function athDbSpl(freqHz: number): number {
  const khz = Math.min(Math.max(freqHz, 20), ATH_CEILING_HZ) / 1000
  const db = 3.64 * khz ** -0.8 - 6.5 * Math.exp(-0.6 * (khz - 3.3) ** 2) + 0.001 * khz ** 4
  return Math.max(db, ATH_FLOOR_DB_SPL)
}

/** Everything fixed by the sample rate for one FFT size: partitions, spreading and the mapping to bands. */
interface Layout {
  fftSize: number
  fftLines: number
  /** First FFT line of each partition, then fftLines. */
  partitionStart: Int32Array
  partitionCount: number
  /** Number of FFT lines in each partition. */
  partitionWidth: Float64Array
  /** spread[source * count + victim], normalised so the weights into each victim sum to one. */
  spread: Float64Array
  /** The first and last source partition with a nonzero weight into each victim. */
  spreadFirst: Int32Array
  spreadLast: Int32Array
  /** Absolute threshold per partition, as FFT energy. */
  absThreshold: Float64Array
  /** The partition holding each FFT line. */
  partitionOfLine: Int32Array
  bandCount: number
  /** Per band, the first FFT line it overlaps, how many lines, and where its overlap weights start. */
  bandFirstLine: Int32Array
  bandLineCount: Int32Array
  bandWeightStart: Int32Array
  bandWeights: Float64Array
  /** Per band, its absolute threshold as MDCT energy. */
  bandFloor: Float64Array
}

function buildLayout(
  rateHz: number,
  fftSize: number,
  mdctLines: number,
  bandEdges: readonly number[],
  sineLineEnergy: number,
  mdctPerFftEnergy: number,
): Layout {
  const fftLines = fftSize / 2 + 1
  const lineHz = rateHz / fftSize
  const starts: number[] = [0]
  let startBark = bark(0)
  for (let k = 1; k < fftLines; k++) {
    if (bark(k * lineHz) - startBark >= PARTITION_BARK) {
      starts.push(k)
      startBark = bark(k * lineHz)
    }
  }
  starts.push(fftLines)
  const count = starts.length - 1
  const partitionWidth = new Float64Array(count)
  const partitionOfLine = new Int32Array(fftLines)
  const centreBark = new Float64Array(count)
  const absThreshold = new Float64Array(count)
  for (let p = 0; p < count; p++) {
    const first = starts[p]!
    const end = starts[p + 1]!
    partitionWidth[p] = end - first
    let barkSum = 0
    let minLevelDb = Infinity
    for (let k = first; k < end; k++) {
      partitionOfLine[k] = p
      barkSum += bark(k * lineHz)
      minLevelDb = Math.min(minLevelDb, athDbSpl(k * lineHz))
    }
    centreBark[p] = barkSum / (end - first)
    const amplitude = 10 ** ((minLevelDb + ATH_ZERO_DB_SPL_DBFS) / 20)
    absThreshold[p] = amplitude * amplitude * sineLineEnergy * (end - first)
  }
  partitionOfLine[fftLines - 1] = count - 1
  const spread = new Float64Array(count * count)
  for (let source = 0; source < count; source++) {
    for (let victim = 0; victim < count; victim++) {
      const dz = centreBark[victim]! - centreBark[source]!
      const x = dz >= 0 ? 3 * dz : 1.5 * dz
      const z = 8 * Math.min((x - 0.5) ** 2 - 2 * (x - 0.5), 0)
      const y = 15.811389 + 7.5 * (x + 0.474) - 17.5 * Math.sqrt(1 + (x + 0.474) ** 2)
      spread[source * count + victim] = z + y < -100 ? 0 : 10 ** ((z + y) / 10)
    }
  }
  for (let victim = 0; victim < count; victim++) {
    let sum = 0
    for (let source = 0; source < count; source++) sum += spread[source * count + victim]!
    for (let source = 0; source < count; source++) {
      spread[source * count + victim] = spread[source * count + victim]! / sum
    }
  }
  const spreadFirst = new Int32Array(count)
  const spreadLast = new Int32Array(count)
  for (let victim = 0; victim < count; victim++) {
    let first = count
    let last = -1
    for (let source = 0; source < count; source++) {
      if (spread[source * count + victim] === 0) continue
      if (first === count) first = source
      last = source
    }
    spreadFirst[victim] = first
    spreadLast[victim] = last
  }
  // Band [a, b) of MDCT lines is FFT lines [a, b) * (fftSize / 2) / mdctLines. A band's weight on an FFT line is the
  // length of their overlap, so a band takes its share of each line's threshold.
  const bandCount = bandEdges.length - 1
  const bandFirstLine = new Int32Array(bandCount)
  const bandLineCount = new Int32Array(bandCount)
  const bandWeightStart = new Int32Array(bandCount)
  const bandFloor = new Float64Array(bandCount)
  const ratio = fftSize / 2 / mdctLines
  const weights: number[] = []
  for (let b = 0; b < bandCount; b++) {
    const lo = bandEdges[b]! * ratio
    const hi = bandEdges[b + 1]! * ratio
    const first = Math.floor(lo)
    const last = Math.min(Math.ceil(hi), fftLines)
    bandFirstLine[b] = first
    bandLineCount[b] = last - first
    bandWeightStart[b] = weights.length
    for (let k = first; k < last; k++) {
      const weight = Math.max(Math.min(hi, k + 1) - Math.max(lo, k), 0)
      weights.push(weight)
      const p = partitionOfLine[k]!
      bandFloor[b] = bandFloor[b]! + weight * (absThreshold[p]! / partitionWidth[p]!)
    }
    bandFloor[b] = bandFloor[b]! * mdctPerFftEnergy
  }
  return {
    fftSize,
    fftLines,
    partitionStart: Int32Array.from(starts),
    partitionCount: count,
    partitionWidth,
    spread,
    spreadFirst,
    spreadLast,
    absThreshold,
    partitionOfLine,
    bandCount,
    bandFirstLine,
    bandLineCount,
    bandWeightStart,
    bandWeights: Float64Array.from(weights),
    bandFloor,
  }
}

/** One FFT size's running state: the two previous spectra, the previous thresholds and scratch space. */
interface Spectra {
  /** Magnitude and phase (as cosine and sine) of the current, previous (1) and the one before (2) windows. */
  r: Float64Array
  cos: Float64Array
  sin: Float64Array
  r1: Float64Array
  cos1: Float64Array
  sin1: Float64Array
  r2: Float64Array
  cos2: Float64Array
  sin2: Float64Array
  re: Float64Array
  im: Float64Array
  /** Per partition: energy, energy-weighted unpredictability, and the threshold being built. */
  energy: Float64Array
  unpred: Float64Array
  thr: Float64Array
  /** Per partition: the thresholds of the previous (1) and the one before (2) windows. */
  prevThr1: Float64Array
  prevThr2: Float64Array
}

function createSpectra(layout: Layout): Spectra {
  const lines = () => new Float64Array(layout.fftLines)
  const parts = () => new Float64Array(layout.partitionCount)
  return {
    r: lines(),
    cos: lines(),
    sin: lines(),
    r1: lines(),
    cos1: new Float64Array(layout.fftLines).fill(1),
    sin1: lines(),
    r2: lines(),
    cos2: new Float64Array(layout.fftLines).fill(1),
    sin2: lines(),
    re: new Float64Array(layout.fftSize),
    im: new Float64Array(layout.fftSize),
    energy: parts(),
    unpred: parts(),
    thr: parts(),
    prevThr1: parts().fill(NO_PREVIOUS_THRESHOLD),
    prevThr2: parts().fill(NO_PREVIOUS_THRESHOLD),
  }
}

/** One channel's history and scratch space. */
export interface PsyState {
  readonly rateHz: number
  readonly longLayout: Layout
  readonly shortLayout: Layout
  readonly longWindow: Float64Array
  readonly shortWindow: Float64Array
  readonly long: Spectra
  readonly short: Spectra
}

function hann(n: number): Float64Array {
  return Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
}

const layouts = new Map<number, { long: Layout; short: Layout }>()

/** A model with silent history for `rateHz`: 32000, 44100 or 48000. */
export function createPsyState(rateHz: number): PsyState {
  const rate = MPEG1_RATES.find((r) => r.rateHz === rateHz)
  if (!rate) throw new Error(`Unsupported sample rate ${rateHz} Hz`)
  let pair = layouts.get(rateHz)
  if (!pair) {
    pair = {
      long: buildLayout(
        rateHz,
        LONG_FFT_SIZE,
        GRANULE_LINES,
        rate.bands.long,
        LONG_SINE_LINE_ENERGY,
        LONG_MDCT_PER_FFT_ENERGY,
      ),
      short: buildLayout(
        rateHz,
        SHORT_FFT_SIZE,
        SHORT_LINES,
        rate.bands.short,
        SHORT_SINE_LINE_ENERGY,
        SHORT_MDCT_PER_FFT_ENERGY,
      ),
    }
    layouts.set(rateHz, pair)
  }
  return {
    rateHz,
    longLayout: pair.long,
    shortLayout: pair.short,
    longWindow: hann(LONG_FFT_SIZE),
    shortWindow: hann(SHORT_FFT_SIZE),
    long: createSpectra(pair.long),
    short: createSpectra(pair.short),
  }
}

export interface PsyResult {
  /** Allowed noise energy per long sfb (22), in the encoder's MDCT spectrum energy units. */
  allowedLong: Float64Array
  /** Allowed noise per short sfb (13) x 3 windows, index sfb*3 + win. */
  allowedShort: Float64Array
  /** Perceptual entropy of the granule, bits. */
  pe: number
  /** true when the granule should use short blocks. */
  attack: boolean
}

/** An empty result for `analyzePsy` to fill. */
export function createPsyResult(): PsyResult {
  return {
    allowedLong: new Float64Array(LONG_SFB),
    allowedShort: new Float64Array(SHORT_SFB * SHORT_WINDOWS),
    pe: 0,
    attack: false,
  }
}

/**
 * Windows `layout.fftSize` samples of `input` from `start` (zeros outside the input) and transforms them. Writes
 * `s.re`, `s.im`, `s.r`, `s.cos` and `s.sin` in place.
 */
function transformWindow(
  s: Spectra,
  layout: Layout,
  window: Float64Array,
  input: ArrayLike<number>,
  start: number,
): void {
  const size = layout.fftSize
  const length = input.length
  for (let i = 0; i < size; i++) {
    const at = start + i
    s.re[i] = at >= 0 && at < length ? input[at]! * window[i]! : 0
    s.im[i] = 0
  }
  hostFft(s.re, s.im, 1)
  for (let k = 0; k < layout.fftLines; k++) {
    const re = s.re[k]!
    const im = s.im[k]!
    s.r[k] = Math.sqrt(re * re + im * im)
    const r = s.r[k]!
    s.cos[k] = r > 0 ? re / r : 1
    s.sin[k] = r > 0 ? im / r : 0
  }
}

/**
 * From the window just transformed, builds the partition thresholds (FFT energy) and returns the window's PE in
 * FFT lines: lines times half the log2 of energy over threshold, where positive. Writes `s` in place and shifts its
 * history by one window, so the new thresholds end up in `s.prevThr1`.
 */
function windowThresholds(s: Spectra, layout: Layout): number {
  const { partitionStart, partitionCount: count, spread, spreadFirst, spreadLast } = layout
  for (let p = 0; p < count; p++) {
    let e = 0
    let c = 0
    for (let k = partitionStart[p]!; k < partitionStart[p + 1]!; k++) {
      const r = s.r[k]!
      const rp = 2 * s.r1[k]! - s.r2[k]!
      const c1 = s.cos1[k]!
      const s1 = s.sin1[k]!
      const c2 = s.cos2[k]!
      const s2 = s.sin2[k]!
      const cos2a = c1 * c1 - s1 * s1
      const sin2a = 2 * s1 * c1
      const cosPredicted = cos2a * c2 + sin2a * s2
      const sinPredicted = sin2a * c2 - cos2a * s2
      const dx = s.re[k]! - rp * cosPredicted
      const dy = s.im[k]! - rp * sinPredicted
      const denom = r + Math.abs(rp)
      const unpredictability = denom > 1e-30 ? Math.sqrt(dx * dx + dy * dy) / denom : 1
      e += r * r
      c += r * r * unpredictability
    }
    s.energy[p] = e
    s.unpred[p] = c
  }
  let pe = 0
  for (let victim = 0; victim < count; victim++) {
    let spreadEnergy = 0
    let spreadUnpred = 0
    for (let source = spreadFirst[victim]!; source <= spreadLast[victim]!; source++) {
      const w = spread[source * count + victim]!
      spreadEnergy += s.energy[source]! * w
      spreadUnpred += s.unpred[source]! * w
    }
    const cb = spreadEnergy > 0 ? Math.min(Math.max(spreadUnpred / spreadEnergy, 1e-30), 1) : 1
    const tonality = Math.min(Math.max(-0.299 - 0.43 * Math.log(cb), 0), 1)
    const snrDb = tonality * TONE_MASKING_NOISE_DB + (1 - tonality) * NOISE_MASKING_TONE_DB
    let t = spreadEnergy * 10 ** (-snrDb / 10)
    t = Math.min(t, PREV_THRESHOLD_LIMIT * s.prevThr1[victim]!, PREV2_THRESHOLD_LIMIT * s.prevThr2[victim]!)
    t = Math.max(t, layout.absThreshold[victim]!)
    s.thr[victim] = t
    const e = s.energy[victim]!
    if (e > t) pe += layout.partitionWidth[victim]! * 0.5 * Math.log2(e / t)
  }
  const oldR = s.r2
  const oldCos = s.cos2
  const oldSin = s.sin2
  s.r2 = s.r1
  s.cos2 = s.cos1
  s.sin2 = s.sin1
  s.r1 = s.r
  s.cos1 = s.cos
  s.sin1 = s.sin
  s.r = oldR
  s.cos = oldCos
  s.sin = oldSin
  const oldThr = s.prevThr2
  s.prevThr2 = s.prevThr1
  s.prevThr1 = s.thr
  s.thr = oldThr
  return pe
}

/**
 * Sums a window's partition thresholds (`thr`, FFT energy per partition) into band allowances in MDCT energy.
 * Writes `out[outOffset + band * stride]` in place.
 */
function bandAllowances(
  thr: Float64Array,
  layout: Layout,
  mdctPerFftEnergy: number,
  out: Float64Array,
  outOffset: number,
  stride: number,
): void {
  for (let b = 0; b < layout.bandCount; b++) {
    let sum = 0
    const first = layout.bandFirstLine[b]!
    const w0 = layout.bandWeightStart[b]!
    for (let i = 0; i < layout.bandLineCount[b]!; i++) {
      const p = layout.partitionOfLine[first + i]!
      sum += layout.bandWeights[w0 + i]! * (thr[p]! / layout.partitionWidth[p]!)
    }
    out[outOffset + b * stride] = Math.max(sum * mdctPerFftEnergy, layout.bandFloor[b]!)
  }
}

/**
 * Analyses the granule whose first input sample is `input[offset]`. The long window is centred on the
 * filterbank's MDCT window for that granule and the three short windows on its three short blocks, so an onset is
 * reported by the granule whose window it falls in. Samples outside `input` read as zero. Writes the history in
 * `state` and `result` in place.
 */
export function analyzePsy(state: PsyState, input: ArrayLike<number>, offset: number, result: PsyResult): void {
  const long = state.long
  transformWindow(long, state.longLayout, state.longWindow, input, offset + LONG_WINDOW_START_SAMPLES)
  const peLines = windowThresholds(long, state.longLayout)
  bandAllowances(long.prevThr1, state.longLayout, LONG_MDCT_PER_FFT_ENERGY, result.allowedLong, 0, 1)
  // 576 MDCT lines span the 512 FFT lines below Nyquist.
  result.pe = (peLines * GRANULE_LINES) / (LONG_FFT_SIZE / 2)
  result.attack = result.pe > PE_SWITCH_BITS
  const short = state.short
  for (let w = 0; w < SHORT_WINDOWS; w++) {
    const start = offset + SHORT_WINDOW_START_SAMPLES + w * SHORT_WINDOW_SPACING_SAMPLES
    transformWindow(short, state.shortLayout, state.shortWindow, input, start)
    windowThresholds(short, state.shortLayout)
    bandAllowances(short.prevThr1, state.shortLayout, SHORT_MDCT_PER_FFT_ENERGY, result.allowedShort, w, SHORT_WINDOWS)
  }
}
