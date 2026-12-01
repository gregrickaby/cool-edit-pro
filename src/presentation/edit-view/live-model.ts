// The view rules for a recording drawn as it comes in: where it is, how wide the first view is, and what the
// view is clamped against while the take is still short.

import { liveLength, type LiveLayout, type LiveTake } from './live-take.ts'
import type { View } from '../waveform.ts'

/** Seconds across the first view of a take into an empty file. */
export const LIVE_SPAN_SECONDS = 10

const fileFrames = (layout: LiveLayout) => layout.file[0]?.length ?? 0

/** True when the take starts a new file, or goes into one with no frames. */
export const liveStartsEmpty = (layout: LiveLayout): boolean => fileFrames(layout) === 0

/** The first view of such a take: from the start, about `LIVE_SPAN_SECONDS` across. */
export function liveStartView(sampleRate: number, width: number): View {
  return { start: 0, spp: (LIVE_SPAN_SECONDS * sampleRate) / width }
}

/**
 * The length the view is clamped against: the take's display length plus one view (`viewFrames`) of room, so the
 * view can page ahead of the record point instead of being held with it at the right edge.
 */
export function liveClampLength(layout: LiveLayout, take: LiveTake, viewFrames: number): number {
  return liveLength(layout, take) + viewFrames
}

/** The channels drawn: the file's, since a take keeps the file's channel count, or the take's for a new take. */
export const liveChannels = (layout: LiveLayout, take: LiveTake): number => layout.file.length || take.channels

/** The frame the take has reached, where the record line is drawn and the view follows. */
export const recordPoint = (layout: LiveLayout, take: LiveTake): number => layout.at + take.length
