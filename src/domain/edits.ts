// Pure edit operations on channel buffers. Each applies to every channel and returns new buffers.

import type { Channels } from './audio.ts'

export interface Range {
  start: number
  end: number
}

export function clampRange(a: number, b: number, length: number): Range {
  const c = (x: number) => Math.min(length, Math.max(0, Math.round(x)))
  const x = c(a)
  const y = c(b)
  return x <= y ? { start: x, end: y } : { start: y, end: x }
}

/** Copies samples `start` to `end` (exclusive) of each channel. */
export function copyRange(src: Channels, start: number, end: number): Float32Array[] {
  return src.map((c) => c.slice(start, end))
}

/** Swaps samples `start` to `end` for `clip`, which needs one array per channel of `src`. */
export function replaceRange(src: Channels, start: number, end: number, clip: Channels): Float32Array[] {
  return src.map((c, i) => {
    const part = clip[i]
    const out = new Float32Array(c.length - (end - start) + part.length)
    out.set(c.subarray(0, start), 0)
    out.set(part, start)
    out.set(c.subarray(end), start + part.length)
    return out
  })
}

/**
 * Where a recording in progress lands when it is saved, so the view can draw it early. `at` and `replaced` are in
 * frames: the take starts at `at` and swaps the `replaced` frames after it. `file` is empty for a new take.
 */
export interface LiveLayout {
  file: readonly Float32Array[]
  at: number
  replaced: number
  lanes: readonly number[]
}

/**
 * Swaps samples `start` to `end` for `clip` in the channels listed in `lanes` (one clip array per lane).
 * The other channels are kept as they are when the length doesn't change, and get silence in its place when it does,
 * so every channel stays the same length.
 */
export function replaceInLanes(
  src: Channels,
  lanes: readonly number[],
  start: number,
  end: number,
  clip: Channels,
): Float32Array[] {
  const frames = clip.length ? clip[0].length : 0
  const same = frames === end - start
  const silence = new Float32Array(frames)
  return src.map((c, i) => {
    const k = lanes.indexOf(i)
    if (k < 0 && same) return c.slice()
    return replaceRange([c], start, end, [k < 0 ? silence : clip[k]])[0]
  })
}

/** Zeroes samples `start` to `end` in the channels listed in `lanes`. */
export function silenceLanes(src: Channels, lanes: readonly number[], start: number, end: number): Float32Array[] {
  return src.map((c, i) => {
    const out = c.slice()
    if (lanes.includes(i)) out.fill(0, start, end)
    return out
  })
}

export function removeRange(src: Channels, start: number, end: number): Float32Array[] {
  return replaceRange(
    src,
    start,
    end,
    src.map(() => new Float32Array(0)),
  )
}

export function keepRange(src: Channels, start: number, end: number): Float32Array[] {
  return copyRange(src, start, end)
}

/** Joins chunks, in order, into one new buffer per channel. Every chunk has the same channel count. */
export function concat(parts: readonly Channels[]): Float32Array[] {
  const count = parts.length ? parts[0].length : 0
  return Array.from({ length: count }, (_, ch) => {
    const out = new Float32Array(parts.reduce((n, p) => n + p[ch].length, 0))
    let offset = 0
    for (const p of parts) {
      out.set(p[ch], offset)
      offset += p[ch].length
    }
    return out
  })
}
