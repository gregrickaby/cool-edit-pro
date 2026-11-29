// Smooth Delete: after a cut or delete, the join is filled as one click, as Cool Edit does with Smooth Delete on.

import { fillSingleClick } from './effects/click-pop-fill-single.ts'

/** Frames filled on each side of the join. */
export const SMOOTH_DELETE_HALF_SPAN = 32

/** Frames read around the join: past the fill's reach (fft/2 + fft + 3 for the 32-point FFT), so the result is the same. */
const WINDOW = 128

/**
 * Fills frames `pos - 32` to `pos + 32` of each channel with Fill Single Click (FFT Auto) and returns new channels.
 * A join at the first or last frame, or past the end, returns `channels` as is.
 */
export function smoothJoin(channels: readonly Float32Array[], pos: number): readonly Float32Array[] {
  const length = channels[0]?.length ?? 0
  if (pos <= 0 || pos >= length - 1) return channels
  const lo = Math.max(0, pos - WINDOW)
  const hi = Math.min(length, pos + WINDOW)
  const windows = channels.map((ch) => ch.slice(lo, hi))
  const filled = fillSingleClick(windows, pos - lo - SMOOTH_DELETE_HALF_SPAN, pos - lo + SMOOTH_DELETE_HALF_SPAN, {
    fftSize: 64,
    fftAuto: true,
  })
  return channels.map((ch, i) => {
    const out = ch.slice()
    out.set(filled[i], lo)
    return out
  })
}
