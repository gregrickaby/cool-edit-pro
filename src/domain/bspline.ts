// Cool Edit's Spline Curves: a uniform cubic B-spline through x and y, with a ghost point mirrored past each end, so
// the curve starts and ends on the end points. The FFT Filter's graph and the multitrack envelopes both draw it.

export interface SplinePoint {
  x: number
  y: number
}

/** One segment's cubic coefficients (constant, linear, square, cubic) in x and in y, over t from 0 to 1. */
export interface SplineSegment {
  x: number[]
  y: number[]
}

const B_SPLINE_SCALE = 1 / 6

// The cubic coefficients of one B-spline segment through control values a, b, c, d.
function coefficients(a: number, b: number, c: number, d: number): number[] {
  return [
    B_SPLINE_SCALE * (a + 4 * b + c),
    B_SPLINE_SCALE * (3 * c - 3 * a),
    B_SPLINE_SCALE * (3 * a - 6 * b + 3 * c),
    B_SPLINE_SCALE * (3 * b - a - 3 * c + d),
  ]
}

export const polynomial = (k: readonly number[], t: number): number => k[0] + t * (k[1] + t * (k[2] + t * k[3]))

/** One segment per pair of neighbouring points, for two or more points. */
export function splineSegments(points: readonly SplinePoint[]): SplineSegment[] {
  const n = points.length
  const xs = [2 * points[0].x - points[1].x, ...points.map((p) => p.x), 2 * points[n - 1].x - points[n - 2].x]
  const ys = [2 * points[0].y - points[1].y, ...points.map((p) => p.y), 2 * points[n - 1].y - points[n - 2].y]
  const out: SplineSegment[] = []
  for (let i = 1; i < n; i++) {
    out.push({
      x: coefficients(xs[i - 1], xs[i], xs[i + 1], xs[i + 2]),
      y: coefficients(ys[i - 1], ys[i], ys[i + 1], ys[i + 2]),
    })
  }
  return out
}

const BISECTION_STEPS = 60

/**
 * The spline's y where its x equals `x`, holding the first point's y before it and the last point's y after it.
 * The x of a segment never decreases, so a bisection finds it.
 */
export function splineAt(points: readonly SplinePoint[], segments: readonly SplineSegment[], x: number): number {
  if (x <= points[0].x) return points[0].y
  for (const s of segments) {
    if (x > polynomial(s.x, 1)) continue
    let lo = 0
    let hi = 1
    for (let i = 0; i < BISECTION_STEPS; i++) {
      const mid = (lo + hi) / 2
      if (polynomial(s.x, mid) < x) lo = mid
      else hi = mid
    }
    return polynomial(s.y, (lo + hi) / 2)
  }
  return points[points.length - 1].y
}
