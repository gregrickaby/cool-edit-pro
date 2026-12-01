// A recording in progress, kept as the blocks that arrived with min/max levels built as they come in, so the wave
// view can draw the take (and the file around it) as it will be saved without rescanning it every frame.

import type { LiveLayout } from '../../domain/edits.ts'
import type { View } from '../waveform.ts'
import { BLOCK_SIZES, rangeOf } from './peak-pyramid.ts'

export type { LiveLayout }

const TOP_LEVEL = BLOCK_SIZES.length - 1

/** Blocks of a take, with min/max levels at the pyramid's block sizes. Samples are never copied. */
export class LiveTake {
  readonly #channels: 1 | 2
  #length = 0
  // One entry per pushed block: that block's channels. `#starts` holds each block's first frame.
  readonly #blocks: Float32Array[][] = []
  readonly #starts: number[] = []
  // [track][level]: [min, max] pairs. A track is a channel, or the (L+R)/2 mix after the channels of a stereo take.
  readonly #levels: Float32Array[][]
  #min = Infinity
  #max = -Infinity

  constructor(channels: 1 | 2) {
    this.#channels = channels
    const tracks = channels === 2 ? 3 : 1
    this.#levels = Array.from({ length: tracks }, () => BLOCK_SIZES.map(() => new Float32Array(0)))
  }

  get length(): number {
    return this.#length
  }

  get channels(): 1 | 2 {
    return this.#channels
  }

  /** Adds a block, one array per channel. The arrays are kept by reference, so the caller mustn't change them. */
  push(block: Float32Array[]): void {
    if (block.length !== this.#channels) throw new Error('A block needs one array per channel.')
    const frames = block[0].length
    if (block.some((c) => c.length !== frames)) throw new Error('A block needs the same length in every channel.')
    if (frames === 0) return
    const base = this.#length
    this.#blocks.push(block)
    this.#starts.push(base)
    this.#length += frames
    for (let t = 0; t < this.#levels.length; t++) {
      const levels = this.#levels[t]
      for (let l = 0; l < levels.length; l++)
        levels[l] = this.#grown(levels[l], Math.ceil(this.#length / BLOCK_SIZES[l]))
      for (let i = 0; i < frames; i++) {
        const s = t < this.#channels ? block[t][i] : (block[0][i] + block[1][i]) / 2
        for (let l = 0; l < levels.length; l++) {
          const size = BLOCK_SIZES[l]
          const g = base + i
          const k = Math.floor(g / size) * 2
          const level = levels[l]
          if (g % size === 0) {
            level[k] = s
            level[k + 1] = s
          } else {
            if (s < level[k]) level[k] = s
            if (s > level[k + 1]) level[k + 1] = s
          }
        }
      }
    }
  }

  // Doubles the capacity, so pushes stay cheap however long the take gets.
  #grown(level: Float32Array, blocks: number): Float32Array {
    if (level.length >= blocks * 2) return level
    const next = new Float32Array(Math.max(blocks * 2, level.length * 2))
    next.set(level)
    return next
  }

  /**
   * Writes the min and max of channel `ch` over frames [lo, hi), clamped to the take, to `out[0]` and `out[1]` (in
   * place). `'mix'` is (L+R)/2 of a stereo take, and channel 0 of a mono one. An empty range gives Infinity and
   * -Infinity.
   */
  range(ch: number | 'mix', lo: number, hi: number, out: Float32Array): void {
    const track = ch === 'mix' ? (this.#channels === 2 ? 2 : 0) : ch
    if (!Number.isInteger(track) || track < 0 || track >= this.#channels + (ch === 'mix' ? 1 : 0)) {
      throw new Error(`The take has no channel ${ch}.`)
    }
    this.#min = Infinity
    this.#max = -Infinity
    this.#scan(track, Math.max(0, lo), Math.min(this.#length, hi), TOP_LEVEL)
    out[0] = this.#min
    out[1] = this.#max
  }

  // Whole blocks of `level` come from the level, the ragged ends from the finer levels.
  #scan(track: number, lo: number, hi: number, level: number): void {
    if (lo >= hi) return
    if (level < 0) {
      this.#raw(track, lo, hi)
      return
    }
    const size = BLOCK_SIZES[level]
    const first = Math.ceil(lo / size)
    const last = Math.floor(hi / size)
    if (first >= last) {
      this.#scan(track, lo, hi, level - 1)
      return
    }
    this.#scan(track, lo, first * size, level - 1)
    const blocks = this.#levels[track][level]
    for (let k = first; k < last; k++) {
      if (blocks[k * 2] < this.#min) this.#min = blocks[k * 2]
      if (blocks[k * 2 + 1] > this.#max) this.#max = blocks[k * 2 + 1]
    }
    this.#scan(track, last * size, hi, level - 1)
  }

  #raw(track: number, lo: number, hi: number): void {
    // The last pushed block that starts at or before `lo`.
    let a = 0
    let b = this.#starts.length - 1
    while (a < b) {
      const mid = (a + b + 1) >> 1
      if (this.#starts[mid] <= lo) a = mid
      else b = mid - 1
    }
    for (let pos = lo; pos < hi; a++) {
      const block = this.#blocks[a]
      const start = this.#starts[a]
      const end = Math.min(hi, start + block[0].length)
      for (let i = pos - start; i < end - start; i++) {
        // Rounded to float32 like the saved mix, which is stored in a Float32Array.
        const s = track < this.#channels ? block[track][i] : Math.fround((block[0][i] + block[1][i]) / 2)
        if (s < this.#min) this.#min = s
        if (s > this.#max) this.#max = s
      }
      pos = end
    }
  }
}

const fileFrames = (layout: LiveLayout) => layout.file[0]?.length ?? 0

/** Frames the file will have once the take is saved. */
export function liveLength(layout: LiveLayout, take: LiveTake): number {
  return fileFrames(layout) - layout.replaced + take.length
}

/**
 * [min, max] pairs, one per pixel column, of channel `ch` as it will be saved: the file before the take, the take
 * (silence in a channel the edit doesn't touch), then the file after the replaced frames. Same output as
 * `computePeaks` on the saved channel.
 */
export function livePeaks(layout: LiveLayout, take: LiveTake, ch: number, view: View, width: number): Float32Array {
  const out = new Float32Array(width * 2)
  const { file, at, replaced, lanes } = layout
  const total = liveLength(layout, take)
  const takeEnd = at + take.length
  const fileChannel: Float32Array | undefined = file[ch]
  const lane = lanes.indexOf(ch)
  // Outside the edit's channels the file stays as it is when the length doesn't change, as `replaceInLanes` does.
  const kept = lane < 0 && take.length === replaced && fileChannel !== undefined
  const takeChannel: number | 'mix' = take.channels === lanes.length ? lane : lanes.length === 2 ? 0 : 'mix'
  const piece = new Float32Array(2)
  let min = 0
  let max = 0
  const merge = () => {
    if (piece[0] < min) min = piece[0]
    if (piece[1] > max) max = piece[1]
  }
  for (let x = 0; x < width; x++) {
    const a = Math.floor(view.start + x * view.spp)
    const b = Math.min(total, Math.max(a + 1, Math.floor(view.start + (x + 1) * view.spp)))
    if (a >= total) break
    const lo = Math.max(0, a)
    min = Infinity
    max = -Infinity
    if (kept) {
      rangeOf(fileChannel, lo, b, piece)
      merge()
    } else {
      if (fileChannel) {
        rangeOf(fileChannel, lo, Math.min(b, at), piece)
        merge()
        // The tail's frames come from the file after the replaced ones.
        const shift = at + replaced - takeEnd
        rangeOf(fileChannel, Math.max(lo, takeEnd) + shift, b + shift, piece)
        merge()
      }
      const from = Math.max(lo, at)
      const to = Math.min(b, takeEnd)
      if (from < to) {
        if (lane < 0) {
          piece[0] = 0
          piece[1] = 0
        } else {
          take.range(takeChannel, from - at, to - at, piece)
        }
        merge()
      }
    }
    out[x * 2] = min
    out[x * 2 + 1] = max
  }
  return out
}
