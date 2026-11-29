// Editing a wave block's volume or pan envelope: its end points, and adding, moving and removing points. Each function
// returns a new array and leaves its input alone, so the caller can keep the old one for undo.

import type { EnvelopePoint } from './multitrack.ts'

const clampY = (y: number) => Math.min(1, Math.max(0, y))

/**
 * The envelope's points, or for an empty (flat) envelope the two a new block has in Cool Edit: at its first and last
 * frame, at `flat`.
 */
export function envelopeEnds(points: EnvelopePoint[], length: number, flat: number): EnvelopePoint[] {
  if (points.length >= 2) return points
  const y = points[0]?.y ?? flat
  return [
    { frame: 0, y },
    { frame: Math.max(0, length - 1), y },
  ]
}

/**
 * A point added at block frame `frame` (rounded) and `y` (held to 0..1), in frame order. Cool Edit adds only between
 * the first and last points, and never on a frame that has one, so those return null. Returns the new points and the
 * new point's index.
 */
export function addEnvelopePoint(
  points: readonly EnvelopePoint[],
  frame: number,
  y: number,
): { points: EnvelopePoint[]; index: number } | null {
  const f = Math.round(frame)
  if (points.length < 2 || f <= points[0].frame || f >= points[points.length - 1].frame) return null
  if (points.some((p) => p.frame === f)) return null
  let index = 0
  while (points[index].frame < f) index++
  const out = [...points]
  out.splice(index, 0, { frame: f, y: clampY(y) })
  return { points: out, index }
}

/**
 * The point at `index` moved to `frame` and `y` (held to 0..1). The first and last points keep their frames; an inner
 * point stays at least a frame after the one before it and a frame before the one after it.
 */
export function moveEnvelopePoint(
  points: readonly EnvelopePoint[],
  index: number,
  frame: number,
  y: number,
): EnvelopePoint[] {
  const out = [...points]
  const p = points[index]
  const end = index === 0 || index === points.length - 1
  const f = end
    ? p.frame
    : Math.min(points[index + 1].frame - 1, Math.max(points[index - 1].frame + 1, Math.round(frame)))
  out[index] = { frame: f, y: clampY(y) }
  return out
}

/** The points without the one at `index`. The first and last points can't be removed, so they return the input. */
export function removeEnvelopePoint(points: EnvelopePoint[], index: number): EnvelopePoint[] {
  if (index <= 0 || index >= points.length - 1) return points
  return points.filter((_, i) => i !== index)
}
