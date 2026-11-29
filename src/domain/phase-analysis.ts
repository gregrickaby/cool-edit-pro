export type PhaseAnalysisMode = 'leftRight' | 'midSide' | 'spin'

export interface PhaseAnalysisSettings {
  mode: PhaseAnalysisMode
  normalize: boolean
  /** Frames in the block, a power of 2 from 128 to 65536. */
  samples: number
  /** Spin rate in Hz, at least 1. */
  spinRate: number
}

export const defaultPhaseAnalysisSettings: PhaseAnalysisSettings = {
  mode: 'leftRight',
  normalize: false,
  samples: 512,
  spinRate: 110,
}

/** Holds Samples to a power of 2 from 128 to 65536 and the spin rate to 1 Hz or more. */
export function clampPhaseAnalysisSettings(s: PhaseAnalysisSettings): PhaseAnalysisSettings {
  const samples = Number.isFinite(s.samples)
    ? 2 ** Math.floor(Math.log2(Math.max(128, Math.min(65536, s.samples))))
    : 512
  const spinRate = Number.isFinite(s.spinRate) ? Math.max(1, s.spinRate) : defaultPhaseAnalysisSettings.spinRate
  return { mode: s.mode, normalize: s.normalize, samples, spinRate }
}

/**
 * First frame of the block: centred on the selection, or on the play position when `end` is `start - 1`.
 * `end` of -1 means no selection end, and the centre is then start / 2, as in Cool Edit. Can be negative.
 */
export function phaseAnalysisBlockStart(start: number, end: number, samples: number): number {
  let u = Math.max(end >>> 0, start >>> 0)
  if (u === 0xffffffff) u = 0
  return (((start >>> 0) + u) >>> 1) - Math.trunc(samples / 2)
}

/** Reads `length` frames from `blockStart` as (left, right) pairs, with zeros outside the file. */
export function phaseAnalysisPairs(
  channels: readonly Float32Array[],
  blockStart: number,
  length: number,
  edit: 'both' | 'left' | 'right',
): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(length)
  const right = new Float32Array(length)
  const a = channels[0]
  const b = channels.length > 1 ? channels[1] : channels[0]
  if (!a || !b) return { left, right }
  const useL = channels.length === 1 || edit !== 'right'
  const useR = channels.length === 1 || edit !== 'left'
  for (let i = 0; i < length; i++) {
    const f = blockStart + i
    if (f < 0 || f >= a.length) continue
    if (useL) left[i] = a[f] ?? 0
    if (useR) right[i] = b[f] ?? 0
  }
  return { left, right }
}

export interface PhaseAnalysisView {
  mode: PhaseAnalysisMode
  normalize: boolean
  spinRate: number
  sampleRate: number
  blockStart: number
  /** Plot size in pixels. */
  width: number
  height: number
  /** Axis ranges; yMin is the top edge (1 by default), so up is positive. */
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

export interface PhaseAnalysisPlot {
  /** x, y pixel pairs, one per frame: a polyline starting at the first. */
  points: Int32Array
  /** Pen of each segment, 0..47; spin can give negative values (see `phaseAnalysisPlot`). */
  pens: Int32Array
  /** The float32 scale Cool Edit stores: 1, or 1 / peak with Normalize; times 0.707 when spinning. */
  scale: number
  /** Spin angle after the last frame, in radians. */
  lastAngle: number
}

/** Cool Edit's float-to-int: truncation toward zero, keeping the low 32 bits; NaN and huge values give 0. */
function toInt32Wrapped(v: number): number {
  if (!Number.isFinite(v) || Math.abs(v) >= 2 ** 63) return 0
  const t = Math.trunc(v)
  return Math.abs(t) < 2 ** 31 ? t : Number(BigInt.asIntN(32, BigInt(t)))
}

const TWO_PI = 2 * Math.PI

/**
 * Cool Edit's phase scope for one block. Spin's pen is toInt32Wrapped((left + right + 1) × 24) % 48 with C's remainder, so a
 * sum below -1 gives a negative pen, which in Cool Edit reads memory before its pen table. It is returned as is.
 */
export function phaseAnalysisPlot(left: Float32Array, right: Float32Array, v: PhaseAnalysisView): PhaseAnalysisPlot {
  const n = Math.min(left.length, right.length)
  const xs = v.width / (v.xMax - v.xMin)
  const xo = v.width * 0.5 - (v.xMin + v.xMax) * xs * 0.5
  const ys = v.height / (v.yMax - v.yMin)
  const yo = v.height * 0.5 - (v.yMin + v.yMax) * ys * 0.5
  let scale = 1
  if (v.normalize) {
    let minA = 10000
    let maxA = -10000
    let minB = 10000
    let maxB = -10000
    for (let i = 0; i < n; i++) {
      const a = left[i] ?? 0
      const b = right[i] ?? 0
      if (a < minA) minA = a
      if (a > maxA) maxA = a
      if (b < minB) minB = b
      if (b > maxB) maxB = b
    }
    let m = -minA
    if (m < maxA) m = maxA
    if (m < -minB) m = -minB
    if (m < maxB) m = maxB
    scale = Math.fround(1 / m)
  }
  const spin = v.mode === 'spin'
  if (spin) scale = Math.fround(scale * Math.fround(0.707))
  const step = (v.spinRate * TWO_PI) / v.sampleRate
  let angle = spin ? ((v.blockStart >>> 0) * step) % TWO_PI : 0
  const points = new Int32Array(2 * n)
  const pens = new Int32Array(Math.max(0, n - 1))
  let prevA = 0
  let prevB = 0
  for (let i = 0; i < n; i++) {
    const a = left[i] ?? 0
    const b = right[i] ?? 0
    let x: number
    let y: number
    if (spin) {
      if (i > 0) angle += step
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      x = scale * (a * c + b * s)
      y = scale * (b * c - a * s)
    } else if (v.mode === 'midSide') {
      x = (b - a) * 0.5 * scale
      y = (b + a) * 0.5 * scale
    } else {
      x = scale * b
      y = scale * a
    }
    points[2 * i] = toInt32Wrapped(x * xs + xo)
    points[2 * i + 1] = toInt32Wrapped(y * ys + yo)
    if (i > 0) {
      const p = spin
        ? toInt32Wrapped((a + b + 1) * 24)
        : toInt32Wrapped((Math.atan2(prevB - b, a - prevA) + Math.PI) * 15.278874536821952)
      pens[i - 1] = p % 48
    }
    prevA = a
    prevB = b
  }
  return { points, pens, scale, lastAngle: angle }
}

/** Channel value of Foley's HLS to RGB, with hue in degrees. */
function hlsChannel(m1: number, m2: number, h: number): number {
  const hue = ((h % 360) + 360) % 360
  if (hue < 60) return m1 + ((m2 - m1) * hue) / 60
  if (hue < 180) return m2
  if (hue < 240) return m1 + ((m2 - m1) * (240 - hue)) / 60
  return m1
}

/** The 48 pen colours as Windows COLORREFs (red | green << 8 | blue << 16): hue 7.5° apart, lightness 0.5, saturation 0.75. */
export function phaseAnalysisPenColours(): number[] {
  const l = 120 / 240
  const s = 180 / 240
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s
  const m1 = 2 * l - m2
  const out: number[] = []
  for (let i = 0; i < 48; i++) {
    const h = i * 5 * 1.5
    const r = toInt32Wrapped(hlsChannel(m1, m2, h + 120) * 255)
    const g = toInt32Wrapped(hlsChannel(m1, m2, h) * 255)
    const b = toInt32Wrapped(hlsChannel(m1, m2, h - 120) * 255)
    out.push(r | (g << 8) | (b << 16))
  }
  return out
}

export interface PhaseAnalysisRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PhaseAnalysisRange {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
}

/**
 * The (left, right) sample pair Draw writes for a mouse point in the plot rect, as float32. Left/Right ignores the
 * zoom: the point's place across the rect, held to 0..1, maps to right = 2x - 1 and left = 1 - 2y. Mid/Side runs
 * Cool Edit's own inverse with the ranges Cool Edit stores (-1..1 on both axes by default), which lands outside ±1:
 * left = 2(Y - X) - 2 and right = 2(X + Y), X and Y being the point less the axis offset over the axis scale.
 */
export function phaseAnalysisDrawSample(
  x: number,
  y: number,
  rect: PhaseAnalysisRect,
  range: PhaseAnalysisRange,
  midSide: boolean,
): { left: number; right: number } {
  const fx = Math.fround((x - rect.left) / (rect.right - rect.left))
  const fy = Math.fround((y - rect.top) / (rect.bottom - rect.top))
  if (!midSide) {
    const cx = Math.min(1, Math.max(0, fx))
    const cy = Math.min(1, Math.max(0, fy))
    return { left: Math.fround(-((cy - 0.5) * 2)), right: Math.fround((cx - 0.5) * 2) }
  }
  const sx = 2 / (range.xMax - range.xMin)
  const ox = 1 - (range.xMax + range.xMin) * sx * 0.5
  const sy = 2 / (range.yMax - range.yMin)
  const oy = 1 - (range.yMax + range.yMin) * sy * 0.5
  const ny = (fy - oy) / sy
  const nx = (fx - ox) / sx
  return { left: Math.fround((ny - nx) * 2 - 2), right: Math.fround((nx + ny) * 2) }
}
