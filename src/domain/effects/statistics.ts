import type { Channels } from '../audio.ts'

/** Analyze > Statistics: the RMS Settings box of Cool Edit's Waveform Statistics dialog. */
export interface StatisticsSettings {
  /** Window Width, in ms. The window is held to 10..16384 frames. */
  rmsWindowMs: number
  /** 0dB = FS Sine Wave or 0dB = FS Square Wave. */
  zeroDb: 'sine' | 'square'
  /** Account for DC: subtract the DC offset before measuring peaks and RMS. */
  accountForDc: boolean
}

export const statisticsDefaults: StatisticsSettings = { rmsWindowMs: 50, zeroDb: 'square', accountForDc: true }

/** Histogram bins per channel: 0.05 dB each, from -120 dB. */
export const STATISTICS_HISTOGRAM_BINS = 2600
const HIST_FLOOR_DB = -120
const BINS_PER_DB = 20

/** One channel's numbers, in the dialog's units: samples on the 16-bit scale, levels in dB, offsets in frames. */
export interface ChannelStatistics {
  minSample: number
  maxSample: number
  minSampleAt: number
  maxSampleAt: number
  peakDb: number
  /** Possibly Clipped: samples at or past the format's last step. */
  clipped: number
  /** -1 when nothing clipped. */
  firstClipAt: number
  dcPercent: number
  /** 1000 less the 0 dB shift when the selection is no longer than the window, as in Cool Edit. */
  minRmsDb: number
  /** -1000 less the 0 dB shift when the selection is no longer than the window, as in Cool Edit. */
  maxRmsDb: number
  /** The center of the window, or -1. */
  minRmsAt: number
  maxRmsAt: number
  averageRmsDb: number
  totalRmsDb: number
  /** Counts of RMS readings per 0.05 dB bin, from -120 dB. */
  histogram: Uint32Array
}

export interface Statistics {
  channels: ChannelStatistics[]
  /** Actual Bit Depth: 32 shows as float. */
  bitDepth: number
  /** The largest histogram count over every channel. */
  histogramMax: number
}

/** Replaces a window that isn't a number with the default, and a negative one with 0. */
export function clampStatisticsSettings(s: StatisticsSettings): StatisticsSettings {
  const ms = Number.isFinite(s.rmsWindowMs) ? Math.max(0, s.rmsWindowMs) : statisticsDefaults.rmsWindowMs
  return { rmsWindowMs: ms, zeroDb: s.zeroDb === 'sine' ? 'sine' : 'square', accountForDc: s.accountForDc }
}

/** The RMS window in frames, held to 10..16384. */
export function statisticsWindowFrames(rmsWindowMs: number, sampleRate: number): number {
  const n = Math.trunc(sampleRate * rmsWindowMs * 0.001)
  return Math.min(16384, Math.max(10, n))
}

/** The histogram's dB axis, from the lowest minimum RMS to the highest maximum, each held at -120 dB or above. */
export function statisticsHistogramRangeDb(
  channels: readonly Pick<ChannelStatistics, 'minRmsDb' | 'maxRmsDb'>[],
): [number, number] {
  let lo = channels[0].minRmsDb
  let hi = channels[0].maxRmsDb
  for (const c of channels) {
    if (c.minRmsDb <= lo) lo = c.minRmsDb
    if (c.maxRmsDb > hi) hi = c.maxRmsDb
  }
  lo = Math.max(lo, HIST_FLOOR_DB)
  hi = Math.max(hi, HIST_FLOOR_DB)
  return [Math.trunc(lo) - 0.5, Math.trunc(hi + 0.5)]
}

/** The dB the RMS levels lose under 0dB = FS Square Wave: 20 log10 sqrt 2. None under FS Sine Wave. */
export function statisticsZeroDbShift(zeroDb: StatisticsSettings['zeroDb']): number {
  return zeroDb === 'square' ? Math.log10(Math.SQRT2) * 20 : 0
}

/** Moves the RMS levels from one 0 dB reference to the other without measuring again, as Cool Edit's radios do. */
export function rezeroStatistics(
  stats: Statistics,
  from: StatisticsSettings['zeroDb'],
  to: StatisticsSettings['zeroDb'],
): Statistics {
  const d = statisticsZeroDbShift(from) - statisticsZeroDbShift(to)
  return {
    ...stats,
    channels: stats.channels.map((c) => ({
      ...c,
      minRmsDb: c.minRmsDb + d,
      maxRmsDb: c.maxRmsDb + d,
      averageRmsDb: c.averageRmsDb + d,
      totalRmsDb: c.totalRmsDb + d,
    })),
  }
}

const SCALE = 32768
const SQUARE_SCALE = 2 ** -30
const db10 = (power: number) => Math.log10(power) * 20 * 0.5 + 3
const ctzBits = (v: number) => {
  // Bits used by one sample on Cool Edit's 32-bit fixed scale: 32 less its trailing zero bits.
  const t = v >= 2 ** 31 || v < -(2 ** 31) ? 0x80000000 : Math.trunc(v) >>> 0
  if (t === 0) return 0
  return 32 - (31 - Math.clz32(t & -t))
}

interface Running {
  ring: Float64Array
  sum: number
  sqrtSum: number
  readings: number
  total: number
  min: number
  max: number
  minAt: number
  maxAt: number
  minRms: number
  maxRms: number
  minRmsAt: number
  maxRmsAt: number
  clipped: number
  firstClipAt: number
  hist: Uint32Array
}

/**
 * Measures the selection as Cool Edit's Statistics does. `data` holds just the selected frames, and offsets count
 * from its start. `bits` is the file's sample size, which sets the clip threshold. Returns null under two frames,
 * where Cool Edit measures nothing.
 */
export function measureStatistics(
  data: Channels,
  settings: StatisticsSettings,
  sampleRate: number,
  bits: 8 | 16 | 32,
): Statistics | null {
  const frames = data[0]?.length ?? 0
  if (frames < 2) return null
  const s = clampStatisticsSettings(settings)
  const window = statisticsWindowFrames(s.rmsWindowMs, sampleRate)
  const clipTop = bits === 8 ? 0x7f00 : 0x7fff
  // Cool Edit's DC pass counts down from frames - 1, so it sums every frame but the last and divides by all of them.
  const dcPercent = data.map((ch) => {
    let sum = 0
    for (let i = 0; i < frames - 1; i++) sum += ch[i] * SCALE
    return (sum / frames) * (100 / SCALE)
  })
  const dc = dcPercent.map((p) => (s.accountForDc ? Math.fround(p * 327.68) : 0))
  const run: Running[] = data.map(() => ({
    ring: new Float64Array(window),
    sum: 0,
    sqrtSum: 0,
    readings: 0,
    total: 0,
    min: 65536,
    max: -65536,
    minAt: -1,
    maxAt: -1,
    minRms: 1000,
    maxRms: -1000,
    minRmsAt: -1,
    maxRmsAt: -1,
    clipped: 0,
    firstClipAt: -1,
    hist: new Uint32Array(STATISTICS_HISTOGRAM_BINS),
  }))
  let bitDepth = 1
  let slot = 0
  let full = false
  const half = Math.trunc(window / 2)
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < data.length; c++) {
      const r = run[c]
      const x = data[c][i] * SCALE
      bitDepth = Math.max(bitDepth, ctzBits(x * 65536))
      const whole = Math.trunc(x)
      if (whole < -0x7fff || whole >= clipTop) {
        r.clipped++
        if (r.firstClipAt === -1) r.firstClipAt = i
      }
      if (x < r.min) {
        r.min = x
        r.minAt = i
      }
      if (x > r.max) {
        r.max = x
        r.maxAt = i
      }
      // Cool Edit keeps the left channel's offset sample in extended precision but stores the right one as a float32.
      const y = c === 1 ? Math.fround(x - dc[c]) : x - dc[c]
      if (full) {
        r.sum -= r.ring[slot]
        let level = -300
        if (r.sum > 1e-30) {
          const power = r.sum / window
          level = db10(power)
          r.sqrtSum += Math.sqrt(power)
        }
        r.readings++
        if (level < r.minRms) {
          r.minRms = level
          r.minRmsAt = i - half
        }
        if (level > r.maxRms) {
          r.maxRms = level
          r.maxRmsAt = i - half
        }
        const bin = Math.trunc((level - HIST_FLOOR_DB) * BINS_PER_DB)
        if (bin >= 0 && bin < STATISTICS_HISTOGRAM_BINS) r.hist[bin]++
      }
      const sq = y * y * SQUARE_SCALE
      r.ring[slot] = sq
      r.sum += sq
      r.total += sq
    }
    slot = (slot + 1) % window
    if (slot === 0) full = true
  }
  const shift = statisticsZeroDbShift(s.zeroDb)
  let histogramMax = 0
  const channels = run.map((r, c): ChannelStatistics => {
    for (const n of r.hist) histogramMax = Math.max(histogramMax, n)
    // Cool Edit tests the right channel's total with >=, the left's with >.
    const audible = c === 0 ? r.total > 1e-15 : r.total >= 1e-15
    const totalRmsDb = audible ? db10(r.total / frames) : -300
    let averageRmsDb = 0
    if (r.readings > 0) {
      const mean = r.sqrtSum / r.readings
      averageRmsDb = mean > 1e-30 ? Math.log10(mean) * 20 + 3 : -300
    }
    const up = r.max - dc[c]
    const down = Math.fround(-r.min - dc[c])
    const swing = 2 * Math.max(up, down)
    const peak = (swing <= 1e-10 ? 1e-10 : swing) / 65536
    return {
      minSample: r.min,
      maxSample: r.max,
      minSampleAt: r.minAt,
      maxSampleAt: r.maxAt,
      peakDb: Math.log10(Math.max(peak, 1e-15)) * 20,
      clipped: r.clipped,
      firstClipAt: r.firstClipAt,
      dcPercent: dcPercent[c],
      minRmsDb: r.minRms - shift,
      maxRmsDb: r.maxRms - shift,
      minRmsAt: r.minRmsAt,
      maxRmsAt: r.maxRmsAt,
      averageRmsDb: averageRmsDb - shift,
      totalRmsDb: totalRmsDb - shift,
      histogram: r.hist,
    }
  })
  return { channels, bitDepth, histogramMax }
}
