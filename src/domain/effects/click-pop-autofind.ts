/**
 * Click/Pop Eliminator's Auto Find All Levels: measures the clicks in a selection and picks the three signal levels
 * and the detect and reject threshold at each. Samples are full scale 1.0.
 *
 * It runs the eliminator's detector at a fixed threshold, the Sensitivity, and gives each run it finds a level (the
 * signal level at its first click frame), a peak score and a verify level. Runs whose verify level passes
 * Discrimination / 4 + 6 are kept. The signal levels are percentiles of the kept runs' levels. Each threshold is a
 * percentile of the peak scores or verify levels of the runs near its signal level, weighted down with a raised
 * cosine away from it.
 */

import { clampClickPopEliminator, clickFftSize, type ClickPopEliminatorSettings } from './click-pop-eliminator.ts'
import { ClickLevelTracker, clickThresholdAt, clickThresholdTables, detectClicks } from './click-pop-detector.ts'
import { clickVerifyLevel } from './click-pop-filler.ts'

export interface ClickAutoFoundLevels {
  maxDb: number
  minDb: number
  avgDb: number
  maxDetect: number
  avgDetect: number
  minDetect: number
  maxReject: number
  avgReject: number
  minReject: number
}

/** One run the scan kept: its level in dB, its peak detector score, and its verify level. */
interface ClickRun {
  level: number
  peak: number
  verify: number
}

const BUFFER = 0x3000
const OVERLAP = 0x600
const STEP = BUFFER - OVERLAP
const MARGIN = 391
const RUNS_MAX = 10000
/** Selections longer than this are scanned in five 2 s windows around typical levels. */
const WHOLE_SCAN_FRAMES = 0x6baa8
const HALF_WINDOW = 44100
/** Cool Edit's pi, to ten digits. */
const PI = 3.141592654

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const tenths = (x: number) => Math.trunc(x * 10) * 0.1

interface RunState {
  counter: number
  runStart: number
  runLength: number
  smoothed: number
}

/**
 * The level and peak of the run being found on one channel. A run that is skipped before its verify leaves them, so
 * they pass to the next run, and from one scanned window to the next.
 */
interface PendingRun {
  level: number
  peak: number
}

/**
 * Scans frames `lo` to `hi` (inclusive) of `channels` (16-bit scale is applied here) in blocks, as the eliminator
 * does in one pass, and adds each run that passes `keepAbove` to `runs`. Stops once `runs` holds 9990 runs.
 */
function scanRuns(
  channels: readonly Float32Array[],
  sampleRate: number,
  p: ClickPopEliminatorSettings,
  keepAbove: number,
  lo: number,
  hi: number,
  runs: ClickRun[],
  pending: readonly PendingRun[],
): void {
  const count = channels.length
  const stereo = count > 1
  const tables = clickThresholdTables(p)
  const buf = channels.map(() => new Float32Array(BUFFER))
  const scaled = channels.map(() => new Float32Array(BUFFER))
  const read = (pos: number, into: number, n: number) => {
    for (let ch = 0; ch < count; ch++) {
      for (let i = 0; i < n; i++) buf[ch][into + i] = channels[ch][pos + i] ?? 0
    }
  }
  const limit = RUNS_MAX - 10
  const state: RunState[] = [0, 1].map(() => ({
    counter: 0,
    runStart: 0,
    runLength: 0,
    smoothed: 20,
  }))

  let remaining = hi - lo + 1
  let bufStart = lo
  let length = Math.min(remaining, BUFFER)
  read(lo, 0, length)
  remaining -= length
  let first = true

  for (;;) {
    if (!first) {
      const n = Math.min(remaining, STEP)
      read(bufStart + OVERLAP, OVERLAP, n)
      remaining -= n
      length = n + OVERLAP
    }
    first = false
    for (let ch = 0; ch < count; ch++) {
      for (let i = 0; i < BUFFER; i++) scaled[ch][i] = buf[ch][i] * 32768
    }
    const { detect, level } = detectClicks(scaled, 0, length, sampleRate, {
      pulseTrain: p.pulseTrain,
      linkChannels: p.linkChannels,
    })
    state[0].smoothed = 20
    state[1].smoothed = 20

    const finish = (ch: number, s: RunState, abs: number) => {
      const runEnd = abs - s.runLength + 1
      const q = Math.trunc(p.popOversamples / 4)
      const fillStart = s.runStart - q - (stereo ? 0 : 2)
      const fillEnd = p.popOversamples - q + runEnd
      s.counter = 0
      const entry = pending[ch]
      if (stereo) {
        if (!(lo + 10 < s.runStart && runEnd < hi - 4)) return
      } else if (s.runStart >>> 0 <= 10) return
      if (fillEnd <= fillStart) return
      let fft = p.fftAuto ? clickFftSize(Math.trunc((fillEnd - fillStart + 1) * 3.5)) : p.fftSize
      fft = clamp(fft, 16, 1024)
      if (
        !(
          s.runStart - fft > lo &&
          fft + runEnd < hi &&
          (fillEnd - fillStart) >>> 0 < 5000 &&
          runEnd - s.runStart > (p.smoothCrackle ? 0 : 1)
        )
      ) {
        return
      }
      const from = Math.min(fillStart - MARGIN, fillStart - fft - 1)
      const to = Math.max(fillEnd + MARGIN, fft + 1 + fillEnd)
      if (from >= bufStart && to < length + bufStart && s.runStart >= lo && runEnd <= hi) {
        const verify = clickVerifyLevel(buf[ch], s.runStart - bufStart, runEnd - bufStart)
        if (verify > keepAbove) runs.push({ level: entry.level, peak: entry.peak, verify })
      }
      entry.level = 0
      entry.peak = 0
    }

    for (let n = 0; n < length; n++) {
      const abs = bufStart + n
      for (let ch = 0; ch < count; ch++) {
        const s = state[ch]
        const entry = pending[ch]
        const d = detect[ch][n]
        const thr = ch === 0 ? p.sensitivity : clamp(clickThresholdAt(tables.detect, level[ch][n]), 6, 150)
        s.smoothed = thr * 0.1 + s.smoothed * 0.9
        if (d > s.smoothed) {
          if (s.counter === 0) {
            s.runStart = abs
            s.runLength = p.runSize
          }
          // Both channels take the left channel's level.
          if (entry.level === 0) entry.level = level[0][n]
          if (d > entry.peak) entry.peak = d
          if (!stereo) s.smoothed *= 0.25
          s.counter = p.runSize
        } else if (s.counter > 1) {
          if (abs - s.runStart > 3 * p.runSize) {
            s.runLength = p.runSize - s.counter
            finish(ch, s, abs)
          } else s.counter--
        } else if (s.counter === 1) finish(ch, s, abs)
      }
      if (runs.length >= limit) return
    }
    if (length <= OVERLAP) return
    for (let ch = 0; ch < count; ch++) buf[ch].copyWithin(0, length - OVERLAP, length)
    bufStart += length - OVERLAP
    length = OVERLAP
    if (remaining <= 0) return
  }
}

const LEVEL_LO = -90
const LEVEL_STEP = 0.1
const LEVEL_BINS = 1000
const PERCENTILES = [0.05, 0.15, 0.5, 0.85, 0.95]

/** The five percentiles of `levels` on a 0.1 dB histogram from -90 to 10 dB, counting only levels inside it. */
function levelPercentiles(levels: Iterable<number>): number[] {
  const hist = new Int32Array(LEVEL_BINS)
  let total = 0
  for (const v of levels) {
    const bin = Math.trunc((v - LEVEL_LO) / LEVEL_STEP + 0.5)
    if (bin >= 0 && bin < LEVEL_BINS) {
      hist[bin]++
      total++
    }
  }
  let cum = 0
  let i = 0
  return PERCENTILES.map((f) => {
    const target = Math.trunc(total * f)
    while (cum < target) cum += hist[i++]
    return i * LEVEL_STEP + LEVEL_LO
  })
}

/**
 * The fractional bin where the running sum of `hist` passes `target` (reaches it when `orEqual`), or null if it
 * never does.
 */
function histogramPoint(hist: Int32Array, target: number, orEqual: boolean): number | null {
  let cum = 0
  for (let i = 0; i < hist.length; i++) {
    cum += hist[i]
    if (orEqual ? cum >= target : cum > target) return i - 1 + (target - cum + hist[i]) / hist[i]
  }
  return null
}

/** Weighted 100-bin histograms of the runs' peak scores and verify levels. */
function weighted(runs: readonly ClickRun[], weight: (level: number) => number | null) {
  const peaks = new Int32Array(100)
  const verifies = new Int32Array(100)
  let peakTotal = 0
  let verifyTotal = 0
  for (const r of runs) {
    const w = weight(r.level)
    if (w === null) continue
    const a = Math.trunc(r.peak)
    if (a >= 0 && a < 100) {
      peaks[a] += w
      peakTotal += w
    }
    const b = Math.trunc(r.verify)
    if (b >= 0 && b < 100) {
      verifies[b] += w
      verifyTotal += w
    }
  }
  return { peaks, verifies, peakTotal, verifyTotal }
}

const fade = (x: number) => Math.trunc((Math.cos(x * PI) + 1) * 50)

/**
 * The level percentiles of each channel's tracked level, as Cool Edit measures a long selection before it picks the
 * windows to scan: the detector's high-pass, a 0.5 ms / 80 ms tracker, every frame but the last.
 */
function trackedLevels(channels: readonly Float32Array[], sampleRate: number): number[] {
  return levelPercentiles(trackLevels(channels, sampleRate))
}

/** Each frame's tracked level, channel by channel. */
function* trackLevels(channels: readonly Float32Array[], sampleRate: number): Generator<number> {
  for (const [, , lev] of trackedFrames(channels, sampleRate)) yield* lev
}

const POLE = -0.82500388582304
const ZERO_A = 0.91285027895088
const ZERO_B = 0.91215360687215

/** Yields [frame, block offset, levels per channel] for every frame but the last, in blocks of 8192. */
function* trackedFrames(channels: readonly Float32Array[], sampleRate: number): Generator<[number, number, number[]]> {
  const count = Math.min(channels.length, 2)
  const frames = channels[0].length - 1
  const tracker = new ClickLevelTracker(sampleRate, 0.5, 80)
  const head = Math.min(frames, 36)
  const filtered = channels.slice(0, count).map((x) => {
    const out = new Float32Array(head)
    let prev = 0
    for (let i = 0; i < head; i++) {
      const u = x[i] * 32768 - prev * POLE
      out[i] = u * ZERO_A - prev * ZERO_B
      prev = u
    }
    return out
  })
  tracker.start(filtered, 0, head)
  const prev = [0, 0]
  for (let f = 0; f < frames; f++) {
    const lev: number[] = []
    for (let c = 0; c < count; c++) {
      const u = channels[c][f] * 32768 - prev[c] * POLE
      lev.push(tracker.next(c, u * ZERO_A - prev[c] * ZERO_B))
      prev[c] = u
    }
    yield [f, f % 0x2000, lev]
  }
}

/** The frame nearest each target level, checked every 32 frames of each block, after a smoothed distance. */
function probeFrames(channels: readonly Float32Array[], sampleRate: number, targets: readonly number[]): number[] {
  const dist = targets.map(() => 995)
  const best = targets.map(() => 991)
  const pos = targets.map(() => 0)
  for (const [f, idx, lev] of trackedFrames(channels, sampleRate)) {
    for (let k = 0; k < targets.length; k++) {
      if (lev.length === 1) dist[k] = dist[k] * 0.98 + Math.abs(lev[0] - targets[k]) * 0.02
      else
        dist[k] = (dist[k] * 0.99 + Math.abs(lev[0] - targets[k]) * 0.01) * 0.99 + Math.abs(lev[1] - targets[k]) * 0.01
      if ((idx & 31) === 0 && dist[k] < best[k]) {
        best[k] = dist[k]
        pos[k] = f
      }
    }
  }
  return pos
}

/** The histogram point at `power` of the total weight, or `fallback` when no bin reaches it. */
const point = (hist: Int32Array, total: number, power: number, orEqual: boolean, fallback: number) =>
  histogramPoint(hist, Math.trunc(power * total), orEqual) ?? fallback

/**
 * Auto Find All Levels on `channels` (one or two arrays at full scale): the three signal levels in dB and the six
 * thresholds, each truncated to a tenth. Reads Sensitivity, Discrimination, and the run and fill settings.
 */
export function autoFindClickLevels(
  channels: readonly Float32Array[],
  sampleRate: number,
  settings: ClickPopEliminatorSettings,
): ClickAutoFoundLevels {
  const p = clampClickPopEliminator(settings)
  const input = channels.slice(0, 2)
  const frames = input.length ? input[0].length : 0
  const runs: ClickRun[] = []
  const keepAbove = p.discrimination * 0.25 + 6
  const end = frames - 1
  const pending: PendingRun[] = [0, 1].map(() => ({ level: 0, peak: 0 }))
  if (frames > 0 && end <= WHOLE_SCAN_FRAMES) scanRuns(input, sampleRate, p, keepAbove, 0, end, runs, pending)
  else if (frames > 0) {
    const [p1, p2, p3, p4, p5] = trackedLevels(input, sampleRate)
    const targets = [p1 - (p2 - p1) * 0.5, (p3 - p2) * 0.25 + p2, p3, p4 - (p4 - p3) * 0.25, (p5 - p4) * 0.5 + p5]
    for (const at of probeFrames(input, sampleRate, targets)) {
      let lo: number
      let hi: number
      if (at < HALF_WINDOW) [lo, hi] = [0, 2 * HALF_WINDOW]
      else if (at > end - HALF_WINDOW) [lo, hi] = [end - HALF_WINDOW, end]
      else [lo, hi] = [at - HALF_WINDOW, at + HALF_WINDOW]
      scanRuns(input, sampleRate, p, keepAbove, lo, hi, runs, pending)
    }
  }

  const [p1, p2, p3, p4, p5] = levelPercentiles(runs.map((r) => r.level))
  const a = 1 - 1 / (p.discrimination + 8)
  const b = 1 - 1 / (p.discrimination + 1)

  const low = weighted(runs, (lv) => (lv < p3 ? (lv > p2 ? fade((lv - p2) / (p3 - p2)) : 100) : null))
  let minDetect = point(low.peaks, low.peakTotal, a ** 18, true, -4)
  let minReject = point(low.verifies, low.verifyTotal, b ** 3.8, false, -8)

  const mid = weighted(runs, (lv) => {
    if (!(lv > p2 && lv < p4)) return null
    if (lv < p3) return fade((lv - p3) / (p3 - p2))
    if (lv > p3) return fade((lv - p3) / (p4 - p3))
    return 100
  })
  const avgDetect = point(mid.peaks, mid.peakTotal, a ** 10, false, 5)
  const avgReject = point(mid.verifies, mid.verifyTotal, b ** 1.5, false, 9)

  const high = weighted(runs, (lv) => (lv > p3 ? (lv < p4 ? fade((lv - p4) / (p3 - p4)) : 100) : null))
  const maxDetect = point(high.peaks, high.peakTotal, a ** 5, false, 6)
  const maxReject = point(high.verifies, high.verifyTotal, b ** 0.9, false, 10)

  // With no weight below the average level, the detect point is 0 / 0. Cool Edit's compare treats NaN as below 0.
  if (!(minDetect >= 0)) minDetect = avgDetect - 1
  if (!(minReject >= 0)) minReject = avgReject - 1
  return {
    maxDb: p5,
    minDb: p1,
    avgDb: p3,
    maxDetect: tenths(maxDetect),
    avgDetect: tenths(avgDetect),
    minDetect: tenths(minDetect),
    maxReject: tenths(maxReject),
    avgReject: tenths(avgReject),
    minReject: tenths(minReject),
  }
}
