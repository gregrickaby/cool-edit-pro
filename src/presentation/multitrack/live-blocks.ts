// The blocks a take will become in the Multitrack View, worked out while it records: where each armed track's block
// starts, how long it is, and which take channels it shows. It mirrors `Multitrack.record`, so the real blocks that
// appear at Stop land where the drawn ones were.

import type { RecordInput } from '../../domain/multitrack.ts'
import type { LiveTake } from '../edit-view/live-take.ts'
import type { View } from '../waveform.ts'

/** What `liveBlocks` reads from the session. */
export interface LiveSession {
  tracks: readonly { armed: boolean; input: RecordInput }[]
  cursor: number
  range: { start: number; end: number } | null
  sampleRate: number
}

/** A block drawn on an armed track. `channels` are the take channels it shows, top lane first. */
export interface LiveBlock {
  track: number
  start: number
  length: number
  channels: number[]
}

/** Session frames a take of `frames` frames at `takeRate` fills: the resampler's output length. */
export function conformedLength(frames: number, takeRate: number, sessionRate: number): number {
  return takeRate === sessionRate ? frames : Math.floor((frames * sessionRate) / takeRate + 0.2)
}

function channelsFor(input: RecordInput, takeChannels: 1 | 2): number[] {
  if (takeChannels < 2 || input.channel === 'stereo') return takeChannels < 2 ? [0] : [0, 1]
  return [input.channel === 'left' ? 0 : 1]
}

/**
 * The blocks `take` makes on the armed tracks, in track order. A time range sets the start and cuts the length, as a
 * punch-in does. An empty take, or no armed track, gives none. The 16-bit rounding of an input doesn't show.
 */
export function liveBlocks(session: LiveSession, take: LiveTake, takeRate: number): LiveBlock[] {
  const full = conformedLength(take.length, takeRate, session.sampleRate)
  const length = session.range ? Math.min(full, session.range.end - session.range.start) : full
  if (length <= 0) return []
  const start = session.range?.start ?? session.cursor
  const out: LiveBlock[] = []
  session.tracks.forEach((t, track) => {
    if (t.armed) out.push({ track, start, length, channels: channelsFor(t.input, take.channels) })
  })
  return out
}

/**
 * [min, max] pairs, one per pixel column, of take channel `ch` as a block shows it. `view` counts frames from the
 * block's start at the session rate, and maps to take frames by the rate ratio. Columns past the block's `length`
 * (default: the whole take) get min above max, so a drawer skips them.
 */
export function liveBlockPeaks(
  take: LiveTake,
  takeRate: number,
  sessionRateHz: number,
  ch: number,
  view: View,
  width: number,
  length = conformedLength(take.length, takeRate, sessionRateHz),
): Float32Array {
  const out = new Float32Array(width * 2)
  const ratio = takeRate / sessionRateHz
  const piece = new Float32Array(2)
  for (let x = 0; x < width; x++) {
    const a = Math.floor(view.start + x * view.spp)
    if (a >= length) {
      out[x * 2] = Infinity
      out[x * 2 + 1] = -Infinity
      continue
    }
    const b = Math.min(length, Math.max(a + 1, Math.floor(view.start + (x + 1) * view.spp)))
    const lo = Math.floor(a * ratio)
    take.range(ch, lo, Math.max(lo + 1, Math.floor(b * ratio)), piece)
    out[x * 2] = piece[0]
    out[x * 2 + 1] = piece[1]
  }
  return out
}
