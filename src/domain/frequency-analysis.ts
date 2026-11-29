import { hostFft } from './fft.ts'

/** Analyze > Show Frequency Analysis: the spectrum math of Cool Edit's analyzer window. */

export const FREQUENCY_ANALYSIS_WINDOWS = [
  'triangular',
  'hanning',
  'hamming',
  'blackmann',
  'welch',
  'blackmann-harris',
] as const

export type FrequencyAnalysisWindow = (typeof FREQUENCY_ANALYSIS_WINDOWS)[number]

export const FREQUENCY_ANALYSIS_FFT_SIZES = [128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536] as const

export const FREQUENCY_ANALYSIS_REFERENCE_MIN = -220
export const FREQUENCY_ANALYSIS_REFERENCE_MAX = 100
/** Scan needs a selection longer than this many frames. */
export const FREQUENCY_ANALYSIS_SCAN_MIN_FRAMES = 16
/** The magnitude floor before the dB map. */
export const FREQUENCY_ANALYSIS_FLOOR = 1e-14

export interface FrequencyAnalysisSettings {
  fftSize: number
  window: FrequencyAnalysisWindow
  /** dBFS that reads as 0 dB. */
  referenceDb: number
  /** Linear frequency axis; off is log. */
  linearView: boolean
}

export const frequencyAnalysisDefaults: FrequencyAnalysisSettings = {
  fftSize: 1024,
  window: 'blackmann-harris',
  referenceDb: 0,
  linearView: true,
}

/** dB added per window so a full-scale sine reads 0 dB. */
const WINDOW_OFFSET_DB = [9.027248, 9.03791, 8.369719, 10.555682, 6.533317, 11.92273]

const TWO_PI_F32 = Math.fround(2 * Math.PI)

export function clampFrequencyAnalysisSettings(s: FrequencyAnalysisSettings): FrequencyAnalysisSettings {
  let fftSize = FREQUENCY_ANALYSIS_FFT_SIZES[0] as number
  for (const n of FREQUENCY_ANALYSIS_FFT_SIZES) if (n <= s.fftSize) fftSize = n
  const window = FREQUENCY_ANALYSIS_WINDOWS.includes(s.window) ? s.window : frequencyAnalysisDefaults.window
  const ref = Number.isFinite(s.referenceDb) ? s.referenceDb : 0
  return {
    fftSize,
    window,
    referenceDb: Math.min(FREQUENCY_ANALYSIS_REFERENCE_MAX, Math.max(FREQUENCY_ANALYSIS_REFERENCE_MIN, ref)),
    linearView: s.linearView,
  }
}

/** The center frequency of bin `k` in Hz. */
export function binToHz(k: number, sampleRate: number, fftSize: number): number {
  return (k * sampleRate) / fftSize
}

/** The h = n / 2 window weights, indexed by distance from the block's center sample. */
export function frequencyAnalysisWindowTable(window: FrequencyAnalysisWindow, n: number): Float32Array {
  const h = n / 2
  const w = new Float32Array(h)
  const type = FREQUENCY_ANALYSIS_WINDOWS.indexOf(window)
  if (type === 0) {
    for (let d = 0; d < h; d++) w[d] = 1 - d / (h + 1)
    return w
  }
  for (let j = 0; j < h; j++) {
    let v: number
    if (type === 4) {
      const t = (j - (n - 1) * 0.5) / ((n + 1) * 0.5)
      v = 1 - t * t
    } else {
      const a = (TWO_PI_F32 * j) / (type === 5 ? n - 1 : n)
      if (type === 1) v = 0.5001 - 0.4999 * Math.cos(a)
      else if (type === 2) v = 0.54 - 0.46 * Math.cos(a)
      else if (type === 3) v = 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a)
      else v = 0.35875 - 0.48829 * Math.cos(a) + 0.14128 * Math.cos(2 * a) - 0.01168 * Math.cos(3 * a)
    }
    w[h - 1 - j] = v
  }
  return w
}

function windowedSpectrum(
  samples: Float32Array,
  blockStart: number,
  n: number,
  table: Float32Array,
  delayed = false,
): { re: Float64Array; im: Float64Array } {
  const h = n / 2
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const p = blockStart + i
    re[i] = p >= 0 && p < samples.length ? samples[p] : 0
  }
  re[h] *= table[0]
  for (let d = 1; d < h; d++) {
    re[h - d] *= table[d]
    re[h + d] *= table[d]
  }
  re[0] = 0
  if (delayed) {
    re.copyWithin(1, 0, n - 1)
    re[0] = 0
  }
  hostFft(re, im, 1)
  return { re, im }
}

function toDb(m: number, offset: number): number {
  return Math.fround(20 * Math.log10(Math.max(m, FREQUENCY_ANALYSIS_FLOOR)) + offset)
}

function check(s: FrequencyAnalysisSettings): { n: number; type: number } {
  const type = FREQUENCY_ANALYSIS_WINDOWS.indexOf(s.window)
  if (!(FREQUENCY_ANALYSIS_FFT_SIZES as readonly number[]).includes(s.fftSize) || type < 0)
    throw new RangeError('Unsupported FFT size or window')
  return { n: s.fftSize, type }
}

/**
 * The spectrum at the cursor, or at the center of `start..end`: n / 2 dB values (bins 0..n/2-1) per channel.
 * Frames outside the file read as zeros.
 */
export function analyzeFrequency(
  channels: readonly Float32Array[],
  start: number,
  end: number,
  settings: FrequencyAnalysisSettings,
): Float32Array[] {
  const { n, type } = check(settings)
  const h = n / 2
  const e = end < start ? start : end
  const blockStart = ((start + e) >>> 1) - h
  const table = frequencyAnalysisWindowTable(settings.window, n)
  const scale = Math.fround(Math.SQRT2 * h)
  const offset = WINDOW_OFFSET_DB[type] - settings.referenceDb
  return channels.map((samples) => {
    const { re, im } = windowedSpectrum(samples, blockStart, n, table)
    const out = new Float32Array(h)
    for (let k = 0; k < h; k++) out[k] = toDb(Math.hypot(re[k], im[k]) / scale, offset)
    return out
  })
}

/** Scan: the RMS spectrum of blocks stepped over `start..end`. Bin 0 reads the floor. */
export function scanFrequency(
  channels: readonly Float32Array[],
  start: number,
  end: number,
  settings: FrequencyAnalysisSettings,
): Float32Array[] {
  const { n, type } = check(settings)
  const length = end - start
  if (length <= FREQUENCY_ANALYSIS_SCAN_MIN_FRAMES) throw new RangeError('Scan needs a longer selection')
  const h = n / 2
  const hop = Math.min(n >> 4, length >> 4)
  const table = frequencyAnalysisWindowTable(settings.window, n)
  const scale = Math.fround(Math.SQRT2 * h)
  const offset = WINDOW_OFFSET_DB[type] - settings.referenceDb
  return channels.map((samples) => {
    const sum = new Float64Array(h)
    let count = 0
    for (let b = start - h; b < end - h; b += hop) {
      const { re, im } = windowedSpectrum(samples, b, n, table)
      for (let k = 1; k < h; k++) {
        const m = Math.hypot(re[k], im[k]) / scale
        sum[k] += m * m
      }
      count++
    }
    const out = new Float32Array(h)
    for (let k = 0; k < h; k++) out[k] = toDb(Math.fround(Math.sqrt(sum[k] / count)), offset)
    return out
  })
}

const RISE = Math.fround(0.82)
const FALL = Math.fround(0.22)

/**
 * The live display during playback: the spectrum of the n frames from `offset`, with no reference, eased from
 * `previous` (rising by 0.82 of the step, falling by 0.22). Returns new arrays.
 */
export function liveFrequency(
  channels: readonly Float32Array[],
  offset: number,
  settings: FrequencyAnalysisSettings,
  previous: readonly Float32Array[],
): Float32Array[] {
  const h = check(settings).n / 2
  const fresh = analyzeFrequency(channels, offset + h, offset + h, { ...settings, referenceDb: 0 })
  return fresh.map((now, c) => {
    const prev = previous[c]
    const out = new Float32Array(h)
    for (let k = 0; k < h; k++) {
      const p = prev[k]
      out[k] = Math.fround(p + (now[k] - p) * (now[k] > p ? RISE : FALL))
    }
    return out
  })
}

interface Probe {
  f: number
  w: number
}

function binHz(re1: Float64Array, im1: Float64Array, re2: Float64Array, im2: Float64Array, k: number, rate: number) {
  if ((re1[k] === 0 && im1[k] === 0) || (re2[k] === 0 && im2[k] === 0)) return 0
  let d = Math.atan2(im2[k], re2[k]) - Math.atan2(im1[k], re1[k])
  if (d < -3.1415926535) d += 6.283185307
  else if (d > 3.1415926535) d -= 6.283185307
  return d * rate * 0.15915494309644432
}

/**
 * The loudest frequency of one channel at the center of `start..end`, in Hz, or 0 for silence. Each bin's frequency
 * comes from its phase change over one sample; the four bins around the peak are averaged by magnitude, then the
 * result is moved down to a fundamental whose subharmonics carry enough energy. The block is kept inside the file.
 */
export function dominantFrequency(
  samples: Float32Array,
  start: number,
  end: number,
  settings: FrequencyAnalysisSettings,
  sampleRate: number,
): number {
  const { n } = check(settings)
  const h = n / 2
  const frames = samples.length
  let s = start
  let e = end < start ? start : end
  let c = (s + e) >>> 1
  if (c < h) {
    s += h - c
    e += h - c
  }
  if (frames < n) {
    s = 0
    e = frames - 1
  } else {
    c = (s + e) >>> 1
    if (c > frames - h) {
      const shift = c - (frames - h)
      s -= shift
      e -= shift
    }
  }
  const blockStart = ((s + e) >> 1) - h
  const table = frequencyAnalysisWindowTable(settings.window, n)
  const a = windowedSpectrum(samples, blockStart, n, table)
  const { re, im } = windowedSpectrum(samples, blockStart, n, table, true)
  const rate = sampleRate
  const scale = Math.fround(Math.SQRT2 * h)
  let peak = -1
  let best = 0
  const mag = new Float32Array(h + 1)
  for (let k = 1; k < h; k++) {
    mag[k] = Math.fround((Math.hypot(a.re[k], a.im[k]) / scale) * 32768)
    if (mag[k] > best) {
      best = mag[k]
      peak = k
    }
  }
  const sum4 = (from: number, div: number): { f: number; w: number } => {
    let sw = 0
    let swf = 0
    for (let j = from; j < from + 4; j++) {
      const wt = (Math.hypot(a.re[j], a.im[j]) / div) * 32768
      sw += wt
      swf += wt * binHz(a.re, a.im, re, im, j, rate)
    }
    return { f: sw === 0 ? 0 : Math.abs(swf / sw), w: sw }
  }
  let i = mag[peak - 1] > mag[peak + 1] ? peak - 2 : peak - 1
  if (i > h - 4) i = h - 4
  if (i < 0) i = 0
  const first = sum4(i, h)
  let f0 = first.f
  const W = 0.12 * first.w
  const probe = (target: number): Probe => {
    if (!(target >= 1 && target <= rate * 0.5)) return { f: target, w: 0 }
    const t = Math.trunc((target / (rate * 0.5)) * n * -0.5)
    const from = -1 - t
    if (from < 2) return { f: target, w: 0 }
    return sum4(from, h)
  }
  const div = [0, 1, 0, 0, 0, 0, 0, 0, 0]
  let sum = 0
  let count = 0
  const p2 = probe(f0 * 0.5)
  if (W < p2.w) {
    div[2] = p2.w / W
    count = 1
    sum = p2.f * 2
  }
  const p3 = probe(f0 / 3)
  if (W < p3.w) {
    const q = probe((f0 * 2) / 3)
    sum += q.f * 1.5 + p3.f * 3
    count += 2
    div[3] = ((p3.w + q.w) * 0.5) / W
  }
  const p4 = probe(f0 * 0.25)
  if (W < p4.w) {
    const q = probe(f0 * 0.75)
    sum += q.f * 1.3333333333333333 + p4.f * 4
    count += 2
    div[4] = ((p4.w + q.w) * 0.5) / W + div[2]
  }
  const p5 = probe(f0 * 0.2)
  if (W < p5.w) {
    const q4 = probe(f0 * 0.4)
    const q6 = probe(f0 * 0.6)
    const q8 = probe(f0 * 0.8)
    sum += q8.f * 1.25 + q6.f * 1.6666666666666665 + q4.f * 2.5 + p5.f * 5
    count += 4
    div[5] = ((p5.w + q4.w + q6.w + q8.w) * 0.25) / W
  }
  const p6 = probe(f0 / 6)
  if (W < p6.w) {
    const q = probe((f0 * 5) / 6)
    sum += q.f * 1.2 + p6.f * 6
    count += 2
    div[6] = ((p6.w + q.w) * 0.5) / W + div[3] + div[2]
  }
  const p8 = probe(f0 * 0.125)
  if (W < p8.w) {
    const q3 = probe(f0 * 0.375)
    const q5 = probe(f0 * 0.625)
    const q7 = probe(f0 * 0.875)
    div[8] = ((p8.w + q3.w + q5.w + q7.w) * 0.25) / W + div[4] + div[2]
  }
  let d = 0
  let top = 0
  for (let k = 1; k <= 8; k++) {
    if (div[k] > top) {
      top = div[k]
      d = k
    }
  }
  if (count !== 0) f0 = (sum / count + f0) * 0.5
  return d === 0 ? f0 : f0 / d
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** Cool Edit's note name for a frequency, such as "A4 +0" or "D#3 -24" (cents), or "" below C-3. */
export function noteName(hz: number): string {
  if (!(hz > 0) || !Number.isFinite(hz)) return ''
  const o = Math.log2(hz * 0.97849764684069)
  let oct = Math.trunc(o)
  const frac = (o - oct) * 12
  let s = Math.trunc(frac + 0.5)
  const r = frac - s
  if (s === 12) {
    s = 0
    oct++
  }
  oct -= 4
  if (s < 0 || oct < -3) return ''
  return r > 0 ? `${NOTE_NAMES[s]}${oct} +${Math.trunc(r * 100)}` : `${NOTE_NAMES[s]}${oct} -${Math.trunc(r * -100)}`
}
