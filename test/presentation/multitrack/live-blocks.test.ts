import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import type { Audio } from '../../../src/domain/audio.ts'
import { conformSource, type RecordInput } from '../../../src/domain/multitrack.ts'
import { LiveTake } from '../../../src/presentation/edit-view/live-take.ts'
import { viewPeaks } from '../../../src/presentation/edit-view/peak-pyramid.ts'
import { liveBlockPeaks, liveBlocks } from '../../../src/presentation/multitrack/live-blocks.ts'
import { computePeaks, type View } from '../../../src/presentation/waveform.ts'

function noise(n: number, seed: number): Float32Array {
  let s = seed >>> 0
  return Float32Array.from({ length: n }, () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return (s / 2 ** 32) * 2 - 1
  })
}

/** A take of `frames` frames, pushed in uneven blocks like the recorder's. */
function takeOf(channels: 1 | 2, frames: number, seed = 1): { take: LiveTake; data: Float32Array[] } {
  const data = Array.from({ length: channels }, (_, c) => noise(frames, seed + c))
  const take = new LiveTake(channels)
  for (let at = 0, k = 0; at < frames; k++) {
    const n = Math.min(frames - at, [128, 1000, 77][k % 3])
    take.push(data.map((d) => d.slice(at, at + n)))
    at += n
  }
  return { take, data }
}

const stereoIn: RecordInput = { channel: 'stereo', bits: 32 }
const state = (armed: boolean[], over: Partial<Parameters<typeof liveBlocks>[0]> = {}) => ({
  tracks: armed.map((a) => ({ armed: a, input: stereoIn })),
  cursor: 0,
  range: null,
  sampleRate: 48000,
  ...over,
})

test('blocks span the cursor to the cursor plus the take on exactly the armed tracks', () => {
  const { take } = takeOf(2, 1000)
  const blocks = liveBlocks(state([false, true, false, true], { cursor: 500 }), take, 48000)
  assert.deepEqual(blocks, [
    { track: 1, start: 500, length: 1000, channels: [0, 1] },
    { track: 3, start: 500, length: 1000, channels: [0, 1] },
  ])
})

test('one armed track gives one block', () => {
  const { take } = takeOf(1, 300)
  assert.deepEqual(liveBlocks(state([true]), take, 48000), [{ track: 0, start: 0, length: 300, channels: [0] }])
})

test('no armed track, or an empty take, gives no blocks', () => {
  assert.deepEqual(liveBlocks(state([false, false]), takeOf(2, 100).take, 48000), [])
  assert.deepEqual(liveBlocks(state([true]), new LiveTake(2), 48000), [])
})

test('a time range sets the start and cuts the length', () => {
  const { take } = takeOf(2, 1000)
  const cut = liveBlocks(state([true], { cursor: 9, range: { start: 200, end: 700 } }), take, 48000)
  assert.deepEqual(cut, [{ track: 0, start: 200, length: 500, channels: [0, 1] }])
  const roomy = liveBlocks(state([true], { range: { start: 200, end: 5000 } }), take, 48000)
  assert.equal(roomy[0].length, 1000)
})

test('a 44.1 kHz take in a 48 kHz session has the length conformSource gives', () => {
  for (const frames of [1, 441, 1000, 44100, 12345]) {
    const { take, data } = takeOf(2, frames)
    const audio: Audio = { format: { sampleRate: 44100, bits: 32, channels: 2 }, data }
    const want = conformSource(audio, 48000)[0].length
    assert.equal(liveBlocks(state([true]), take, 44100)[0].length, want, String(frames))
  }
})

test('a cursor at the session end still starts the block there', () => {
  const { take } = takeOf(1, 50)
  const [b] = liveBlocks(state([true], { cursor: 10_000_000 }), take, 48000)
  assert.equal(b.start, 10_000_000)
})

const of = (take: LiveTake, channel: RecordInput['channel']) =>
  liveBlocks({ ...state([true]), tracks: [{ armed: true, input: { channel, bits: 32 } }] }, take, 48000)[0].channels

test('the input picks the take channels drawn', () => {
  const stereo = takeOf(2, 10).take
  const mono = takeOf(1, 10).take
  assert.deepEqual(of(stereo, 'left'), [0])
  assert.deepEqual(of(stereo, 'right'), [1])
  assert.deepEqual(of(stereo, 'stereo'), [0, 1])
  for (const c of ['left', 'right', 'stereo'] as const) assert.deepEqual(of(mono, c), [0])
})

test('the blocks match the ones Multitrack.record places', () => {
  const cases: { rate: number; channels: 1 | 2; frames: number; range: boolean; cursor: number }[] = [
    { rate: 48000, channels: 2, frames: 1000, range: false, cursor: 240 },
    { rate: 48000, channels: 1, frames: 777, range: true, cursor: 5 },
    { rate: 48000, channels: 2, frames: 300, range: true, cursor: 0 },
    { rate: 44100, channels: 2, frames: 4410, range: false, cursor: 100 },
    { rate: 44100, channels: 1, frames: 9999, range: true, cursor: 7 },
  ]
  for (const c of cases) {
    const { take, data } = takeOf(c.channels, c.frames)
    const m = new Multitrack()
    m.session.tracks[2].armed = true
    m.session.tracks[5].armed = true
    m.session.tracks[5].input = { channel: 'right', bits: 16 }
    m.cursor = c.cursor
    if (c.range) m.setRange(50, 450)
    const live = liveBlocks(
      { tracks: m.session.tracks, cursor: m.cursor, range: m.range, sampleRate: m.session.sampleRate },
      take,
      c.rate,
    )
    const refs = m.record('t', 'T', { format: { sampleRate: c.rate, bits: 32, channels: c.channels }, data })
    assert.equal(live.length, refs.length)
    for (const [i, ref] of refs.entries()) {
      const b = m.session.tracks[ref.track].blocks[ref.index]
      assert.equal(live[i].track, ref.track)
      assert.equal(live[i].start, b.start)
      assert.equal(live[i].length, b.length)
      assert.equal(live[i].channels.length, m.sourceChannels(b.source)?.length)
    }
  }
})

const views: [View, number][] = [
  [{ start: 0, spp: 1 }, 300],
  [{ start: 10, spp: 0.5 }, 200],
  [{ start: 0, spp: 7.3 }, 100],
  [{ start: 100, spp: 3 }, 200],
]

test('peaks equal the plain peaks of the data when the rates match', () => {
  const { take, data } = takeOf(2, 2000)
  for (const [view, width] of views)
    for (const ch of [0, 1]) {
      assert.deepEqual(liveBlockPeaks(take, 48000, 48000, ch, view, width), computePeaks(data[ch], view, width))
      assert.deepEqual(liveBlockPeaks(take, 48000, 48000, ch, view, width), viewPeaks(data[ch], view, width))
    }
})

test('columns past the block leave min above max', () => {
  const { take } = takeOf(1, 100)
  const peaks = liveBlockPeaks(take, 48000, 48000, 0, { start: 0, spp: 1 }, 150)
  for (let x = 100; x < 150; x++) assert.ok(peaks[x * 2] > peaks[x * 2 + 1], String(x))
  for (let x = 0; x < 100; x++) assert.ok(peaks[x * 2] <= peaks[x * 2 + 1], String(x))
})

test('a given length cuts the block short', () => {
  const { take } = takeOf(1, 100)
  const peaks = liveBlockPeaks(take, 48000, 48000, 0, { start: 0, spp: 1 }, 100, 40)
  assert.ok(peaks[39 * 2] <= peaks[39 * 2 + 1])
  assert.ok(peaks[40 * 2] > peaks[40 * 2 + 1])
})

test('peaks at other rates stay finite and inside the data range', () => {
  const { take, data } = takeOf(1, 4410)
  const lo = Math.min(...data[0])
  const hi = Math.max(...data[0])
  const peaks = liveBlockPeaks(take, 44100, 48000, 0, { start: 0, spp: 5 }, 100)
  // 100 columns of 5 block frames cover 500 of the block's 4800, so every column holds samples.
  for (let x = 0; x < 100; x++) {
    assert.ok(Number.isFinite(peaks[x * 2]) && Number.isFinite(peaks[x * 2 + 1]))
    assert.ok(peaks[x * 2] <= peaks[x * 2 + 1])
    assert.ok(peaks[x * 2] >= lo && peaks[x * 2 + 1] <= hi)
  }
})
