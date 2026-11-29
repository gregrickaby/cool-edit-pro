import type { Channels } from '../audio.ts'
import { hostFft } from '../fft.ts'

/** Clip Restoration's settings, in the dialog's units. */
export interface ClipRestorationSettings {
  /** FFT Size, 8 to 128: the FFT path's block, and the margin it keeps from each end of the selection. */
  fftSize: number
  /** Minimum Run Size, 1 to 20: the fewest samples in a row at a peak that count as a clip. */
  minRunSize: number
  /** Input Attenuation, -100 to 100 dB, applied to the whole selection before the repair. */
  attenuationDb: number
  /** Use FFT: long runs are rebuilt from the spectrum around them instead of a spline. */
  useFft: boolean
  /** Overall Level Overhead, 0 to 50 %: how far under the peak a sample still counts as clipped. */
  overheadPercent: number
}

/** The settings Cool Edit starts with. */
export const CLIP_RESTORATION_DEFAULTS: ClipRestorationSettings = {
  fftSize: 32,
  minRunSize: 1,
  attenuationDb: 0,
  useFft: false,
  overheadPercent: 1,
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Holds each setting to the dialog's limits, as Cool Edit does before it runs. */
export function clampClipRestorationSettings(s: ClipRestorationSettings): ClipRestorationSettings {
  return {
    fftSize: clamp(Math.trunc(s.fftSize), 8, 128),
    minRunSize: clamp(Math.trunc(s.minRunSize), 1, 20),
    attenuationDb: clamp(s.attenuationDb, -100, 100),
    useFft: s.useFft,
    overheadPercent: clamp(s.overheadPercent, 0, 50),
  }
}

/** A named Clip Restoration preset. */
export interface ClipRestorationPreset {
  readonly name: string
  readonly settings: ClipRestorationSettings
}

/**
 * Reads a preset string: name, version 3, then FFT size, minimum run, attenuation, Use FFT and overhead. The factory
 * strings stop after the attenuation, so Use FFT reads off and the overhead 1 %, as the dialog fills them.
 */
export function parseClipRestorationPreset(text: string): ClipRestorationPreset | undefined {
  const parts = text.split(',')
  const [name, version, ...fields] = parts
  if (name === undefined || version !== '3' || fields.length < 3) return undefined
  const v = fields.map(Number)
  if (v.some((n) => !Number.isFinite(n))) return undefined
  const [fftSize = 32, minRunSize = 1, attenuationDb = 0, useFft = 0, overheadPercent = 1] = v
  return {
    name,
    settings: clampClipRestorationSettings({
      fftSize,
      minRunSize,
      attenuationDb,
      useFft: useFft !== 0,
      overheadPercent,
    }),
  }
}

/** Cool Edit's three factory presets. */
export const CLIP_RESTORATION_FACTORY_PRESETS: readonly ClipRestorationPreset[] = [
  'Restore Normal,3,32,1,0',
  'Restore Lightly Clipped,3,48,1,-4',
  'Restore Heavily Clipped,3,32,1,-12',
].map((t) => {
  const p = parseClipRestorationPreset(t)
  if (!p) throw new Error(`bad preset ${t}`)
  return p
})

const f32 = Math.fround
const F4 = 4
const F3 = 3
const HALF = 0.5
/** Cool Edit's min and max scan starts at -30000 and 30000 on its 16-bit scale. */
const SCAN_SEED = 30000 / 32768
const ONE_POINT_22 = 1.22
const NOISE_GAIN = f32(1.1)
const TWO_PI_SHORT = 6.283185307
const PI_SHORT = 3.1415926535
const HP_FEEDBACK = 0.06757460136911
const HP_IN = 0.46674648661613
const HP_PREV = 0.46567891201476
const FIR_MAX_TAPS = 1200
/** The FFT path's spline joins scale the low-passed slope by this. */
const SPLINE_SLOPE = 0.75

/**
 * The run of clipped samples after `from`: indices `s..e` all within `thr` of the peak on one side, ended by a sample
 * that isn't, or by a sample clipped on the other side. A run that's still open at the end isn't returned.
 */
function findRun(
  x: Float32Array,
  from: number,
  count: number,
  min: number,
  max: number,
  minRun: number,
  thr: number,
): [number, number] | undefined {
  if (count <= 1) return undefined
  const hiLim = f32(max - thr)
  const loLim = min + thr
  let hi = 0
  let lo = 0
  let normal = 0
  let s = 0
  let e = 0
  for (let i = from; i < from + count; i++) {
    const v = read(x, i)
    if (v >= hiLim && v <= max) {
      if (lo >= minRun) return [s, e]
      if (hi >= minRun && normal > 0) return [s, e]
      if (hi === 0) s = i
      hi++
      e = i
      normal = 0
      lo = 0
    } else if (loLim >= v && v >= min) {
      if (hi >= minRun) return [s, e]
      if (lo >= minRun && normal > 0) return [s, e]
      if (lo === 0) s = i
      lo++
      normal = 0
      e = i
      hi = 0
    } else {
      normal++
      if (hi >= minRun || lo >= minRun) return [s, i - 1]
      hi = 0
      lo = 0
    }
  }
  return undefined
}

/** Samples outside the selection read as 0: Cool Edit reads past each end of the selection, and the app has no audio there. */
function read(x: Float32Array, i: number): number {
  return i >= 0 && i < x.length ? (x[i] ?? 0) : 0
}

function readRange(x: Float32Array, from: number, count: number): Float32Array {
  const out = new Float32Array(Math.max(0, count))
  for (let k = 0; k < count; k++) out[k] = read(x, from + k)
  return out
}

/** A residual level around a run: the misfit of each sample against a parabola through the three before it. */
function residualRms(x: Float32Array, a: number, b: number): number {
  const g = readRange(x, a, b - a + 1)
  const n = b - a - 2
  let sum = 0
  for (let k = 0; k < n; k++) {
    const g0 = g[k] ?? 0
    const g1 = g[k + 1] ?? 0
    const g2 = g[k + 2] ?? 0
    const g3 = g[k + 3] ?? 0
    const d1 = (g1 * F4 - g0 * F3 - g2) * HALF * 3
    const d2 = (g2 + g0 - (g1 + g1)) * HALF * 9
    const r = d1 + d2 + g0 - g3
    sum += r * r
  }
  return Math.sqrt(sum / n)
}

/** A Blackman-windowed sinc of `taps` taps for cutoff `fc` (a fraction of the rate, doubled), unnormalized. */
function blackmanSinc(fc: number, taps: number): Float32Array {
  const out = new Float32Array(taps)
  const q = 1 / fc
  const m = taps - 1
  const h = Math.trunc(m / 2)
  const q2 = q + q
  for (let i = 0; i < taps; i++) {
    const k = i - h
    const arg = ((k / h) * m * Math.PI) / q2
    const s = arg !== 0 ? Math.sin(arg) / arg : 1
    const c2 = Math.cos(((k + k) / h) * Math.PI) * 0.08
    const c1 = Math.cos((k / h) * Math.PI) * 0.5
    const w = c2 + c1 + 0.42
    out[i] = f32((w * s) / q)
  }
  return out
}

/** The end slopes of a long run, from the low-passed samples a few frames outside each end. */
function longRunSlopes(x: Float32Array, s: number, e: number): [number, number] {
  const iv = e - s
  const l1 = iv + 2
  const n = 2 * iv + 3
  const nc = Math.min(n, FIR_MAX_TAPS)
  const coef = blackmanSinc(2 / (iv + 1), nc + 1)
  const total = 2 * n + iv + 49
  const f = readRange(x, s - n - 24, total)
  const outCount = total - 2 * n
  const o = new Float32Array(outCount)
  const base = n + 1 - Math.trunc(nc / 2)
  for (let j = 0; j < outCount; j++) {
    let acc = 0
    for (let k = 0; k < nc - 1; k++) acc += (coef[k + 1] ?? 0) * (f[base + j + k] ?? 0)
    o[j] = f32(acc)
  }
  const at = (i: number): number => o[i] ?? 0
  const m1 = (at(l1 + 28) * F4 - at(l1 + 27) * F3 - at(l1 + 29)) * HALF * l1
  const d = (at(21) * F4 - at(20) * F3 - at(22)) * HALF
  const c = (at(22) + at(20) - 2 * at(21)) * HALF * 4
  return [(d + c) * l1, m1]
}

/** Rebuilds clipped samples s..e with a cubic between the samples on either side, plus some of the texture before it. */
function splineRepair(
  x: Float32Array,
  s: number,
  e: number,
  min: number,
  max: number,
  thr: number,
  range: number,
): void {
  const iv = e - s
  const l1 = iv + 2
  const p = readRange(x, s - 3, iv + 7)
  const at = (i: number): number => p[i] ?? 0
  const m0a = ((at(1) * F4 - at(0) * F3 - at(2)) * HALF + (at(0) + at(2) - (at(1) + at(1))) * HALF * 4) * l1
  const m1a = (at(l1 + 3) * F4 - at(l1 + 2) * F3 - at(l1 + 4)) * HALF * l1
  const m0b = ((at(2) * F4 - at(1) * F3 - at(3)) * HALF + (at(1) + at(3) - (at(2) + at(2))) * HALF * 4) * l1
  const m1b = (at(l1 + 2) * F4 - at(l1 + 1) * F3 - at(l1 + 3)) * HALF * l1
  const y0 = at(2)
  const y1 = at(l1 + 2)
  const g = l1 * 0.005
  let m0: number
  let m1: number
  if (y0 > 0) {
    m0 = m0b > m0a ? m0b : m0a
    m1 = m1b < m1a ? m1b : m1a
  } else {
    m0 = m0b < m0a ? m0b : m0a
    m1 = m1b > m1a ? m1b : m1a
  }
  const lim = f32(max - thr)
  const lo = thr + min
  if (at(l1 + 3) >= lim || at(l1 + 4) >= lim) m1 = m1b * ONE_POINT_22
  if (lo >= at(l1 + 3) || lo >= at(l1 + 4)) m1 = m1b * ONE_POINT_22
  if (at(0) >= lim || at(1) >= lim) m0 = m0b * ONE_POINT_22
  if (lo >= at(0) || lo >= at(1)) m0 = m0b * ONE_POINT_22

  const r = residualRms(x, s - 7, s - 1) / range + residualRms(x, e + 1, e + 7) / range
  if (Math.pow(r, 0.75) * 2.9 + g > 1 && l1 > 3) {
    if (l1 > 16) {
      ;[m0, m1] = longRunSlopes(x, s, e)
    } else {
      const k = Math.pow(10, (l1 / (Math.pow(l1, 1.3) * (1 / 45) + 8)) * (1 / 11))
      const a = k * at(3)
      const c = (y1 + y0 - (a + a)) * 0.5
      const d = (a * 4 - y0 * F3 - y1) * 0.5
      m0 = d + d
      m1 = (c * 4 + d) * 2
    }
  }

  const ca = (y0 - y1) * 2 + m1 + m0
  const cb = (y1 - y0) * 3 - (m0 + m0) - m1
  for (let j = 0; j <= l1; j++) {
    const t = j / l1
    p[j + 2] = f32(((t * ca + cb) * t + m0) * t + y0)
  }

  if (l1 > 7 && r > 0.05) {
    const w0 = readRange(x, s - l1 - 20, l1 + 18)
    let z = 0
    for (let i = 0; i < l1 + 10; i++) {
      const v = (w0[i] ?? 0) - z * HP_FEEDBACK
      w0[i] = f32(v * HP_IN - z * HP_PREV)
      z = v
    }
    const gain = Math.min(1, (l1 - 8) * 0.0625)
    const win = Math.min(l1, 24)
    const half = Math.trunc(win / 2)
    for (let q = 0; q <= l1; q++) {
      let frac: number
      if (q < half) frac = q / win
      else if (q < l1 - half) frac = 0.5
      else frac = (q + win - l1) / win
      const w = (Math.cos(frac * TWO_PI_SHORT + PI_SHORT) + 1) * 0.5
      p[q + 1] = f32(Math.pow(w, 0.2) * (w0[q + 10] ?? 0) * gain * NOISE_GAIN + at(q + 1))
    }
  }
  for (let k = 1; k <= l1 + 3; k++) {
    const i = s - 3 + k
    if (i >= 0 && i < x.length) x[i] = at(k)
  }
}

/** One block's spectrum: magnitude over the block size and phase, for bins 0 to half the block. */
interface Spectrum {
  readonly mag: Float64Array
  readonly phase: Float64Array
}

/** The spectrum of `n` samples from `from` under a Hann window that leaves out both zero ends. */
function analyse(x: Float32Array, from: number, n: number): Spectrum {
  const half = Math.trunc(n / 2)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    const w = (Math.cos((2 * (k + 1) * PI_SHORT) / (n + 1) + PI_SHORT) + 1) * 0.5
    re[k] = w * read(x, from + k)
  }
  hostFft(re, im, 1)
  const mag = new Float64Array(half + 1)
  const phase = new Float64Array(half + 1)
  mag[0] = (re[0] ?? 0) / n
  phase[0] = im[0] ?? 0
  for (let k = 1; k <= half; k++) {
    const r = re[k] ?? 0
    const i = im[k] ?? 0
    phase[k] = Math.atan2(i, r)
    mag[k] = Math.sqrt(i * i + r * r) / n
  }
  return { mag, phase }
}

/**
 * The middle sample of the block a spectrum gives back. Bins 0 and 1 are cleared, but not bin 1's mirror, as in the
 * Cool Edit. Writes `re` and `im` in place; they keep the last block between calls, which matters only for an odd size.
 */
function synthesize(mag: Float64Array, phase: Float64Array, re: Float64Array, im: Float64Array): number {
  const n = re.length
  const half = Math.trunc(n / 2)
  for (let k = 1; k < half; k++) {
    const m = mag[k] ?? 0
    const p = phase[k] ?? 0
    const r = Math.cos(p) * m
    const i = Math.sin(p) * m
    re[k] = r
    im[k] = i
    re[n - k] = r
    im[n - k] = -i
  }
  re[half] = Math.cos(phase[half] ?? 0) * (mag[half] ?? 0)
  im[half] = Math.sin(phase[half] ?? 0) * (mag[half] ?? 0)
  re[0] = 0
  im[0] = 0
  re[1] = 0
  im[1] = 0
  hostFft(re, im, -1)
  return re[half] ?? 0
}

/** A windowed-sinc low pass of `2 * half + 1` taps at sample `at`. */
function lowPassAt(x: Float32Array, at: number, half: number): number {
  const n1 = half + 1
  const step = PI_SHORT / n1
  let acc = 0
  for (let j = -half; j <= half; j++) {
    let w = 1
    if (j !== 0) {
      const arg = j * step
      w = (Math.cos((j * PI_SHORT) / n1) + 1) * (Math.sin(arg) / arg) * 0.5
    }
    acc = read(x, at + j) * w + acc
  }
  return acc / n1
}

const slopeAt = (x: Float32Array, at: number, half: number): number =>
  lowPassAt(x, at, half) - lowPassAt(x, at - 1, half) + (lowPassAt(x, at + 1, half) - lowPassAt(x, at, half))

/** A cubic from `y` with start slope `m0` to `y1` with end slope `m1`, as Horner coefficients. */
function hermite(y: number, y1: number, m0: number, m1: number): (v: number) => number {
  const a = (y - y1) * 2 + m1 + m0
  const b = (y1 - y) * 3 - (m0 + m0) - m1
  return (v) => ((v * a + b) * v + m0) * v + y
}

/**
 * Rebuilds clipped samples s..e from the spectrum: the phase of each bin advances from its rate before the run to its
 * rate after it, the magnitudes move from the block before to the block after, and a low-passed spline carries the
 * lowest frequencies. Writes `x` in place, and `re` and `im` as scratch.
 */
function fftRepair(x: Float32Array, s: number, e: number, re: Float64Array, im: Float64Array): void {
  const n = re.length
  const h = Math.trunc(n / 2)
  const q = Math.trunc(n / 4)
  const run = e - s
  const len = 2 * q + h + run
  const steps = 2 * q + 2 * h + 1 + run
  const p0 = s - 2 * q - h
  const a = analyse(x, s - h - q - 1, n)
  const b = analyse(x, s - q - h, n)
  const c = analyse(x, q + e, n)
  const d = analyse(x, q + 1 + e, n)

  const before = new Float64Array(h + 1)
  const after = new Float64Array(h + 1)
  for (let k = 0; k < h; k++) {
    const r0 = (b.phase[k] ?? 0) - (a.phase[k] ?? 0)
    let r1 = (d.phase[k] ?? 0) - (c.phase[k] ?? 0)
    if (r0 + PI_SHORT < r1) r1 -= TWO_PI_SHORT
    if (r1 < r0 - PI_SHORT) r1 += TWO_PI_SHORT
    before[k] = r0
    after[k] = r1
  }
  before[h] = PI_SHORT
  after[h] = PI_SHORT
  const mag = b.mag.slice()
  const phase = b.phase.slice()
  mag[h] = a.mag[h] ?? 0
  phase[h] = a.phase[h] ?? 0
  const advance = (t: number): void => {
    for (let k = 0; k <= h; k++) {
      mag[k] = ((d.mag[k] ?? 0) - (a.mag[k] ?? 0)) / (steps + 1) + (mag[k] ?? 0)
      phase[k] = (1 - t) * (before[k] ?? 0) + t * (after[k] ?? 0) + (phase[k] ?? 0)
    }
  }

  const first = -synthesize(b.mag, b.phase, re, im)
  for (let j = 1; j <= steps; j++) advance(j / (steps + 1))
  const last = -synthesize(mag, phase, re, im)
  // Every bin but the top one starts again from the block before the run; the top one keeps its advanced state.
  for (let k = 0; k < h; k++) {
    mag[k] = b.mag[k] ?? 0
    phase[k] = b.phase[k] ?? 0
  }

  const half = q - 1
  const y0 = read(x, p0 + q)
  const y1 = lowPassAt(x, p0 + q + h - 1, half)
  const y2 = lowPassAt(x, p0 + q + len + 1, half)
  const y3 = read(x, p0 + q + h + len)
  const span = 2 * q + 3 + run
  const g0 = slopeAt(x, p0 + q, half) * h * 0.5
  const g1 = slopeAt(x, p0 + q + h - 1, half)
  const g2 = slopeAt(x, p0 + q + len + 1, half)
  const g3 = slopeAt(x, p0 + q + h + len, half) * h * 0.5
  const rampIn = hermite(y0, y1, g0, h * g1 * SPLINE_SLOPE)
  const middle = hermite(y1, y2, span * g1 * SPLINE_SLOPE, span * g2 * SPLINE_SLOPE)
  const rampOut = hermite(y2, y3, h * g2 * SPLINE_SLOPE, g3)

  for (let i = q; i < q + steps; i++) {
    const u = (i - q) / (steps - 1)
    let w = 1
    let low: number
    if (i < q + h) {
      w = (i - q) / (h - 1)
      low = rampIn(w)
    } else if (len + q < i) {
      const v = (i - len - q - 1) / (h - 1)
      w = 1 - v
      low = rampOut(v)
    } else {
      low = middle((i - q - h + 1) / (2 * q + 2 + run))
    }
    const mid = synthesize(mag, phase, re, im)
    const at = p0 + i
    if (at >= 0 && at < x.length) x[at] = f32((u * last + first * (1 - u) + mid + low) * w + (1 - w) * (x[at] ?? 0))
    advance(u)
  }
}

/**
 * Finds and repairs each clipped run of one channel between `start` and `end`, in place. Repairs feed the later
 * searches. `re` and `im` are the FFT path's synthesis block.
 */
function restoreChannel(
  x: Float32Array,
  start: number,
  end: number,
  s: ClipRestorationSettings,
  re: Float64Array,
  im: Float64Array,
): void {
  const count = end - start - 1
  if (count <= 1) return
  let max = -SCAN_SEED
  let min = SCAN_SEED
  for (let i = start + 1; i < start + 1 + count; i++) {
    const v = read(x, i)
    if (v > max) max = v
    if (v < min) min = v
  }
  const range = f32(max - min)
  const peak = max > -min ? max : -min
  const thr = f32(peak * s.overheadPercent * 0.01)
  let run = findRun(x, start + 1, count, min, max, s.minRunSize, thr)
  while (run) {
    const [rs, rend] = run
    if (s.useFft && rend - rs >= Math.trunc((s.fftSize * 3) / 4)) fftRepair(x, rs, rend, re, im)
    else splineRepair(x, rs, rend, min, max, thr, range)
    run = findRun(x, rend + 2, end - (rend + 1) - 1, min, max, s.minRunSize, thr)
  }
}

/**
 * Clip Restoration: finds runs of samples held at the peak and redraws them. Cool Edit works on a 16-bit scale; every
 * step here scales with the signal, so full scale 1.0 gives the same samples, apart from the scan's starting min and
 * max, which are scaled to match.
 */
export function applyClipRestoration(
  channels: Channels,
  _sampleRate: number,
  settings: ClipRestorationSettings,
): Float32Array[] {
  const s = clampClipRestorationSettings(settings)
  const out = channels.map((c) => c.slice())
  const n = out[0]?.length ?? 0
  const margin = s.useFft ? s.fftSize : 4
  const start = margin
  const end = n - 1 - margin
  if (end <= start) return out
  const gain = Math.abs(s.attenuationDb) < 0.01 ? 1 : Math.pow(10, s.attenuationDb * 0.05)
  if (gain !== 1) for (const x of out) for (let i = 0; i < x.length; i++) x[i] = f32((x[i] ?? 0) * gain)
  // Cool Edit keeps one synthesis block for the whole run, across channels.
  const re = new Float64Array(s.fftSize)
  const im = new Float64Array(s.fftSize)
  for (const x of out) restoreChannel(x, start, end, s, re, im)
  return out
}

/** What Gather Statistics Now shows for one channel. */
export interface ClipStatistics {
  /** The lowest sample, at most 30000 / 32768 as Cool Edit's scan starts there. */
  readonly min: number
  /** The highest sample, at least -30000 / 32768. */
  readonly max: number
  /** Samples within the overhead of the max or the min. A sample within both counts twice, as in Cool Edit. */
  readonly clippedCount: number
  /** The clipped count over the frames scanned, in percent, rounded to three decimals as the dialog shows it. */
  readonly clippedPercent: number
}

/**
 * Gather Statistics Now, per channel. Like Cool Edit it scans the selection's frames but the last one, and gives
 * nothing for a selection of fewer than three frames.
 */
export function clipRestorationStatistics(channels: Channels, overheadPercent: number): ClipStatistics[] | undefined {
  const count = (channels[0]?.length ?? 0) - 1
  if (count < 2) return undefined
  const overhead = clamp(overheadPercent, 0, 50)
  return channels.map((x) => {
    let max = -SCAN_SEED
    let min = SCAN_SEED
    for (let i = 0; i < count; i++) {
      const v = x[i] ?? 0
      if (v > max) max = v
      if (v < min) min = v
    }
    const peak = -min < max ? max : -min
    const thr = f32(peak * overhead * 0.01)
    const hi = max - thr
    const lo = thr + min
    let clipped = 0
    for (let i = 0; i < count; i++) {
      const v = x[i] ?? 0
      if (v >= hi && v <= max) clipped++
      if (lo >= v && v >= min) clipped++
    }
    return {
      min,
      max,
      clippedCount: clipped,
      clippedPercent: Math.trunc((clipped / count) * 100000 + 0.5) / 1000,
    }
  })
}
