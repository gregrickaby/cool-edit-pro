// Edit > Crossfade in the Multitrack View: volume envelope points written over a time range on the selected blocks.
// A block that ends inside the range fades out, and one that starts inside it fades in.

import { envelopeCurve, type EnvelopePoint, type WaveBlock } from './multitrack.ts'
import { envelopeEnds } from './multitrack-envelope.ts'

/** Linear is an even ramp, sinusoidal a half cosine, and the two logarithmic kinds fall or rise by 40 dB. */
export type CrossfadeKind = 'linear' | 'sine' | 'log-in' | 'log-out'

/** A selected block and the index of the track it is on. */
export interface CrossfadeBlock {
  track: number
  block: WaveBlock
}

/** The curves have this many segments for every second of the overlap, held to the limits below. */
const SEGMENTS_PER_SECOND = 15
const MIN_SEGMENTS = 8
const MAX_SEGMENTS = 30

interface Entry {
  track: number
  block: WaveBlock
  /** Block frames the range covers: the first and the last. */
  first: number
  last: number
  /** Where the first and last of them sit in the range, 0..1. The start's divides by the range's frame count. */
  startFraction: number
  endFraction: number
  fadeIn: boolean
  points: EnvelopePoint[]
}

/**
 * The volume envelopes the crossfade writes on the selected `blocks` over the frames from `start` up to `end`, for
 * each block the range touches, keyed by the block. Frames count in the session at `sampleRate` Hz. On each track
 * the blocks fade in when the range starts nearer the first of their starts than it ends to the last of their ends,
 * else out. A fade takes the envelope's value where it begins (out) or ends (in) as its full level, replaces the
 * block's points over the faded span with the curve's, and keeps the ones outside it. The blocks are left alone.
 */
export function crossfadeEnvelopes(
  blocks: readonly CrossfadeBlock[],
  start: number,
  end: number,
  kind: CrossfadeKind,
  sampleRate: number,
): Map<WaveBlock, EnvelopePoint[]> {
  const rangeStart = start
  const rangeEnd = end - 1
  const out = new Map<WaveBlock, EnvelopePoint[]>()
  if (rangeEnd <= rangeStart) return out
  const touched = blocks.filter(({ block }) => block.start < rangeEnd && rangeStart < block.start + block.length)
  const firstStart = new Map<number, number>()
  const lastEnd = new Map<number, number>()
  for (const { track, block } of touched) {
    firstStart.set(track, Math.min(firstStart.get(track) ?? Infinity, block.start))
    lastEnd.set(track, Math.max(lastEnd.get(track) ?? -Infinity, block.start + block.length - 1))
  }
  const entries: Entry[] = touched.map(({ track, block }) => {
    const from = Math.max(rangeStart, block.start)
    const to = Math.min(block.start + block.length - 1, rangeEnd)
    return {
      track,
      block,
      first: from - block.start,
      last: to - block.start,
      startFraction: (from - rangeStart) / (rangeEnd - rangeStart + 1),
      endFraction: (to - rangeStart) / (rangeEnd - rangeStart),
      fadeIn: Math.abs(rangeStart - (firstStart.get(track) ?? 0)) < Math.abs(rangeEnd - (lastEnd.get(track) ?? 0)),
      points: envelopeEnds(block.volumeEnvelope, block.length, 1).map((p) => ({ frame: p.frame, y: p.y })),
    }
  })
  for (const entry of entries) {
    const level = fadeLevel(entries, entry)
    entry.points = writeFade(entry, level, kind, sampleRate)
    out.set(entry.block, entry.points)
  }
  return out
}

/** The envelope of `entry`'s block at block frame `frame`, as Cool Edit evaluates it: splines past two points. */
function valueAt(entry: Entry, frame: number): number {
  return envelopeCurve(entry.points, 1, entry.block.volumeSplines && entry.points.length > 2)(frame)
}

/**
 * The full level of a fade: among the blocks on the track, for a fade in the envelope at the last covered frame of
 * the one that reaches furthest into the range, and for a fade out at the first covered frame of the one that leaves
 * it first. Cool Edit tracks the winner by the fraction it just took, so a later block has to beat that.
 */
function fadeLevel(entries: readonly Entry[], entry: Entry): number {
  let level = 1
  if (entry.fadeIn) {
    let best = -1
    for (const other of entries) {
      if (other.track !== entry.track || other.endFraction <= best) continue
      best = other.endFraction
      level = valueAt(other, other.last)
    }
  } else {
    let best = 2
    for (const other of entries) {
      if (other.track !== entry.track || other.endFraction >= best) continue
      best = other.startFraction
      level = valueAt(other, other.first)
    }
  }
  return level
}

/** `points` without the ones in block frames `from` to `to`, then with the fade's curve points set in. */
function writeFade(entry: Entry, level: number, kind: CrossfadeKind, sampleRate: number): EnvelopePoint[] {
  const { first, last, startFraction: f0, endFraction: f1, fadeIn } = entry
  const points = entry.points.filter((p) => p.frame < first || p.frame > last)
  const set = (frame: number, y: number) => {
    const p = { frame, y: Math.min(1, Math.max(0, y)) }
    const at = points.findIndex((q) => q.frame >= frame)
    if (at < 0) points.push(p)
    else if (points[at].frame === frame) points[at] = p
    else points.splice(at, 0, p)
  }
  if (kind === 'linear') {
    set(first, level * (fadeIn ? f0 : 1 - f0))
    set(last, level * (fadeIn ? f1 : 1 - f1))
    return points
  }
  const span = last - first
  const segments = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, Math.floor((SEGMENTS_PER_SECOND * span) / sampleRate)))
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const u = f0 + (f1 - f0) * t
    // Cool Edit places the sinusoidal and the first logarithmic fade in with whole-frame division, the others by
    // truncating a product.
    const wholeFrames = first + Math.floor((span * i) / segments)
    const scaled = Math.trunc(span * t + first)
    if (kind === 'sine') {
      set(wholeFrames, ((Math.sin(u * Math.PI + (fadeIn ? -1 : 1) * (Math.PI / 2)) + 1) * level) / 2)
    } else if (kind === 'log-in') {
      const rise = i === 0 && f0 === 0 ? 0 : 10 ** (2 * (u - 1)) * level
      if (fadeIn) set(wholeFrames, rise)
      else set(scaled, Math.sqrt(Math.max(0, 1 - rise * rise)))
    } else {
      const fall = i === segments && f1 === 1 ? 0 : 10 ** (-2 * u) * level
      set(scaled, fadeIn ? Math.sqrt(Math.max(0, 1 - fall * fall)) : fall)
    }
  }
  return points
}
