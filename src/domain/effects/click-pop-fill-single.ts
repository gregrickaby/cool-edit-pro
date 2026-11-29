// Click/Pop Eliminator's Fill Single Click Now: the selection is filled as one click, in each channel, with no
// verify.

import { fillClick } from './click-pop-filler.ts'

export interface FillSingleClickSettings {
  readonly fftSize: number
  readonly fftAuto: boolean
}

/** The longest selection, in frames from start to end, that gets filled; one more and nothing happens. */
const FILL_SINGLE_MAX_SPAN = 4999

/**
 * The fill's FFT size: the setting, or with FFT Auto the power of 2 at or under 0.95 times the selected frames,
 * held to 16..1024.
 */
export function singleClickFftSize(frames: number, p: FillSingleClickSettings): number {
  if (!p.fftAuto) return Math.trunc(p.fftSize)
  const x = Math.min(Math.max(Math.trunc(frames * 0.95), 16), 1024)
  return 2 ** Math.trunc(Math.log2(x))
}

/**
 * Fills frames `start` to `end` (inclusive) of each channel as one click and returns new channels of the same
 * length. The FFT size comes from the selected frames. A selection more than 5000 frames long is cut to the 5000
 * around its middle; one exactly 5000 frames apart (start to end) is left alone. Frames up to `fft / 2 + 1` past each
 * end change too. Frames outside the file read as 0.
 */
export function fillSingleClick(
  channels: readonly Float32Array[],
  start: number,
  end: number,
  p: FillSingleClickSettings,
): Float32Array[] {
  const out = channels.map((ch) => ch.slice())
  const fft = singleClickFftSize(end - start + 1, p)
  if (end - start > 5000) {
    const mid = Math.trunc((start + end) / 2)
    start = mid - 2500
    end = mid + 2499
  }
  if (end - start > FILL_SINGLE_MAX_SPAN) return out
  const half = Math.trunc(fft / 2)
  const first = start - half - fft - 1
  const count = end + half + fft + 3 - first
  for (const ch of out) {
    const buf = new Float32Array(count)
    for (let i = 0; i < count; i++) buf[i] = ch[first + i] ?? 0
    fillClick(buf, start - first, end - first, fft)
    const lo = Math.max(0, -first)
    const hi = Math.min(count, ch.length - first)
    if (hi > lo) ch.set(buf.subarray(lo, hi), first + lo)
  }
  return out
}
