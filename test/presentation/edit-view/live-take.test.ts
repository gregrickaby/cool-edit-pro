import { test } from 'node:test'
import assert from 'node:assert/strict'
import { concat } from '../../../src/domain/edits.ts'
import { Editor } from '../../../src/domain/editor.ts'
import type { SampleFormat } from '../../../src/domain/audio.ts'
import { LiveTake, liveLength, livePeaks, type LiveLayout } from '../../../src/presentation/edit-view/live-take.ts'
import { computePeaks, type View } from '../../../src/presentation/waveform.ts'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function noise(n: number, seed: number): Float32Array {
  const r = rng(seed)
  return Float32Array.from({ length: n }, () => r() * 2 - 1)
}

/** Splits `frames` of noise into blocks of the given sizes, cycling through `sizes`. */
function blocks(channels: 1 | 2, frames: number, sizes: number[], seed: number): Float32Array[][] {
  const out: Float32Array[][] = []
  let left = frames
  for (let k = 0; left > 0; k++) {
    const n = Math.min(left, sizes[k % sizes.length])
    out.push(Array.from({ length: channels }, (_, c) => noise(n, seed + k * 7 + c)))
    left -= n
  }
  return out
}

function takeOf(bs: Float32Array[][], channels: 1 | 2): LiveTake {
  const t = new LiveTake(channels)
  for (const b of bs) t.push(b)
  return t
}

const NEW: LiveLayout = { file: [], at: 0, replaced: 0, lanes: [0, 1] }
const views: [View, number][] = [
  [{ start: 0, spp: 1 }, 300],
  [{ start: 0, spp: 0.25 }, 200],
  [{ start: 10.5, spp: 0.5 }, 200],
  [{ start: 0, spp: 7.3 }, 400],
  [{ start: 100, spp: 257 }, 300],
  [{ start: 0, spp: 5000 }, 200],
  [{ start: 3000, spp: 70000 }, 120],
  [{ start: 0, spp: 500000 }, 50],
]

test('a stereo new take draws the same as the concatenated samples', () => {
  const bs = blocks(2, 384, [128], 1)
  const take = takeOf(bs, 2)
  const all = concat(bs)
  assert.equal(take.length, 384)
  assert.equal(liveLength(NEW, take), 384)
  for (const [view, width] of views) {
    for (const ch of [0, 1]) {
      assert.deepEqual(livePeaks(NEW, take, ch, view, width), computePeaks(all[ch], view, width))
    }
  }
})

test('a mono take, with blocks of odd sizes', () => {
  const bs = blocks(1, 20000, [77, 300, 128], 3)
  const take = takeOf(bs, 1)
  const all = concat(bs)
  const layout: LiveLayout = { ...NEW, lanes: [0] }
  for (const [view, width] of views) {
    assert.deepEqual(livePeaks(layout, take, 0, view, width), computePeaks(all[0], view, width))
  }
})

test('a block straddles a 256 and a 4096 boundary', () => {
  const bs = [...blocks(2, 200, [200], 5), ...blocks(2, 4000, [4000], 6), ...blocks(2, 300, [300], 7)]
  const take = takeOf(bs, 2)
  const all = concat(bs)
  assert.equal(take.length, 4500)
  for (const [view, width] of views) {
    for (const ch of [0, 1]) {
      assert.deepEqual(livePeaks(NEW, take, ch, view, width), computePeaks(all[ch], view, width))
    }
  }
})

test('a zoomed-out view over more than 65536 frames, through a partial top-level block', () => {
  const bs = blocks(2, 65536 * 2 + 12345, [128, 1000, 4097], 9)
  const take = takeOf(bs, 2)
  const all = concat(bs)
  for (const [view, width] of [
    [{ start: 0, spp: 300 }, 700],
    [{ start: 1000, spp: 65536 }, 3],
    [{ start: 0, spp: 150000 }, 2],
    [{ start: 65536 + 5, spp: 40000 }, 5],
  ] as [View, number][]) {
    for (const ch of [0, 1]) {
      assert.deepEqual(livePeaks(NEW, take, ch, view, width), computePeaks(all[ch], view, width))
    }
  }
})

test('range keeps up as blocks arrive', () => {
  const take = new LiveTake(1)
  const all: Float32Array[] = []
  const out = new Float32Array(2)
  for (let k = 0; k < 40; k++) {
    const b = noise(130 + k, k)
    all.push(b)
    take.push([b])
    const samples = concat(all.map((x) => [x]))[0]
    take.range(0, 0, take.length, out)
    assert.equal(out[0], Math.min(...samples))
    assert.equal(out[1], Math.max(...samples))
  }
})

test('mix of a stereo take is (l + r) / 2', () => {
  const bs = blocks(2, 9000, [500], 11)
  const take = takeOf(bs, 2)
  const [l, r] = concat(bs)
  const mix = Float32Array.from(l, (v, i) => (v + r[i]) / 2)
  const out = new Float32Array(2)
  for (const [lo, hi] of [
    [0, 9000],
    [5, 6],
    [250, 4400],
  ]) {
    take.range('mix', lo, hi, out)
    const part = mix.subarray(lo, hi)
    assert.equal(out[0], Math.min(...part))
    assert.equal(out[1], Math.max(...part))
  }
})

test('an empty range is infinite, and ranges clamp to the take', () => {
  const take = takeOf(blocks(1, 10, [10], 1), 1)
  const out = new Float32Array(2)
  take.range(0, 5, 5, out)
  assert.deepEqual([...out], [Infinity, -Infinity])
  take.range(0, -5, 1000, out)
  const all = concat(blocks(1, 10, [10], 1))[0]
  assert.deepEqual([...out], [Math.min(...all), Math.max(...all)])
  assert.throws(() => take.range(1, 0, 1, out))
  assert.throws(() => take.push([new Float32Array(1), new Float32Array(1)]))
})

test('no blocks: length 0 and an all-zero array', () => {
  const take = new LiveTake(2)
  assert.equal(take.length, 0)
  assert.equal(take.channels, 2)
  assert.equal(liveLength(NEW, take), 0)
  assert.deepEqual(livePeaks(NEW, take, 0, { start: 0, spp: 1 }, 10), new Float32Array(20))
  assert.deepEqual(livePeaks(NEW, take, 1, { start: 0, spp: 1 }, 10), new Float32Array(20))
})

const f2: SampleFormat = { sampleRate: 48000, bits: 32, channels: 2 }
const f1: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }

interface Setup {
  name: string
  channels: 1 | 2
  fileFrames: number
  cursor: number
  sel?: [number, number]
  lane?: 'left' | 'right'
}

// Mirrors Session.liveLayout for an open file.
function layoutOf(e: Editor): LiveLayout {
  const sel = e.selection
  return {
    file: e.data,
    at: sel?.start ?? e.cursor,
    replaced: sel ? sel.end - sel.start : 0,
    lanes: e.lanes,
  }
}

const drawnViews: [View, number][] = [
  [{ start: 0, spp: 1 }, 5000],
  [{ start: 0, spp: 0.5 }, 400],
  [{ start: 17.25, spp: 3.3 }, 600],
  [{ start: 0, spp: 100 }, 300],
  [{ start: 0, spp: 3000 }, 100],
  [{ start: 0, spp: 70000 }, 4],
]

const setups: Setup[] = [
  { name: 'at sample 0', channels: 2, fileFrames: 5000, cursor: 0 },
  { name: 'at the last sample', channels: 2, fileFrames: 5000, cursor: 5000 },
  { name: 'mid-file', channels: 2, fileFrames: 9000, cursor: 4321 },
  { name: 'over a selection shorter than the take', channels: 2, fileFrames: 9000, cursor: 0, sel: [1000, 1500] },
  { name: 'over a selection longer than the take', channels: 2, fileFrames: 9000, cursor: 0, sel: [100, 8000] },
  { name: 'over a selection as long as the take', channels: 2, fileFrames: 9000, cursor: 0, sel: [100, 1100] },
  { name: 'into an empty file', channels: 2, fileFrames: 0, cursor: 0 },
  { name: 'Edit Left only', channels: 2, fileFrames: 9000, cursor: 3000, lane: 'left' },
  {
    name: 'Edit Right only over a selection',
    channels: 2,
    fileFrames: 9000,
    cursor: 0,
    sel: [100, 1100],
    lane: 'right',
  },
  { name: 'a mono file', channels: 1, fileFrames: 7000, cursor: 2500 },
  { name: 'a mono file over a selection', channels: 1, fileFrames: 7000, cursor: 0, sel: [10, 5000] },
]

for (const takeChannels of [2, 1] as const) {
  for (const s of setups) {
    test(`drawn equals saved: ${takeChannels}-channel take, ${s.name}`, () => {
      const file = Array.from({ length: s.channels }, (_, c) => noise(s.fileFrames, 100 + c))
      const e = new Editor({ format: s.channels === 2 ? f2 : f1, data: file })
      if (s.lane) e.setChannel(s.lane)
      if (s.sel) e.select(s.sel[0], s.sel[1])
      else e.setCursor(s.cursor)
      const bs = blocks(takeChannels, 1000, [128, 77, 300], 40)
      const take = takeOf(bs, takeChannels)
      const layout = layoutOf(e)
      e.insert(concat(bs))
      assert.equal(liveLength(layout, take), e.length)
      for (const [view, width] of drawnViews) {
        for (let ch = 0; ch < e.data.length; ch++) {
          assert.deepEqual(livePeaks(layout, take, ch, view, width), computePeaks(e.data[ch], view, width))
        }
      }
    })
  }
}

test('the file head and tail of a long file use the pyramid and still match', () => {
  const file = [noise(300000, 1), noise(300000, 2)]
  const e = new Editor({ format: f2, data: file })
  e.select(100000, 150000)
  const bs = blocks(2, 20000, [128], 3)
  const take = takeOf(bs, 2)
  const layout = layoutOf(e)
  e.insert(concat(bs))
  for (const [view, width] of [
    [{ start: 0, spp: 700 }, 400],
    [{ start: 0, spp: 70000 }, 5],
  ] as [View, number][]) {
    for (const ch of [0, 1]) {
      assert.deepEqual(livePeaks(layout, take, ch, view, width), computePeaks(e.data[ch], view, width))
    }
  }
})
