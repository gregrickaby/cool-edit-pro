// The view logic of the multitrack Loop Duplicate dialog (Cool Edit's dialog 200).

import { parseTimeAs } from '../waveform.ts'

export const LOOP_DUPLICATE_ID = { ok: 1, times: 3524, noGaps: 2001, evenly: 2002, spacing: 3525 } as const

/** The most copies one run makes. */
export const MAX_LOOP_COPIES = 1000

/**
 * The dialog's count and, with Evenly Spaced, its spacing in frames from a decimal time. Null when the count isn't a
 * whole number from 1 to 1000, or the spacing isn't a time of at least one frame.
 */
export function readLoopDuplicate(
  timesText: string,
  evenly: boolean,
  spacingText: string,
  sampleRate: number,
): { times: number; spacing?: number } | null {
  const text = timesText.trim()
  if (!/^\d+$/.test(text)) return null
  const times = Number(text)
  if (times < 1 || times > MAX_LOOP_COPIES) return null
  if (!evenly) return { times }
  const spacing = parseTimeAs('decimal', spacingText, sampleRate)
  return spacing !== null && spacing >= 1 ? { times, spacing: Math.round(spacing) } : null
}
