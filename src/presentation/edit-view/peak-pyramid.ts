// A min/max summary of a channel at several block sizes, like Cool Edit's .pk files,
// so drawing a zoomed-out view reads blocks instead of every sample.

import { computePeaks, type View } from '../waveform.ts'

export const BLOCK_SIZES = [256, 4096, 65536] as const

// One [min, max] pair per block, finest level first.
export type PeakPyramid = Float32Array[]

const pyramids = new WeakMap<Float32Array, PeakPyramid>()

export function buildPyramid(samples: Float32Array): PeakPyramid {
  const levels: PeakPyramid = []
  let prev: Float32Array | null = null
  let prevSize = 1
  for (const size of BLOCK_SIZES) {
    const count = Math.ceil(samples.length / size)
    const level = new Float32Array(count * 2)
    const per = size / prevSize
    for (let k = 0; k < count; k++) {
      let min = Infinity
      let max = -Infinity
      if (prev) {
        const end = Math.min(prev.length / 2, (k + 1) * per)
        for (let j = k * per; j < end; j++) {
          if (prev[j * 2] < min) min = prev[j * 2]
          if (prev[j * 2 + 1] > max) max = prev[j * 2 + 1]
        }
      } else {
        const end = Math.min(samples.length, (k + 1) * size)
        for (let i = k * size; i < end; i++) {
          const s = samples[i]
          if (s < min) min = s
          if (s > max) max = s
        }
      }
      level[k * 2] = min
      level[k * 2 + 1] = max
    }
    levels.push(level)
    prev = level
    prevSize = size
  }
  return levels
}

// Built once per array; an edit makes a new array, and the old pyramid goes with the old array.
export function pyramidFor(samples: Float32Array): PeakPyramid {
  let p = pyramids.get(samples)
  if (!p) {
    p = buildPyramid(samples)
    pyramids.set(samples, p)
  }
  return p
}

const range = new Float32Array(2)

function scan(samples: Float32Array, pyramid: PeakPyramid, lo: number, hi: number, level: number): void {
  if (lo >= hi) return
  if (level < 0) {
    for (let i = lo; i < hi; i++) {
      const s = samples[i]
      if (s < range[0]) range[0] = s
      if (s > range[1]) range[1] = s
    }
    return
  }
  const size = BLOCK_SIZES[level]
  const first = Math.ceil(lo / size)
  const last = Math.floor(hi / size)
  if (first >= last) {
    scan(samples, pyramid, lo, hi, level - 1)
    return
  }
  scan(samples, pyramid, lo, first * size, level - 1)
  const blocks = pyramid[level]
  for (let k = first; k < last; k++) {
    if (blocks[k * 2] < range[0]) range[0] = blocks[k * 2]
    if (blocks[k * 2 + 1] > range[1]) range[1] = blocks[k * 2 + 1]
  }
  scan(samples, pyramid, last * size, hi, level - 1)
}

// Same output as computePeaks: [min, max] pairs, one per pixel column.
export function pyramidPeaks(samples: Float32Array, view: View, width: number): Float32Array {
  const pyramid = pyramidFor(samples)
  const out = new Float32Array(width * 2)
  for (let x = 0; x < width; x++) {
    const a = Math.floor(view.start + x * view.spp)
    const b = Math.min(samples.length, Math.max(a + 1, Math.floor(view.start + (x + 1) * view.spp)))
    if (a >= samples.length) break
    range[0] = Infinity
    range[1] = -Infinity
    scan(samples, pyramid, Math.max(0, a), b, BLOCK_SIZES.length - 1)
    out[x * 2] = range[0]
    out[x * 2 + 1] = range[1]
  }
  return out
}

// Up to this many samples in view, a direct scan takes about a millisecond, so no pyramid is built.
const DIRECT_SCAN_SAMPLES = 2 ** 20

// A range this short is scanned directly; a longer one reads the pyramid, built once per array.
const RANGE_DIRECT_SAMPLES = 4096

/**
 * The min and max of `samples` over [lo, hi), clamped to the array, written to `out[0]` and `out[1]` (in place).
 * An empty range gives Infinity and -Infinity.
 */
export function rangeOf(samples: Float32Array, lo: number, hi: number, out: Float32Array): void {
  const a = Math.max(0, lo)
  const b = Math.min(samples.length, hi)
  range[0] = Infinity
  range[1] = -Infinity
  if (b - a <= RANGE_DIRECT_SAMPLES) {
    for (let i = a; i < b; i++) {
      const s = samples[i]
      if (s < range[0]) range[0] = s
      if (s > range[1]) range[1] = s
    }
  } else {
    scan(samples, pyramidFor(samples), a, b, BLOCK_SIZES.length - 1)
  }
  out[0] = range[0]
  out[1] = range[1]
}

/** True once a pyramid exists for `samples`. */
export function hasPyramid(samples: Float32Array): boolean {
  return pyramids.has(samples)
}

/**
 * The peaks of a view: a direct scan when zoomed in, the pyramid when zoomed out. Same output as `computePeaks`, but
 * an edit only pays for a pyramid build once the view is zoomed out far enough to need one.
 */
export function viewPeaks(samples: Float32Array, view: View, width: number): Float32Array {
  return view.spp * width <= DIRECT_SCAN_SAMPLES
    ? computePeaks(samples, view, width)
    : pyramidPeaks(samples, view, width)
}
