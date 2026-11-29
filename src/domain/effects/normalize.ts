import type { Channels } from '../audio.ts'

/** Settings of Normalize. Levels and offsets are fractions of full scale, so 1 is 100% and 0 dB. */
export interface NormalizeSettings {
  /** Target peak as a fraction of full scale: 1 is 0 dBFS. Called Normalize to in the dialog. */
  peakFraction: number
  /** Stereo only: one gain from the larger peak, so the balance stays. Off gives each channel its own gain. */
  equalChannels: boolean
  /** Removes the DC offset with a high-pass filter before the level is set. */
  dcAdjust: boolean
  /** The DC offset left after DC adjust, as a fraction of full scale. Only used with `dcAdjust`. */
  dcTarget: number
  /** Off skips the level change, so only DC adjust runs. */
  normalizeTo: boolean
}

/** Cool Edit's defaults: 100%, L/R Equally on, DC adjust off, 0% offset, Normalize to on. */
export const normalizeDefaults: NormalizeSettings = {
  peakFraction: 1,
  equalChannels: true,
  dcAdjust: false,
  dcTarget: 0,
  normalizeTo: true,
}

// A peak below this counts as this, so silence never divides by zero.
const PEAK_FLOOR = 1e-6
// Gains this close to 1 leave the samples alone.
const UNITY_TOLERANCE = 1e-5
// The DC blocker is a one-pole high-pass: pole radius POLE, input gain HALF_SUM = (1 + POLE) / 2.
const POLE = 0.99989739504964
const HALF_SUM = (1 + POLE) / 2
// The filter starts from the state left by a run over this many samples at the front.
const WARM_START_SAMPLES = 65536
const MEAN_STEP = 1e4

interface Range {
  min: number
  max: number
  sum: number
}

function scan(x: Float32Array): Range {
  let min = Infinity
  let max = -Infinity
  let sum = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    if (v < min) min = v
    if (v > max) max = v
    sum += v
  }
  return { min, max, sum }
}

// Rounds half away from zero.
const roundAway = (v: number) => (v < 0 ? -Math.round(-v) : Math.round(v))

const peakWithFloor = (min: number, max: number) => Math.max(PEAK_FLOOR, -min, max)

/**
 * High-pass filters one channel in place: subtracts `mean`, scales by `gain`, blocks DC, and adds `offset`.
 * The filter state before the first sample comes from a run over the first block.
 */
function blockDc(x: Float32Array, mean: number, gain: number, offset: number): void {
  const n = x.length
  let prev = 0
  for (let i = 0; i < Math.min(n, WARM_START_SAMPLES); i++) prev = (x[i] - mean) * gain + POLE * prev
  for (let i = 0; i < n; i++) {
    const y = (x[i] - mean) * gain + POLE * prev
    x[i] = HALF_SUM * (y - prev) + offset
    prev = y
  }
}

/**
 * Normalizes the channels in place, as Cool Edit Pro 2.1 does (one or two channels).
 * Without DC adjust each sample is multiplied by a gain that brings the peak to `peakFraction`,
 * and nothing changes if every gain is within 1e-5 of 1. With DC adjust the mean is removed first,
 * the peak is measured after that, and the high-pass filter runs with `dcTarget` as the offset left.
 * Mono ignores `equalChannels`.
 */
export function normalizeChannels(data: Channels, params: NormalizeSettings): Channels {
  // Presets saved before DC adjust existed lack the newer fields.
  const s = { ...normalizeDefaults, ...params }
  if (data.length === 0 || data[0].length === 0) return data
  if (!s.dcAdjust && !s.normalizeTo) return data
  const ranges = data.map(scan)
  const means = ranges.map((r) => (s.dcAdjust ? roundAway((r.sum / data[0].length) * MEAN_STEP) / MEAN_STEP : 0))
  const peaks = ranges.map((r, c) => peakWithFloor(r.min - means[c], r.max - means[c]))
  if (s.equalChannels && data.length === 2) peaks.fill(Math.max(peaks[0], peaks[1]))
  const headroom = s.dcAdjust ? (1 - Math.abs(s.dcTarget)) * s.peakFraction : s.peakFraction
  const gains = peaks.map((p) => (s.normalizeTo ? headroom / p : 1))
  if (s.dcAdjust) {
    data.forEach((x, c) => blockDc(x, means[c], gains[c], s.dcTarget))
    return data
  }
  if (gains.every((g) => Math.abs(g - 1) <= UNITY_TOLERANCE)) return data
  data.forEach((x, c) => {
    for (let i = 0; i < x.length; i++) x[i] *= gains[c]
  })
  return data
}
