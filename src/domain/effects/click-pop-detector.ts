/**
 * The first stage of Click/Pop Eliminator: the detect and reject threshold tables, the level tracker, and the
 * click detector. Samples are on Cool Edit's 16-bit scale (full scale is 32768).
 */

/** The nine threshold settings: the detect and reject values at the max, average and min signal levels. */
export interface ClickThresholdSettings {
  maxDetect: number
  avgDetect: number
  minDetect: number
  maxReject: number
  avgReject: number
  minReject: number
  maxThresholdDb: number
  avgThresholdDb: number
  minThresholdDb: number
}

/** The detect and reject thresholds over -100..0 dB, one entry per 0.1 dB. */
export interface ClickThresholdTables {
  detect: Float64Array
  reject: Float64Array
}

const TABLE_SIZE = 1000
/** A spline span is stepped this many times per table entry. */
const SPLINE_STEPS_PER_ENTRY = 1.42
/** Each control point's handles sit this far toward its neighbours. */
const HANDLE = 0.45454545454545453

/**
 * Fills `table` from a uniform cubic B-spline through seven (dB, value) points. Each point gets a handle on each
 * side, so the curve passes close to it. Entries no span reaches stay as they were.
 */
function splineTable(points: readonly (readonly [number, number])[], table: Float64Array): void {
  const xs = [points[0][0]]
  const ys = [points[0][1]]
  for (let k = 1; k < points.length - 1; k++) {
    const [x, y] = points[k]
    const [px, py] = points[k - 1]
    const [nx, ny] = points[k + 1]
    xs.push(x - (x - px) * HANDLE, x, x + (nx - x) * HANDLE)
    ys.push(y - (y - py) * HANDLE, y, y + (ny - y) * HANDLE)
  }
  const last = points[points.length - 1]
  xs.push(last[0])
  ys.push(last[1])
  const steps = Math.trunc(TABLE_SIZE * SPLINE_STEPS_PER_ENTRY)
  for (let i = 0; i + 3 < xs.length; i++) {
    const [x0, x1, x2, x3] = [xs[i], xs[i + 1], xs[i + 2], xs[i + 3]]
    const [y0, y1, y2, y3] = [ys[i], ys[i + 1], ys[i + 2], ys[i + 3]]
    const ax3 = ((x1 - x2) * 3 - x0 + x3) * (1 / 6)
    const ay3 = ((y1 - y2) * 3 - y0 + y3) * (1 / 6)
    const ax2 = (x0 - (x1 + x1) + x2) * 0.5
    const ay2 = (y0 - (y1 + y1) + y2) * 0.5
    const ax1 = (x2 - x0) * 0.5
    const ay1 = (y2 - y0) * 0.5
    const ax0 = (x1 * 4 + x2 + x0) * (1 / 6)
    const ay0 = (y1 * 4 + y2 + y0) * (1 / 6)
    for (let j = 0; j <= steps; j++) {
      const t = j / steps
      const x = ((t * ax3 + ax2) * t + ax1) * t + ax0
      const idx = Math.trunc((x + 100) * 10)
      if (idx >= 0 && idx < TABLE_SIZE) table[idx] = ((t * ay3 + ay2) * t + ay1) * t + ay0
    }
  }
}

/** The spline points for one table: two points extend the min-to-avg slope below, two the avg-to-max slope above. */
function tablePoints(maxValue: number, avgValue: number, minValue: number, p: ClickThresholdSettings) {
  const { maxThresholdDb: maxDb, avgThresholdDb: avgDb, minThresholdDb: minDb } = p
  const below = -120 - minDb
  let at120 = ((minValue - avgValue) / (minDb - avgDb)) * below + minValue
  let at140 = at120 - ((at120 - minValue) / below) * 20
  const above = 20 - maxDb
  let at20 = ((maxValue - avgValue) / (maxDb - avgDb)) * above + maxValue
  let at40 = ((at20 - maxValue) / above) * 20 + at20
  if (at120 < 4) at120 = 4
  if (at140 < 4) at140 = 4
  if (at20 > 60) at20 = 60
  if (at40 > 60) at40 = 60
  return [
    [-140, at140],
    [-120, at120],
    [minDb, minValue],
    [avgDb, avgValue],
    [maxDb, maxValue],
    [20, at20],
    [40, at40],
  ] as const
}

/** Builds the detect and reject tables. Entries the spline doesn't reach are 0. */
export function clickThresholdTables(p: ClickThresholdSettings): ClickThresholdTables {
  const detect = new Float64Array(TABLE_SIZE)
  const reject = new Float64Array(TABLE_SIZE)
  splineTable(tablePoints(p.maxDetect, p.avgDetect, p.minDetect, p), detect)
  splineTable(tablePoints(p.maxReject, p.avgReject, p.minReject, p), reject)
  return { detect, reject }
}

/** A table's threshold at `db`, held to the first and last entries outside -100..0 dB. */
export function clickThresholdAt(table: Float64Array, db: number): number {
  const idx = Math.trunc((db + 100) * 10)
  if (idx < 0) return table[0]
  if (idx >= TABLE_SIZE) return table[TABLE_SIZE - 1]
  return table[idx]
}

const FULL_SCALE_INV = 3.0517578125e-5
const ENV_SMOOTHING = 0.85
const LEVEL_OFFSET_DB = 2.56

const levelDb = (amplitude: number) => Math.log10((amplitude + 1e-10) * FULL_SCALE_INV) * 20 + LEVEL_OFFSET_DB

/** The signal level in dB that the thresholds are read at: a smoothed peak with a fast attack and slow release. */
export class ClickLevelTracker {
  readonly #release: number
  readonly #attack: number
  readonly #env: number[] = [0, 0]
  readonly #level: number[] = [-96, -96]

  /** The detector's tracker has a 0.2 ms attack and a 300 ms release. Find Threshold Levels uses 0.5 ms and 80 ms. */
  constructor(sampleRate: number, attackMs = 0.2, releaseMs = 300) {
    this.#release = 0.01 ** (1 / (sampleRate * releaseMs * 0.001))
    this.#attack = 0.01 ** (1 / (sampleRate * attackMs * 0.001))
  }

  /** Starts each channel's level at the peak of its first frames. */
  start(input: readonly Float32Array[], offset: number, frames: number): void {
    for (let c = 0; c < Math.min(input.length, 2); c++) {
      let peak = 0
      for (let i = frames - 1; i >= 0; i--) {
        const a = Math.abs(input[c][offset + i])
        if (a > peak) peak = a
      }
      this.#level[c] = levelDb(peak)
    }
  }

  /** Feeds one sample to channel `c` (0 is left, any other the right) and returns its level in dB. */
  next(c: number, x: number): number {
    const k = c === 0 ? 0 : 1
    this.#env[k] = Math.abs(x) * (1 - ENV_SMOOTHING) + this.#env[k] * ENV_SMOOTHING
    const target = levelDb(this.#env[k])
    const level = this.#level[k]
    this.#level[k] =
      target > level ? (1 - this.#attack) * (target - level) + level : (target - level) * (1 - this.#release) + level
    return this.#level[k]
  }
}

/** The detector's high-pass: a pole and a zero just inside the unit circle. */
const POLE = -0.82500388582304
const ZERO_A = 0.91285027895088
const ZERO_B = 0.91215360687215
const SHORT_RUN = 26
const LONG_RUN = 100
const FLOOR = 1e-5
/** A click within this many frames of a stronger one is part of the same click. */
const PULSE_THRESHOLD = 35

/**
 * The two running means a pass divides by: the third difference over 26 samples and the four-sample sum over 100.
 * Each sample's score is the larger of the two squared ratios.
 */
class RunningScore {
  #diff = 0
  #sum = 0
  #diffTotal = 0
  #sumTotal = 0
  readonly #diffRing = new Float64Array(SHORT_RUN)
  readonly #sumRing = new Float64Array(LONG_RUN)
  #diffAt = 0
  #sumAt = 0

  score(diff: number, sum: number): number {
    this.#diff = diff * 0.8 + this.#diff * 0.2
    this.#sum = this.#sum * 0.4 + sum * 0.6
    this.#diffTotal = this.#diffTotal - this.#diffRing[this.#diffAt] + this.#diff
    this.#diffRing[this.#diffAt] = this.#diff
    this.#diffAt = (this.#diffAt + 1) % SHORT_RUN
    this.#sumTotal = this.#sumTotal - this.#sumRing[this.#sumAt] + this.#sum
    this.#sumRing[this.#sumAt] = this.#sum
    this.#sumAt = (this.#sumAt + 1) % LONG_RUN
    let diffMean = this.#diffTotal * (1 / SHORT_RUN)
    if (diffMean < FLOOR) diffMean = FLOOR
    let sumMean = this.#sumTotal * 0.01
    if (sumMean < FLOOR) sumMean = FLOOR
    const r1 = diff / diffMean
    const r2 = sum / sumMean
    const a1 = r1 * r1
    const a2 = r2 * r2
    return a1 > a2 ? a1 : a2
  }
}

export interface ClickDetectorOptions {
  pulseTrain: boolean
  linkChannels: boolean
}

export interface ClickDetection {
  /** Each frame's click score. */
  detect: Float32Array[]
  /** Each frame's signal level in dB. */
  level: Float32Array[]
}

/** Blends a forward score into a backward one: up to 1.75 times the smaller of the two. */
function blend(backward: number, forward: number): number {
  const hi = backward > forward ? backward : forward
  const cap = Math.fround((backward < forward ? backward : forward) * 1.75)
  return hi < cap ? hi : cap
}

function backwardPass(x: (i: number) => number, frames: number, out: Float32Array): void {
  const run = new RunningScore()
  let u = 0
  let v = 0
  let p1 = 0
  let p2 = 0
  for (let n = frames - 1; n >= 0; n--) {
    const xi = x(n - 1)
    const uNew = xi - POLE * u
    const vNew = ZERO_A * uNew - ZERO_B * u
    const diff = Math.abs(p2 - p1 * 3 + v * 3 - vNew) * FULL_SCALE_INV
    const sum = Math.abs(xi + p2 + p1 + v) * 6.103515625e-5
    p2 = p1
    p1 = Math.fround(v)
    v = vNew
    u = uNew
    out[n] = run.score(diff, sum)
  }
}

function forwardPass(
  x: (i: number) => number,
  frames: number,
  c: number,
  tracker: ClickLevelTracker,
  out: Float32Array,
  level: Float32Array,
): void {
  const run = new RunningScore()
  let u = 0
  let v1 = 0
  let v2 = 0
  let v3 = 0
  for (let n = 0; n < frames; n++) {
    const uNew = x(n) - POLE * u
    const v = ZERO_A * uNew - ZERO_B * u
    u = uNew
    const diff = Math.abs(v3 - v2 * 3 + v1 * 3 - v) * FULL_SCALE_INV
    const sum = Math.abs(x(n + 1) + v3 + v2 + v1) * 6.103515625e-5
    level[n] = tracker.next(c, v)
    v3 = v2
    v2 = v1
    v1 = Math.fround(v)
    const score = run.score(diff, sum)
    if (n < 2) continue
    const f = Math.fround(score)
    const w = n - 2
    let best = blend(out[w], f)
    for (const step of [2, 4, 8, 16]) {
      const g = n < frames - step ? blend(out[w + step], f) : 0
      if (!(best > g)) best = g
    }
    out[w] = best
  }
}

interface ClickGroup {
  first: number
  last: number
  /** The frame of the group's highest score. */
  at: number
  peak: number
}

/** Groups the frames that score over 35, merging any within 5 frames of the last. Undefined past 350 groups. */
function clickGroups(score: Float32Array): ClickGroup[] | undefined {
  const groups: ClickGroup[] = []
  let bestAt = 0
  for (let n = 0; n < score.length; n++) {
    const s = score[n]
    if (!(s > PULSE_THRESHOLD)) continue
    if (groups.length === 0) {
      groups.push({ first: n, last: n, at: n, peak: s })
      continue
    }
    const prev = groups[groups.length - 1]
    if (n - prev.last < 5) {
      prev.last = n
      if (s > prev.peak) {
        prev.peak = s
        bestAt = n
      }
    } else {
      if (bestAt !== 0) prev.at = bestAt
      bestAt = 0
      groups.push({ first: n, last: n, at: n, peak: s })
    }
    if (groups.length > 350) return undefined
  }
  return groups
}

const MAX_HARMONIC = 20

/**
 * Clears clicks that repeat at a steady interval of 21 to 2000 frames with steady peaks, such as the ticks of a
 * pulse train, so they aren't taken for clicks.
 */
function clearPulseTrains(score: Float32Array): void {
  const groups = clickGroups(score)
  if (!groups) return
  const count = groups.length
  for (let j = 0; j < count - 3; j++) {
    const origin = groups[j].at
    for (let m = j + 1; m < count; m++) {
      const interval = groups[m].at - origin
      if (interval > 2000) break
      if (interval <= 20) continue
      let tolerance = interval * 0.015
      if (groups[j].first !== 0) {
        const r = groups[j].last / groups[j].first
        if (!(tolerance > r)) tolerance = r
      }
      if (tolerance < 1.04) tolerance = 1.04
      const maxGap = Math.max(Math.trunc(interval / 50), 3)
      const hits = new Int32Array(MAX_HARMONIC)
      const peaks = new Float64Array(MAX_HARMONIC)
      peaks[0] = groups[j].peak
      let lastHit = m + 1
      let top = 0
      for (let k = Math.max(j - 4, 0); k < count; k++) {
        const offset = groups[k].at - origin
        const ratio = offset / interval
        const h = Math.trunc(ratio + 0.5)
        if (offset < -tolerance) continue
        if (ratio > 19) break
        if (!(Math.abs(ratio - h) * interval < tolerance)) continue
        if (k - lastHit > maxGap) break
        hits[h]++
        if (groups[k].peak > peaks[h]) peaks[h] = groups[k].peak
        if (h > top) top = h
        lastHit = k
      }
      let zeros = 0
      for (let e = 2; e <= top; e++) {
        if (hits[e] !== 0) {
          zeros = 0
          continue
        }
        zeros++
        if (zeros >= 2) {
          top = e
          break
        }
      }
      if (top < 1) continue
      let total = 0
      let used = 0
      let highest = 0
      for (let e = 1; e <= top; e++) {
        if (hits[e] === 0) continue
        total += peaks[e]
        used++
        if (peaks[e] > highest) highest = peaks[e]
      }
      if (used === 0) continue
      const mean = (total + peaks[0]) / (used + 1)
      const a = highest / mean
      const b = peaks[0] / mean
      if ((a > b ? a : b) > 1.49) continue
      if ((highest + highest + mean) * 0.3333333333333333 < 19) continue
      if (used < 4) continue
      let lastCleared = m
      for (let g = 0; g < count; g++) {
        const offset = groups[g].at - origin
        const ratio = offset / interval
        const h = Math.trunc(ratio + 0.5)
        if (offset < -tolerance) continue
        if (h > top) break
        if (g - lastCleared > maxGap) break
        if (!(Math.abs(ratio - h) * interval < tolerance)) continue
        score.fill(0, groups[g].first, groups[g].last + 1)
        lastCleared = g
      }
    }
  }
}

/**
 * Scores each frame of `frames` frames from `offset` in `input` (one array per channel, 16-bit scale) for clicks,
 * and gives the signal level at each. The passes read one frame before and one after; outside the arrays they read
 * 0. Pulse Train clears steady trains of clicks. Link Channels, in stereo, scales each side's score by 1.05 to the
 * power of the other's.
 */
export function detectClicks(
  input: readonly Float32Array[],
  offset: number,
  frames: number,
  sampleRate: number,
  options: ClickDetectorOptions,
): ClickDetection {
  const channels = input.length
  const detect = input.map(() => new Float32Array(frames))
  const level = input.map(() => new Float32Array(frames))
  const tracker = new ClickLevelTracker(sampleRate)
  tracker.start(input, offset, Math.min(frames, 36))
  for (let c = 0; c < channels; c++) {
    const data = input[c]
    const x = (i: number) => data[offset + i] ?? 0
    backwardPass(x, frames, detect[c])
    forwardPass(x, frames, c, tracker, detect[c], level[c])
  }
  if (options.pulseTrain) for (const d of detect) clearPulseTrains(d)
  if (options.linkChannels && channels === 2) {
    const [l, r] = detect
    for (let n = 1; n < frames - 1; n++) {
      const right = r[n]
      r[n] = 1.05 ** l[n] * right
      l[n] = 1.05 ** right * l[n]
    }
  }
  return { detect, level }
}

export interface ClickThresholdLevels {
  maxDb: number
  minDb: number
  avgDb: number
}

/** Cool Edit truncates each level to a tenth of a dB. */
const tenths = (db: number) => Math.trunc(db * 10) * 0.1

/**
 * Find Threshold Levels Only: the highest, lowest and mean signal level of `input` (one array per channel, full
 * scale 1.0), through the detector's high-pass and a level tracker with a 0.5 ms attack and an 80 ms release. In
 * stereo the max and min are over both channels and the mean is the mean of the two. Cool Edit measures every frame
 * but the last, so this needs two frames and returns null with fewer.
 */
export function findClickThresholdLevels(
  input: readonly Float32Array[],
  sampleRate: number,
): ClickThresholdLevels | null {
  const channels = Math.min(input.length, 2)
  const frames = channels ? input[0].length - 1 : 0
  if (frames < 1) return null
  const scaled = input.slice(0, channels).map((x) => x.subarray(0, frames).map((v) => v * 32768))
  const tracker = new ClickLevelTracker(sampleRate, 0.5, 80)
  const head = Math.min(frames, 36)
  const filtered = scaled.map((x) => {
    const out = new Float32Array(head)
    let prev = 0
    for (let i = 0; i < head; i++) {
      const u = x[i] - prev * POLE
      out[i] = u * ZERO_A - prev * ZERO_B
      prev = u
    }
    return out
  })
  tracker.start(filtered, 0, head)
  let max = -200
  let min = 20
  let mean = 0
  for (let c = 0; c < channels; c++) {
    const x = scaled[c]
    let prev = 0
    let lo = 20
    let hi = -200
    let sum = 0
    for (let i = 0; i < frames; i++) {
      const u = x[i] - prev * POLE
      const level = tracker.next(c, u * ZERO_A - prev * ZERO_B)
      prev = u
      if (level < lo) lo = level
      if (hi < level) hi = level
      sum += level
    }
    if (c === 0 || lo < min) min = lo
    if (c === 0 || hi > max) max = hi
    mean = c === 0 ? sum / frames : (mean + sum / frames) * 0.5
  }
  return { maxDb: tenths(max), minDb: tenths(min), avgDb: tenths(mean) }
}
