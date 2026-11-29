/**
 * Click/Pop Eliminator, stage 3: the filler that rebuilds a click from the spectra around it, and the second-level
 * verify that decides whether a run is a click at all. Samples are at full scale 1.0.
 */
import { hostFft } from '../fft.ts'

/** Size of the verify spectra, and how far before the run and after it they are taken (first try, then retry). */
const VERIFY_SIZE = 512
const VERIFY_OFFSETS_FRAMES = [0x87, 0x55] as const
/** Magnitude scale of the verify spectra: a full-scale sine reads about 0 dB plus the 10.25 dB offset. */
const VERIFY_SCALE = Math.SQRT2 * 256
const VERIFY_OFFSET_DB = 10.25
/** The tonal energy above which the verify measure is scaled down. */
const TONAL_LIMIT = 2400
/** Bins under this magnitude are never scaled while filling. */
const FILL_FLOOR = 1e-10

let verifyWindow: Float64Array | undefined

/**
 * The verify window, a Blackman-Harris 0.6 of the block wide, scaled by 1 / 0.6: entry i of the first half, mirrored
 * at VERIFY_SIZE - 1 - i.
 */
function verifyWindowHalf(): Float64Array {
  if (verifyWindow) return verifyWindow
  const fraction = 0.6
  const half = VERIFY_SIZE / 2
  const width = 1 - 2 * Math.trunc((VERIFY_SIZE * fraction - 1) * -0.5)
  const rise = Math.trunc((width + 1) / 2)
  const w = new Float64Array(half)
  for (let j = 0; j < rise - 1; j++) {
    const t = j / width
    const bh =
      0.35875 -
      0.48829 * Math.cos(2 * Math.PI * t) +
      0.14128 * Math.cos(4 * Math.PI * t) -
      0.01168 * Math.cos(6 * Math.PI * t)
    w[half - rise + 1 + j] = bh / fraction
  }
  w[0] = 0
  verifyWindow = w
  return w
}

/** The verify spectrum in dB (bins 0..255) of the 512 frames from `firstFrame`. */
function verifySpectrumDb(samples: Float32Array, firstFrame: number): Float64Array {
  const w = verifyWindowHalf()
  const re = new Float64Array(VERIFY_SIZE)
  const im = new Float64Array(VERIFY_SIZE)
  for (let i = 0; i < VERIFY_SIZE; i++) re[i] = samples[firstFrame + i] ?? 0
  for (let i = 0; i < VERIFY_SIZE / 2; i++) {
    re[i] *= w[i]
    re[VERIFY_SIZE - 1 - i] *= w[i]
  }
  re[0] = 0
  hostFft(re, im, 1)
  const db = new Float64Array(VERIFY_SIZE / 2)
  for (let k = 0; k < db.length; k++) {
    const mag = Math.max(Math.sqrt(re[k] * re[k] + im[k] * im[k]) / VERIFY_SCALE, 1e-14)
    db[k] = 20 * Math.log10(mag) + VERIFY_OFFSET_DB
  }
  return db
}

/**
 * The second-level verify measure of one try: how far the spectrum in the middle of the run stands above the
 * spectra before and after it, scaled down when the middle is tonal. Runs from `runStartFrame` to `runEndFrame`;
 * `offsetFrames` is how far outside the run the side spectra end.
 */
export function clickVerifyMeasure(
  samples: Float32Array,
  runStartFrame: number,
  runEndFrame: number,
  offsetFrames: number,
): number {
  const half = VERIFY_SIZE / 2
  const before = verifySpectrumDb(samples, runStartFrame - offsetFrames - half)
  const after = verifySpectrumDb(samples, runEndFrame + offsetFrames - half)
  const middle = verifySpectrumDb(samples, Math.trunc((runStartFrame + runEndFrame) / 2) - half)

  // Smoothed along frequency from bin 32: the middle must stand above both sides at once.
  let a = before[32]
  let b = after[32]
  let c = middle[32]
  let sum = 0
  for (let k = 32; k < half; k++) {
    a = before[k] * 0.09999999999999998 + a * 0.9
    c = middle[k] * 0.09999999999999998 + c * 0.9
    b = after[k] * 0.09999999999999998 + b * 0.9
    const rise = Math.min(0.66 * (c - a), 1.5 * (c - b))
    const p = 2 ** ((rise - 0.2 * Math.abs(b - a)) * 0.25)
    sum += p - 0.5 / p
  }

  // Tonal energy: each middle bin that stands above both sides, held across the bins that don't, against the mean
  // of the bins 4 to 13 away on each side.
  const held = new Float64Array(half)
  let hold = middle[0]
  for (let k = 1; k < half; k++) {
    if (middle[k] > before[k] && middle[k] > after[k]) hold = middle[k]
    held[k] = hold
  }
  let low = 0
  let high = 0
  for (let k = 115; k < 125; k++) low += held[k]
  for (let k = 132; k < 142; k++) high += held[k]
  let tonal = 0
  for (let j = 126; j < 238; j++) {
    const d = held[j + 2] - (low + high) * 0.05
    tonal += d * d
    low += held[j - 1] - held[j - 11]
    high += held[j + 16] - held[j + 6]
  }

  const measure = tonal > TONAL_LIMIT ? sum * (TONAL_LIMIT / tonal) ** 3 : sum
  return Math.max(measure, 0)
}

/** The level Find Threshold Levels reads for a run: the square root of the larger measure of the two tries. */
export function clickVerifyLevel(samples: Float32Array, runStartFrame: number, runEndFrame: number): number {
  const first = clickVerifyMeasure(samples, runStartFrame, runEndFrame, VERIFY_OFFSETS_FRAMES[0])
  const second = clickVerifyMeasure(samples, runStartFrame, runEndFrame, VERIFY_OFFSETS_FRAMES[1])
  return Math.sqrt(Math.max(first, second))
}

/** Whether a run passes the verify at `rejectThreshold`: either try's measure reaches the signed square of it. */
function clickVerifyPasses(
  samples: Float32Array,
  runStartFrame: number,
  runEndFrame: number,
  rejectThreshold: number,
): boolean {
  const limit = rejectThreshold < 0 ? -rejectThreshold * rejectThreshold : rejectThreshold * rejectThreshold
  for (const offset of VERIFY_OFFSETS_FRAMES) {
    if (clickVerifyMeasure(samples, runStartFrame, runEndFrame, offset) >= limit) return true
  }
  return false
}

/** Windows `re` in place with 0.5001 - 0.4999 cos over `re.length`, with the first sample zeroed. */
function fillWindow(re: Float64Array): void {
  const n = re.length
  const half = Math.trunc(n / 2)
  for (let p = half - 1; p >= 1; p--) {
    const w = 0.5001 - 0.4999 * Math.cos((p * 2 * Math.PI) / n)
    re[p] *= w
    re[n - p] *= w
  }
  re[0] = 0
}

/** The spectrum of the `fftSize` frames from `firstFrame`, windowed, into `re` and `im` in place. */
function fillSpectrum(samples: Float32Array, firstFrame: number, re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < re.length; i++) {
    re[i] = samples[firstFrame + i] ?? 0
    im[i] = 0
  }
  fillWindow(re)
  im[0] = 0
  hostFft(re, im, 1)
}

export interface ClickVerify {
  /** The detected run, which the verify spectra sit around. */
  readonly runStartFrame: number
  readonly runEndFrame: number
  readonly rejectThreshold: number
}

/**
 * Rebuilds frames `startFrame - fftSize / 2 + 1` to `endFrame + fftSize / 2 - 3` of `samples`, in place: each
 * frame's spectrum is held under magnitudes interpolated from the spectra before and after, with raised-cosine
 * crossfades of `fftSize / 2` at both ends. With `verify`, the run is checked first and left alone when it fails.
 * Returns whether it was filled. Reads `fftSize` frames past each end, and 391 frames past the run for the verify;
 * outside `samples` it reads 0. The caller keeps the rewritten frames inside `samples`.
 */
export function fillClick(
  samples: Float32Array,
  startFrame: number,
  endFrame: number,
  fftSize: number,
  verify?: ClickVerify,
): boolean {
  if (verify && !clickVerifyPasses(samples, verify.runStartFrame, verify.runEndFrame, verify.rejectThreshold)) {
    return false
  }
  const n = fftSize
  const half = Math.trunc(n / 2)
  const first = startFrame - half
  const last = endFrame + half
  const length = last - first

  const mag = new Float64Array(n)
  const step = new Float64Array(n)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  fillSpectrum(samples, first - half, mag, step)
  fillSpectrum(samples, last - half, re, im)
  for (let k = 1; k < n; k++) {
    mag[k] = Math.sqrt(step[k] * step[k] + mag[k] * mag[k])
    re[k] = Math.sqrt(im[k] * im[k] + re[k] * re[k])
  }
  // Bin 0 keeps its real part; it is never scaled below.
  for (let k = 0; k < n; k++) step[k] = (re[k] - mag[k]) / length

  const lowBin = (2 * n) / length >= 1 ? 2 : 1
  const highBin = lowBin === 2 ? n - 1 : n
  const out = new Float32Array(length)
  for (let pos = first + 1; pos < last; pos++) {
    for (let i = 0; i < n; i++) {
      re[i] = samples[pos - half + i] ?? 0
      im[i] = 0
      mag[i] += step[i]
    }
    fillWindow(re)
    im[0] = 0
    hostFft(re, im, 1)
    for (let k = lowBin; k < highBin; k++) {
      const m = Math.sqrt(im[k] * im[k] + re[k] * re[k])
      if (m > mag[k] && m > FILL_FLOOR) {
        const scale = mag[k] / m
        re[k] *= scale
        im[k] *= scale
      }
    }
    for (let i = 0; i < n; i++) {
      re[i] /= n
      im[i] /= n
    }
    hostFft(re, im, -1)
    out[pos - first - 1] = re[half]
  }

  for (let j = 0; j < half; j++) {
    const f = (1 - Math.cos((j / half) * 3.14159265358979)) * 0.5
    out[j] = out[j] * f + (1 - f) * samples[first + 1 + j]
    const k = length - 3 - j
    out[k] = out[k] * f + (1 - f) * samples[last - 2 - j]
  }
  samples.set(out.subarray(0, length - 3), first + 1)
  return true
}
