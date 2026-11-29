// Pure math behind the dialog graphs: value to pixel mapping, grid ticks, control point editing, and curve sampling.

import { clamp } from './common.ts'

export interface Axis {
  min: number
  max: number
  /** `log` needs `min` above 0. */
  scale: 'linear' | 'log'
}

export interface Pt {
  x: number
  y: number
}

const unit = (axis: Axis, v: number) =>
  axis.scale === 'log'
    ? Math.log(Math.min(Math.max(v, axis.min), axis.max) / axis.min) / Math.log(axis.max / axis.min)
    : (v - axis.min) / (axis.max - axis.min)

/** The pixel of a value on a span that starts at `start` and is `size` long. `invert` puts `max` at the start (y axes). */
export function valueToPx(axis: Axis, v: number, start: number, size: number, invert = false): number {
  const t = unit(axis, v)
  return start + (invert ? 1 - t : t) * size
}

/** The value at a pixel. The reverse of `valueToPx`, clamped to the axis. */
export function pxToValue(axis: Axis, px: number, start: number, size: number, invert = false): number {
  const raw = (px - start) / size
  const t = Math.min(Math.max(invert ? 1 - raw : raw, 0), 1)
  return axis.scale === 'log' ? axis.min * (axis.max / axis.min) ** t : axis.min + t * (axis.max - axis.min)
}

/** Grid lines on the octaves of `base`, going up from it, as Cool Edit labels frequency (55, 110, 220...). */
export function octaveTicks(min: number, max: number, base = 55): number[] {
  const out: number[] = []
  let v = base
  while (v < min) v *= 2
  for (; v <= max; v *= 2) out.push(v)
  return out
}

/** Round tick values (1, 2 or 5 times a power of ten) that give about `target` lines. */
export function linearTicks(min: number, max: number, target = 8): number[] {
  const raw = (max - min) / Math.max(1, target)
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 5, 10].find((m) => m * pow >= raw * 0.999) ?? 10) * pow
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.round(v / step) * step)
  return out
}

/** The index of the point nearest to (x, y) within `radius`, or -1. */
export function nearestIndex(points: readonly Pt[], x: number, y: number, radius: number): number {
  let best = -1
  let bestD = radius * radius
  points.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2
    if (d <= bestD) {
      best = i
      bestD = d
    }
  })
  return best
}

export interface MoveBounds {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  /** The first and last points keep their x. */
  lockEnds?: boolean
}

/** Moves one point, keeps the list sorted by x, and returns the point's new index. Doesn't change its input. */
export function movePoint(
  points: readonly Pt[],
  index: number,
  to: Pt,
  b: MoveBounds,
): { points: Pt[]; index: number } {
  const end = b.lockEnds && (index === 0 || index === points.length - 1)
  const x = end ? points[index].x : Math.min(Math.max(to.x, b.xMin), b.xMax)
  const y = Math.min(Math.max(to.y, b.yMin), b.yMax)
  const rest = points.filter((_, i) => i !== index)
  let at = rest.findIndex((p) => p.x > x)
  if (at < 0) at = rest.length
  if (b.lockEnds) at = Math.min(Math.max(at, 1), rest.length - 1)
  if (end) at = index === 0 ? 0 : rest.length
  rest.splice(at, 0, { x, y })
  return { points: rest, index: at }
}

/** Adds a point in x order and returns its index. */
export function insertPoint(points: readonly Pt[], p: Pt): { points: Pt[]; index: number } {
  const next = [...points]
  let at = next.findIndex((q) => q.x > p.x)
  if (at < 0) at = next.length
  next.splice(at, 0, { ...p })
  return { points: next, index: at }
}

/** Drops a point, but never leaves fewer than `min` points. */
export function removePoint(points: readonly Pt[], index: number, min = 2): Pt[] {
  return points.length <= min ? [...points] : points.filter((_, i) => i !== index)
}

/** The value of the curve at `x`. Points are sorted by x. Outside them the curve holds its end values. */
export function curveValue(points: readonly Pt[], x: number, spline: boolean): number {
  const n = points.length
  if (n === 0) return 0
  if (n === 1 || x <= points[0].x) return points[0].y
  if (x >= points[n - 1].x) return points[n - 1].y
  let i = 0
  while (i < n - 2 && points[i + 1].x <= x) i++
  const a = points[i]
  const b = points[i + 1]
  const dx = b.x - a.x
  if (dx <= 0) return b.y
  const t = (x - a.x) / dx
  if (!spline) return a.y + t * (b.y - a.y)
  const slope = (j: number) => {
    const lo = points[Math.max(j - 1, 0)]
    const hi = points[Math.min(j + 1, n - 1)]
    return hi.x === lo.x ? 0 : (hi.y - lo.y) / (hi.x - lo.x)
  }
  const t2 = t * t
  const t3 = t2 * t
  return (
    (2 * t3 - 3 * t2 + 1) * a.y +
    (t3 - 2 * t2 + t) * dx * slope(i) +
    (-2 * t3 + 3 * t2) * b.y +
    (t3 - t2) * dx * slope(i + 1)
  )
}

/** `count` points along the curve from `xMin` to `xMax`, for drawing. */
export function curveSamplesBetween(
  points: readonly Pt[],
  spline: boolean,
  xMin: number,
  xMax: number,
  count = 160,
): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i < count; i++) {
    const x = xMin + ((xMax - xMin) * i) / (count - 1)
    out.push({ x, y: curveValue(points, x, spline) })
  }
  return out
}

/** Stretches the points' x from a graph of `from` seconds to one of `to` seconds. */
export function rescaleX(points: readonly Pt[], from: number, to: number): Pt[] {
  const k = from > 0 && to > 0 ? to / from : 1
  return points.map((p) => ({ x: p.x * k, y: p.y }))
}

/** Moves a point. The first and last points keep their time. Returns the new points and the point's new index. */
export function moveEnvelopePoint(
  points: readonly Pt[],
  index: number,
  to: Pt,
  bounds: MoveBounds,
): { points: Pt[]; index: number } {
  return movePoint(points, index, to, { ...bounds, lockEnds: true })
}

/**
 * The curve to draw. Straight lines join the points, or a cubic through them when `spline` is on.
 * The spline stays inside `yMin` to `yMax`. `perSegment` is how many samples one segment gets.
 */
export function curveSamples(
  points: readonly Pt[],
  spline: boolean,
  yMin: number,
  yMax: number,
  perSegment = 24,
): Pt[] {
  if (!spline || points.length < 3) return points.map((p) => ({ ...p }))
  const n = points.length
  const slope = (i: number) => {
    const a = points[Math.max(0, i - 1)]
    const b = points[Math.min(n - 1, i + 1)]
    return b.x - a.x > 0 ? (b.y - a.y) / (b.x - a.x) : 0
  }
  const out: Pt[] = []
  for (let i = 0; i < n - 1; i++) {
    const p = points[i]
    const q = points[i + 1]
    const dx = q.x - p.x
    out.push({ ...p })
    if (dx <= 0) continue
    const m0 = slope(i) * dx
    const m1 = slope(i + 1) * dx
    for (let k = 1; k < perSegment; k++) {
      const t = k / perSegment
      const t2 = t * t
      const t3 = t2 * t
      const y = (2 * t3 - 3 * t2 + 1) * p.y + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * q.y + (t3 - t2) * m1
      out.push({ x: p.x + t * dx, y: clamp(y, yMin, yMax) })
    }
  }
  out.push({ ...points[n - 1] })
  return out
}

/**
 * The curve's value at each of `xs`. Straight lines between points, or with `spline` a cubic through them.
 * `yLog` interpolates the logarithm of the value, for axes drawn on a log scale.
 */
export function sampleCurve(points: readonly Pt[], spline: boolean, xs: readonly number[], yLog = false): Pt[] {
  const n = points.length
  if (n === 0) return []
  const to = (v: number) => (yLog ? Math.log(v) : v)
  const from = (v: number) => (yLog ? Math.exp(v) : v)
  const px = points.map((p) => p.x)
  const py = points.map((p) => to(p.y))
  const slope = (i: number) => {
    if (n < 3) return n === 2 ? (py[1] - py[0]) / (px[1] - px[0] || 1) : 0
    const a = Math.max(i - 1, 0)
    const b = Math.min(i + 1, n - 1)
    return (py[b] - py[a]) / (px[b] - px[a] || 1)
  }
  return xs.map((x0) => {
    const x = clamp(x0, px[0], px[n - 1])
    let i = 0
    while (i < n - 2 && x > px[i + 1]) i++
    if (n === 1) return { x: x0, y: from(py[0]) }
    const dx = px[i + 1] - px[i]
    const t = dx > 0 ? (x - px[i]) / dx : 0
    if (!spline) return { x: x0, y: from(py[i] + t * (py[i + 1] - py[i])) }
    const t2 = t * t
    const t3 = t2 * t
    const y =
      (2 * t3 - 3 * t2 + 1) * py[i] +
      (t3 - 2 * t2 + t) * dx * slope(i) +
      (-2 * t3 + 3 * t2) * py[i + 1] +
      (t3 - t2) * dx * slope(i + 1)
    return { x: x0, y: from(y) }
  })
}
