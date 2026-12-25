import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '../../src/domain/editor.ts'
import type { SampleFormat } from '../../src/domain/audio.ts'
import { smoothJoin } from '../../src/domain/smooth-delete.ts'

const mono: SampleFormat = { sampleRate: 44100, bits: 16, channels: 1 }
const two: SampleFormat = { sampleRate: 44100, bits: 16, channels: 2 }
const f = (...n: number[]) => new Float32Array(n)
const ed = (x: Float32Array, opts?: { maxHistoryBytes?: number }) => new Editor({ format: mono, data: [x] }, opts)
const arr = (e: Editor) => Array.from(e.data[0])
const arr2 = (e: Editor) => e.data.map((c) => Array.from(c))
const stereo = (l: Float32Array, r: Float32Array) => new Editor({ format: two, data: [l, r] })

test('select orders the ends and an empty drag just moves the cursor', () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(3, 1)
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.select(2, 2)
  assert.equal(e.selection, null)
  assert.equal(e.cursor, 2)
})

test('cut removes the selection and fills the clipboard', () => {
  const e = ed(f(1, 2, 3, 4, 5))
  e.select(1, 3)
  assert.equal(e.cut(), true)
  assert.deepEqual(arr(e), [1, 4, 5])
  assert.deepEqual(Array.from(e.clipboard![0]), [2, 3])
  assert.equal(e.cursor, 1)
  assert.equal(e.selection, null)
})

test('edits that need a selection do nothing without one', () => {
  const e = ed(f(1, 2, 3))
  assert.equal(e.cut(), false)
  assert.equal(e.copy(), false)
  assert.equal(e.delete(), false)
  assert.equal(e.silence(), false)
  assert.equal(e.trim(), false)
  assert.equal(e.paste(), false)
  assert.equal(e.canUndo, false)
})

test('paste inserts at the cursor, or replaces the selection', () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(0, 2)
  e.copy()
  e.setCursor(4)
  e.paste()
  assert.deepEqual(arr(e), [1, 2, 3, 4, 1, 2])
  assert.equal(e.cursor, 6)
  e.select(2, 4)
  e.paste()
  assert.deepEqual(arr(e), [1, 2, 1, 2, 1, 2])
})

test('delete, silence and trim', () => {
  const e = ed(f(1, 2, 3, 4, 5))
  e.select(0, 1)
  e.delete()
  assert.deepEqual(arr(e), [2, 3, 4, 5])
  e.select(1, 3)
  e.silence()
  assert.deepEqual(arr(e), [2, 0, 0, 5])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.select(1, 3)
  e.trim()
  assert.deepEqual(arr(e), [0, 0])
  assert.equal(e.cursor, 0)
})

test('insert puts a recording at the cursor or over the selection', () => {
  const e = ed(f(1, 2, 3))
  e.setCursor(1)
  e.insert([f(9, 9)])
  assert.deepEqual(arr(e), [1, 9, 9, 2, 3])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.select(0, 5)
  e.insert([f(7)])
  assert.deepEqual(arr(e), [7])
})

test('insertAt replaces a given range in the given lanes, selects the new audio, and one undo restores it', () => {
  const e = stereo(f(1, 2, 3), f(4, 5, 6))
  e.select(0, 3)
  e.insertAt([f(9, 9)], 1, 2, [1])
  assert.deepEqual(arr2(e), [
    [1, 0, 0, 3],
    [4, 9, 9, 6],
  ])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.undo()
  assert.deepEqual(arr2(e), [
    [1, 2, 3],
    [4, 5, 6],
  ])
})

test('undo and redo restore samples, cursor and selection', () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(1, 3)
  e.cut()
  e.undo()
  assert.deepEqual(arr(e), [1, 2, 3, 4])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.redo()
  assert.deepEqual(arr(e), [1, 4])
  assert.equal(e.selection, null)
})

test('process runs on the selection and keeps it selected', async () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(1, 3)
  await e.process(async (clip) => clip.map((c) => c.map((x) => x * 10)))
  assert.deepEqual(arr(e), [1, 20, 30, 4])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
})

test('process runs on the whole file when nothing is selected', async () => {
  const e = ed(f(1, 2))
  await e.process(async (clip) => clip.map((c) => c.map((x) => -x)))
  assert.deepEqual(arr(e), [-1, -2])
  e.undo()
  assert.deepEqual(arr(e), [1, 2])
})

test('process can return a longer or shorter output: the tail shifts and the output is selected', async () => {
  const e = ed(f(1, 2, 3, 4, 5))
  e.select(1, 3)
  await e.process(async () => [f(7, 8, 9, 10)])
  assert.deepEqual(arr(e), [1, 7, 8, 9, 10, 4, 5])
  assert.deepEqual(e.selection, { start: 1, end: 5 })
  e.undo()
  assert.deepEqual(arr(e), [1, 2, 3, 4, 5])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.redo()
  assert.deepEqual(arr(e), [1, 7, 8, 9, 10, 4, 5])
  e.undo()
  e.select(1, 4)
  await e.process(async () => [f(6)])
  assert.deepEqual(arr(e), [1, 6, 5])
  assert.deepEqual(e.selection, { start: 1, end: 2 })
  e.undo()
  assert.deepEqual(arr(e), [1, 2, 3, 4, 5])
})

test('process with after frames hands fn the frames after the selection and writes its output over them', async () => {
  const e = ed(f(1, 2, 3, 4, 5, 6))
  e.select(1, 3)
  let seen: number[] = []
  await e.process(async (clip) => {
    seen = Array.from(clip[0])
    return clip.map((c) => c.map((x) => x * 10))
  }, 2)
  assert.deepEqual(seen, [2, 3, 4, 5])
  assert.deepEqual(arr(e), [1, 20, 30, 40, 50, 6])
  assert.equal(e.length, 6)
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  assert.deepEqual(e.lastChange, { start: 1, removed: 4, inserted: 4 })
  e.undo()
  assert.deepEqual(arr(e), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.redo()
  assert.deepEqual(arr(e), [1, 20, 30, 40, 50, 6])
})

test('process with after frames stops at the file end', async () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(2, 3)
  let frames = 0
  await e.process(async (clip) => {
    frames = clip[0].length
    return clip.map((c) => c.map((x) => -x))
  }, 10)
  assert.equal(frames, 2)
  assert.deepEqual(arr(e), [1, 2, -3, -4])
  assert.deepEqual(e.selection, { start: 2, end: 3 })
})

test('process with after frames on a stereo file edits only the edited channel', async () => {
  const e = new Editor({ format: { sampleRate: 48000, bits: 32, channels: 2 }, data: [f(1, 2, 3, 4), f(5, 6, 7, 8)] })
  e.setChannel('left')
  e.select(0, 2)
  await e.process(async (clip) => clip.map((c) => c.map((x) => x * 10)), 1)
  assert.deepEqual(Array.from(e.data[0]), [10, 20, 30, 4])
  assert.deepEqual(Array.from(e.data[1]), [5, 6, 7, 8])
  e.undo()
  assert.deepEqual(Array.from(e.data[0]), [1, 2, 3, 4])
})

test('process on the whole file can change its length', async () => {
  const e = ed(f(1, 2))
  await e.process(async () => [f(3, 4, 5)])
  assert.deepEqual(arr(e), [3, 4, 5])
  assert.equal(e.length, 3)
  e.undo()
  assert.deepEqual(arr(e), [1, 2])
})

test('onChange fires after each edit', () => {
  const e = ed(f(1, 2, 3))
  let n = 0
  e.onChange = () => n++
  e.select(0, 1)
  e.delete()
  e.undo()
  assert.equal(n, 2)
})

test('load replaces the buffer and clears history', () => {
  const e = ed(f(1, 2, 3))
  e.select(0, 1)
  e.delete()
  e.load({ format: mono, data: [f(5)] })
  assert.deepEqual(arr(e), [5])
  assert.equal(e.canUndo, false)
  assert.equal(e.cursor, 0)
})

test('undo history is capped by bytes', () => {
  // Each silence of 3 samples stores 12 bytes removed and 12 inserted, so two steps (48 bytes) pass a 40-byte budget.
  const e = ed(new Float32Array(10).fill(1), { maxHistoryBytes: 40 })
  e.select(0, 3)
  e.silence()
  e.select(5, 8)
  e.silence()
  assert.equal(e.undo(), true)
  assert.equal(e.undo(), false)
})

test('length counts samples per channel', () => {
  assert.equal(stereo(f(1, 2, 3), f(4, 5, 6)).length, 3)
  assert.equal(new Editor({ format: mono, data: [] }).length, 0)
})

test('format survives an edit and undo', () => {
  const e = ed(f(1, 2, 3))
  e.select(0, 1)
  e.delete()
  assert.deepEqual(e.format, mono)
  e.undo()
  assert.deepEqual(e.format, mono)
  assert.deepEqual(e.audio, { format: mono, data: [f(1, 2, 3)] })
})

test('stereo copy, paste and delete work on both channels', () => {
  const e = stereo(f(1, 2, 3, 4), f(5, 6, 7, 8))
  e.select(0, 2)
  e.copy()
  assert.deepEqual(
    e.clipboard!.map((c) => Array.from(c)),
    [
      [1, 2],
      [5, 6],
    ],
  )
  e.setCursor(4)
  e.paste()
  assert.deepEqual(arr2(e), [
    [1, 2, 3, 4, 1, 2],
    [5, 6, 7, 8, 5, 6],
  ])
  e.select(0, 1)
  e.delete()
  assert.deepEqual(arr2(e), [
    [2, 3, 4, 1, 2],
    [6, 7, 8, 5, 6],
  ])
  assert.equal(e.length, 5)
})

test('selectedSamples gives the edited channels’ selected frames without changing the clipboard', () => {
  const e = stereo(f(1, 2, 3, 4), f(5, 6, 7, 8))
  assert.equal(e.selectedSamples(), null)
  e.select(1, 3)
  assert.deepEqual(
    e.selectedSamples()?.map((c) => Array.from(c)),
    [
      [2, 3],
      [6, 7],
    ],
  )
  assert.equal(e.clipboard, null)
  e.setChannel('left')
  assert.deepEqual(
    e.selectedSamples()?.map((c) => Array.from(c)),
    [[2, 3]],
  )
  e.setChannel('right')
  assert.deepEqual(
    e.selectedSamples()?.map((c) => Array.from(c)),
    [[6, 7]],
  )
  const clip = e.selectedSamples()?.[0]
  assert.ok(clip)
  clip[0] = 99
  assert.equal(e.data[1][1], 6)
})

test('a mono clip pasted into stereo goes to both channels', () => {
  const m = ed(f(7, 8))
  m.selectAll()
  m.copy()
  const e = stereo(f(1, 2), f(3, 4))
  e.clipboard = m.clipboard
  e.setCursor(1)
  e.paste()
  assert.deepEqual(arr2(e), [
    [1, 7, 8, 2],
    [3, 7, 8, 4],
  ])
})

test('a stereo clip pasted into mono is averaged', () => {
  const e = ed(f(1, 2))
  e.clipboard = [f(2, 4), f(4, 8)]
  e.setCursor(2)
  e.paste()
  assert.deepEqual(arr(e), [1, 2, 3, 6])
})

test('stereo insert and process', async () => {
  const e = stereo(f(1, 2), f(3, 4))
  e.setCursor(1)
  e.insert([f(9)])
  assert.deepEqual(arr2(e), [
    [1, 9, 2],
    [3, 9, 4],
  ])
  e.select(0, 1)
  await e.process(async (clip) => clip.map((c) => c.map((x) => x * 2)))
  assert.deepEqual(arr2(e), [
    [2, 9, 2],
    [6, 9, 4],
  ])
})

const st = () => {
  const e = stereo(f(1, 2, 3, 4), f(5, 6, 7, 8))
  return e
}

test('channel defaults to both, resets on load, and mono ignores it', () => {
  const e = st()
  assert.equal(e.channel, 'both')
  e.setChannel('left')
  assert.equal(e.channel, 'left')
  e.load({ format: two, data: [f(1), f(2)] })
  assert.equal(e.channel, 'both')
  const m = ed(f(1, 2, 3))
  m.setChannel('left')
  assert.equal(m.channel, 'both')
  m.select(0, 2)
  m.silence()
  assert.deepEqual(arr(m), [0, 0, 3])
})

for (const [ch, i, o] of [
  ['left', 0, 1],
  ['right', 1, 0],
] as const) {
  test(`${ch}: copy takes one channel as a mono clip`, () => {
    const e = st()
    e.setChannel(ch)
    e.select(1, 3)
    e.copy()
    assert.equal(e.clipboard!.length, 1)
    assert.deepEqual(Array.from(e.clipboard![0]), Array.from(e.data[i].slice(1, 3)))
  })

  test(`${ch}: delete and cut silence that channel only`, () => {
    const e = st()
    const other = Array.from(e.data[o])
    e.setChannel(ch)
    e.select(1, 3)
    assert.equal(e.cut(), true)
    assert.equal(e.length, 4)
    assert.deepEqual(Array.from(e.data[i]), i === 0 ? [1, 0, 0, 4] : [5, 0, 0, 8])
    assert.deepEqual(Array.from(e.data[o]), other)
    assert.equal(e.clipboard!.length, 1)
    assert.equal(e.selection, null)
    assert.equal(e.cursor, 1)
  })

  test(`${ch}: silence zeroes that channel only`, () => {
    const e = st()
    const other = Array.from(e.data[o])
    e.setChannel(ch)
    e.select(0, 2)
    e.silence()
    assert.deepEqual(Array.from(e.data[i].slice(0, 2)), [0, 0])
    assert.deepEqual(Array.from(e.data[o]), other)
  })

  test(`${ch}: paste inserts into the channel and silence into the other`, () => {
    const e = st()
    e.clipboard = [f(9, 9)]
    e.setChannel(ch)
    e.setCursor(2)
    e.paste()
    const src = i === 0 ? [1, 2, 3, 4] : [5, 6, 7, 8]
    const oth = i === 0 ? [5, 6, 7, 8] : [1, 2, 3, 4]
    assert.deepEqual(Array.from(e.data[i]), [...src.slice(0, 2), 9, 9, ...src.slice(2)])
    assert.deepEqual(Array.from(e.data[o]), [...oth.slice(0, 2), 0, 0, ...oth.slice(2)])
    assert.equal(e.cursor, 4)
  })

  test(`${ch}: paste over a same-length selection leaves the other channel alone`, () => {
    const e = st()
    e.clipboard = [f(9, 9)]
    e.setChannel(ch)
    e.select(1, 3)
    e.paste()
    assert.deepEqual(Array.from(e.data[i].slice(1, 3)), [9, 9])
    assert.deepEqual(Array.from(e.data[o]), i === 0 ? [5, 6, 7, 8] : [1, 2, 3, 4])
  })

  test(`${ch}: paste takes a stereo clip down to mono`, () => {
    const e = st()
    e.clipboard = [f(2), f(4)]
    e.setChannel(ch)
    e.setCursor(0)
    e.paste()
    assert.equal(e.data[i][0], 3)
    assert.equal(e.data[o][0], 0)
  })

  test(`${ch}: insert goes into the channel and selects the new audio`, () => {
    const e = st()
    e.setChannel(ch)
    e.setCursor(1)
    e.insert([f(7)])
    assert.equal(e.length, 5)
    assert.equal(e.data[i][1], 7)
    assert.equal(e.data[o][1], 0)
    assert.deepEqual(e.selection, { start: 1, end: 2 })
  })

  test(`${ch}: trim keeps the range on both channels`, () => {
    const e = st()
    e.setChannel(ch)
    e.select(1, 3)
    e.trim()
    assert.deepEqual(arr2(e), [
      [2, 3],
      [6, 7],
    ])
  })

  test(`${ch}: process runs on that channel's range only`, async () => {
    const e = st()
    const other = Array.from(e.data[o])
    e.setChannel(ch)
    e.select(1, 3)
    let seen = -1
    await e.process(async (clip) => {
      seen = clip.length
      return clip.map((c) => c.map((x) => x * 10))
    })
    assert.equal(seen, 1)
    assert.deepEqual(Array.from(e.data[i].slice(1, 3)), i === 0 ? [20, 30] : [60, 70])
    assert.deepEqual(Array.from(e.data[o]), other)
    assert.deepEqual(e.selection, { start: 1, end: 3 })
  })

  test(`${ch}: process that changes length pads the other channel with silence`, async () => {
    const e = st()
    e.setChannel(ch)
    e.select(1, 3)
    await e.process(async () => [f(1, 1, 1)])
    assert.equal(e.length, 5)
    assert.deepEqual(Array.from(e.data[o].slice(1, 4)), [0, 0, 0])
  })
}

test('undo keeps the channel setting', () => {
  const e = st()
  e.select(0, 2)
  e.setChannel('right')
  e.silence()
  e.undo()
  assert.equal(e.channel, 'right')
})

test('replaceAudio swaps the format and samples as one undoable step', () => {
  const e = stereo(f(1, 2, 3), f(4, 5, 6))
  e.select(1, 3)
  e.replaceAudio({ format: { ...mono, bits: 8 }, data: [f(5, 7, 9)] })
  assert.equal(e.format.channels, 1)
  assert.equal(e.format.bits, 8)
  assert.deepEqual(arr2(e), [[5, 7, 9]])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  let changes = 0
  e.onChange = () => changes++
  assert.equal(e.undo(), true)
  assert.equal(changes, 1)
  assert.equal(e.format.channels, 2)
  assert.equal(e.format.bits, 16)
  assert.deepEqual(arr2(e), [
    [1, 2, 3],
    [4, 5, 6],
  ])
  e.redo()
  assert.equal(e.format.channels, 1)
  assert.equal(e.canUndo, true)
})

test('replaceAudio at a new rate keeps the cursor and selection at the same time', () => {
  const e = new Editor({ format: { ...mono, sampleRate: 48000 }, data: [new Float32Array(48000)] })
  e.select(4800, 24000)
  e.replaceAudio({ format: { ...mono, sampleRate: 44100 }, data: [new Float32Array(44100)] })
  assert.deepEqual(e.selection, { start: 4410, end: 22050 })
  e.setCursor(48000)
  e.replaceAudio({ format: { ...mono, sampleRate: 22050 }, data: [new Float32Array(22050)] })
  assert.equal(e.cursor, 22050)
})

test('replaceAudio keeps the cursor inside shorter audio and notifies', () => {
  const e = ed(f(1, 2, 3, 4))
  e.setCursor(4)
  let changes = 0
  e.onChange = () => changes++
  e.replaceAudio({ format: mono, data: [f(1, 2)] })
  assert.equal(e.cursor, 2)
  assert.equal(e.selection, null)
  assert.equal(changes, 1)
})

test('transform runs on the selection and keeps it selected, as one undo step', () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(1, 3)
  assert.equal(
    e.transform((clip) => clip.map((c) => c.toReversed())),
    true,
  )
  assert.deepEqual(arr(e), [1, 3, 2, 4])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.undo()
  assert.deepEqual(arr(e), [1, 2, 3, 4])
})

test('transform runs on the whole file without a selection, and selects it', () => {
  const e = ed(f(1, 2, 3))
  e.transform((clip) => clip.map((c) => c.map((v) => -v)))
  assert.deepEqual(arr(e), [-1, -2, -3])
  assert.deepEqual(e.selection, { start: 0, end: 3 })
})

test('transform only touches the edited channel', () => {
  const e = stereo(f(1, 2, 3), f(4, 5, 6))
  e.setChannel('right')
  e.transform((clip) => clip.map((c) => c.toReversed()))
  assert.deepEqual(arr2(e), [
    [1, 2, 3],
    [6, 5, 4],
  ])
})

test('rewrite gives the whole edited channels and keeps the cursor and selection, as one undo step', () => {
  const e = stereo(f(1, 2, 3, 4), f(5, 6, 7, 8))
  e.select(1, 2)
  e.setChannel('left')
  assert.equal(
    e.rewrite((lanes) => {
      assert.equal(lanes.length, 1)
      assert.equal(lanes[0].length, 4)
      const out = lanes[0].slice()
      out[0] = 9
      out[3] = 9
      return [out]
    }),
    true,
  )
  assert.deepEqual(arr2(e), [
    [9, 2, 3, 9],
    [5, 6, 7, 8],
  ])
  assert.deepEqual(e.selection, { start: 1, end: 2 })
  assert.deepEqual(e.lastChange, { start: 0, removed: 4, inserted: 4 })
  e.undo()
  assert.deepEqual(arr2(e), [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
  ])
})

test('rewrite does nothing on an empty file', () => {
  assert.equal(
    ed(f()).rewrite((lanes) => lanes),
    false,
  )
})

test('transform does nothing on an empty file', () => {
  const e = ed(f())
  assert.equal(
    e.transform((clip) => clip),
    false,
  )
  assert.equal(e.canUndo, false)
})

// A seeded generator, so a failing sequence can be replayed.
function rng(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

const bitsOf = (d: readonly Float32Array[]) =>
  d.map((c) => Array.from(new Uint32Array(c.buffer, c.byteOffset, c.length)))

interface Shot {
  format: SampleFormat
  data: number[][]
  cursor: number
  selection: { start: number; end: number } | null
}

const shot = (e: Editor): Shot => ({
  format: e.format,
  data: bitsOf(e.data),
  cursor: e.cursor,
  selection: e.selection && { ...e.selection },
})

test('random edit, undo and redo sequences match a full-snapshot model bit for bit', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed)
    const n = (max: number) => Math.floor(r() * max)
    const start = Array.from({ length: 2 }, () => Float32Array.from({ length: 40 }, () => r() * 2 - 1))
    start[0][3] = -0
    const e = new Editor({ format: two, data: start })
    // The model: the editor's state after each committed step, and the steps undone.
    const past: Shot[] = []
    let future: Shot[] = []
    let cur = shot(e)
    const committed = () => {
      past.push(cur)
      future = []
      cur = shot(e)
    }
    for (let step = 0; step < 60; step++) {
      // View changes are not undo steps, but the model's current view follows them.
      const pick = n(14)
      if (pick < 3) {
        if (n(3) === 0) e.setCursor(n(e.length + 1))
        else e.select(n(e.length + 1), n(e.length + 1))
        e.setChannel((['both', 'left', 'right'] as const)[n(3)])
        cur = shot(e)
        continue
      }
      if (pick === 3) {
        if (e.undo()) {
          future.push(cur)
          cur = past.pop()!
        } else assert.equal(past.length, 0)
      } else if (pick === 4) {
        if (e.redo()) {
          past.push(cur)
          cur = future.pop()!
        } else assert.equal(future.length, 0)
      } else {
        const ok =
          pick === 5
            ? e.cut()
            : pick === 6
              ? (e.copy(), e.paste())
              : pick === 7
                ? e.delete()
                : pick === 8
                  ? e.silence()
                  : pick === 9
                    ? e.trim()
                    : pick === 10
                      ? e.transform((c) => c.map((x) => x.map((v) => -v)))
                      : pick === 11
                        ? e.transform((c) => c.map((x) => x.toReversed()))
                        : pick === 12
                          ? (e.insert([Float32Array.from({ length: n(5) }, () => r())]), true)
                          : (e.replaceAudio({
                              format: { ...e.format, channels: e.format.channels === 2 ? 1 : 2 },
                              data:
                                e.format.channels === 2 ? [e.data[0].slice()] : [e.data[0].slice(), e.data[0].slice()],
                            }),
                            true)
        if (ok) committed()
      }
      // Undo and redo restore the view each state was left with.
      assert.deepEqual(shot(e).data, cur.data, `seed ${seed} step ${step}`)
      assert.deepEqual(shot(e).format, cur.format, `seed ${seed} step ${step}`)
      if (pick === 3 || pick === 4) {
        assert.equal(e.cursor, cur.cursor, `seed ${seed} step ${step}`)
        assert.deepEqual(e.selection, cur.selection, `seed ${seed} step ${step}`)
      }
      cur = shot(e)
    }
  }
})

test('a small edit on a long file stores only the samples it changed', () => {
  const big = new Float32Array(48000 * 60).fill(0.5)
  const e = new Editor({ format: two, data: [big, big.slice()] })
  e.select(1000, 1100)
  e.silence()
  // 100 frames by 2 channels, removed and inserted, at 4 bytes each.
  assert.equal(e.historyBytes, 1600)
  e.select(2000, 2010)
  e.delete()
  assert.equal(e.historyBytes, 1600 + 80)
})

test('lastChange reports the frames each edit, undo and redo touched', () => {
  const e = ed(f(1, 2, 3, 4, 5, 6))
  assert.equal(e.lastChange, null)
  e.select(1, 3)
  e.cut()
  assert.deepEqual(e.lastChange, { start: 1, removed: 2, inserted: 0 })
  e.setCursor(3)
  e.paste()
  assert.deepEqual(e.lastChange, { start: 3, removed: 0, inserted: 2 })
  e.undo()
  assert.deepEqual(e.lastChange, { start: 3, removed: 2, inserted: 0 })
  e.undo()
  assert.deepEqual(e.lastChange, { start: 1, removed: 0, inserted: 2 })
  e.redo()
  assert.deepEqual(e.lastChange, { start: 1, removed: 2, inserted: 0 })
  e.select(0, 2)
  e.silence()
  assert.deepEqual(e.lastChange, { start: 0, removed: 2, inserted: 2 })
  e.load({ format: mono, data: [f(1)] })
  assert.equal(e.lastChange, null)
})

test('undo and redo bring back the view each step was left with', () => {
  const e = ed(f(1, 2, 3, 4, 5))
  e.select(1, 3)
  e.silence()
  e.setCursor(4)
  e.undo()
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.select(0, 2)
  e.redo()
  assert.equal(e.cursor, 4)
  assert.equal(e.selection, null)
  e.undo()
  assert.deepEqual(e.selection, { start: 0, end: 2 })
})

test('generate inserts at the cursor with nothing selected, selects the output, and undo removes it', async () => {
  for (const [cursor, want] of [
    [0, [7, 8, 1, 2, 3]],
    [1, [1, 7, 8, 2, 3]],
    [3, [1, 2, 3, 7, 8]],
  ] as const) {
    const e = ed(f(1, 2, 3))
    e.setCursor(cursor)
    let got = -1
    await e.generate(async (clip) => {
      got = clip[0].length
      return [f(7, 8)]
    })
    assert.equal(got, 0)
    assert.deepEqual(arr(e), want)
    assert.deepEqual(e.selection, { start: cursor, end: cursor + 2 })
    e.undo()
    assert.deepEqual(arr(e), [1, 2, 3])
    assert.equal(e.cursor, cursor)
    assert.equal(e.selection, null)
  }
})

test('generate replaces the selection with a longer or shorter output', async () => {
  const e = ed(f(1, 2, 3, 4, 5))
  e.select(1, 3)
  await e.generate(async (clip) => {
    assert.equal(clip[0].length, 2)
    return [f(7, 8, 9)]
  })
  assert.deepEqual(arr(e), [1, 7, 8, 9, 4, 5])
  assert.deepEqual(e.selection, { start: 1, end: 4 })
  e.undo()
  assert.deepEqual(arr(e), [1, 2, 3, 4, 5])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  e.select(0, 4)
  await e.generate(async () => [f(6)])
  assert.deepEqual(arr(e), [6, 5])
  assert.deepEqual(e.selection, { start: 0, end: 1 })
})

test('generate fills an empty file and leaves the selection empty for no output', async () => {
  const e = ed(f())
  await e.generate(async () => [f(1, 2)])
  assert.deepEqual(arr(e), [1, 2])
  assert.deepEqual(e.selection, { start: 0, end: 2 })
  e.select(1, 1)
  await e.generate(async () => [f()])
  assert.deepEqual(arr(e), [1, 2])
  assert.equal(e.selection, null)
})

test('setSampleRate changes only the rate, keeps the samples and selection, and undoes', () => {
  const e = stereo(f(1, 2, 3), f(4, 5, 6))
  e.select(1, 3)
  const rate = e.format.sampleRate
  assert.equal(e.setSampleRate(22050), true)
  assert.equal(e.format.sampleRate, 22050)
  assert.equal(e.format.channels, 2)
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  assert.deepEqual(arr2(e), [
    [1, 2, 3],
    [4, 5, 6],
  ])
  assert.equal(e.undo(), true)
  assert.equal(e.format.sampleRate, rate)
  e.redo()
  assert.equal(e.format.sampleRate, 22050)
})

test('setSampleRate to the same rate does nothing', () => {
  const e = stereo(f(1), f(2))
  assert.equal(e.setSampleRate(e.format.sampleRate), false)
  assert.equal(e.canUndo, false)
})

test('a draw stroke writes (left, right) frames from the cursor as one undo step and selects them', () => {
  const e = stereo(f(1, 2, 3, 4), f(5, 6, 7, 8))
  e.setCursor(1)
  let changes = 0
  e.onChange = () => changes++
  assert.equal(e.beginDraw(), true)
  assert.equal(e.drawFrame(0.5, -0.5), true)
  assert.deepEqual(e.lastChange, { start: 1, removed: 1, inserted: 1 })
  assert.equal(e.drawFrame(0.25, -0.25), true)
  assert.deepEqual(arr2(e), [
    [1, 0.5, 0.25, 4],
    [5, -0.5, -0.25, 8],
  ])
  assert.equal(e.endDraw(), 2)
  assert.deepEqual(e.selection, { start: 1, end: 3 })
  assert.equal(changes, 3)
  e.undo()
  assert.deepEqual(arr2(e), [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
  ])
  assert.equal(e.canUndo, false)
})

test('a draw stroke stops at the file end, and an empty one leaves no undo step', () => {
  const e = stereo(f(1, 2), f(3, 4))
  e.setCursor(1)
  e.beginDraw()
  assert.equal(e.drawFrame(0.5, 0.5), true)
  assert.equal(e.drawFrame(0.1, 0.1), false)
  assert.equal(e.endDraw(), 1)
  assert.equal(e.length, 2)
  assert.deepEqual(arr2(e), [
    [1, 0.5],
    [3, 0.5],
  ])
  const g = stereo(f(1), f(2))
  g.beginDraw()
  assert.equal(g.endDraw(), 0)
  assert.equal(g.canUndo, false)
})

test('drawing needs a stereo file and no stroke under way', () => {
  assert.equal(ed(f(1, 2)).beginDraw(), false)
  assert.equal(stereo(f(), f()).beginDraw(), false)
  const e = stereo(f(1), f(2))
  assert.equal(e.drawFrame(0, 0), false)
  assert.equal(e.beginDraw(), true)
  assert.equal(e.beginDraw(), false)
})

test('an undo or another edit during a draw stroke ends the stroke first, as its own undo step', () => {
  const e = stereo(f(1, 2, 3), f(4, 5, 6))
  e.beginDraw()
  e.drawFrame(0.5, 0.5)
  assert.equal(e.undo(), true)
  assert.deepEqual(arr2(e), [
    [1, 2, 3],
    [4, 5, 6],
  ])
  assert.equal(e.drawFrame(0, 0), false)
  assert.equal(e.endDraw(), 0)
  assert.equal(e.redo(), true)
  e.beginDraw()
  e.drawFrame(0.25, 0.25)
  e.select(2, 3)
  e.silence()
  assert.deepEqual(arr2(e), [
    [0.25, 2, 0],
    [0.25, 5, 0],
  ])
  e.undo()
  e.undo()
  assert.deepEqual(arr2(e), [
    [0.5, 2, 3],
    [0.5, 5, 6],
  ])
})

test('paste with select highlights the pasted audio', () => {
  const e = ed(f(1, 2, 3, 4))
  e.select(0, 2)
  e.copy()
  e.setCursor(4)
  e.paste({ select: true })
  assert.deepEqual(e.selection, { start: 4, end: 6 })
})

test('setUndoLimit caps the undo steps, and 0 turns undo off', () => {
  const e = ed(f(1, 2, 3, 4))
  e.setUndoLimit(1)
  e.select(0, 1)
  e.silence()
  e.select(1, 2)
  e.silence()
  assert.equal(e.undo(), true)
  assert.equal(e.canUndo, false)
  e.setUndoLimit(0)
  e.select(2, 3)
  e.silence()
  assert.equal(e.canUndo, false)
})

test('with no selection, the target is the default range, held to the file', () => {
  const e = ed(f(1, 2, 3, 4, 5))
  e.setDefaultRange(() => ({ start: 1, end: 9 }))
  assert.deepEqual(e.target(), { start: 1, end: 5 })
  e.select(0, 2)
  assert.deepEqual(e.target(), { start: 0, end: 2 })
  e.setCursor(0)
  e.setDefaultRange(null)
  assert.deepEqual(e.target(), { start: 0, end: 5 })
})

test('an empty default range falls back to the whole file', () => {
  const e = ed(f(1, 2, 3))
  e.setDefaultRange(() => ({ start: 2, end: 2 }))
  assert.deepEqual(e.target(), { start: 0, end: 3 })
})

test('transform runs on the default range when nothing is selected', () => {
  const e = ed(f(1, 2, 3, 4))
  e.setDefaultRange(() => ({ start: 1, end: 3 }))
  e.transform((c) => c.map((x) => x.map((v) => -v)))
  assert.deepEqual(arr(e), [1, -2, -3, 4])
  assert.deepEqual(e.selection, { start: 1, end: 3 })
})

test('process with nothing selected selects what it processed', async () => {
  const e = ed(f(1, 2, 3, 4))
  await e.process(async (c) => c)
  assert.deepEqual(e.selection, { start: 0, end: 4 })
  e.setCursor(0)
  e.setDefaultRange(() => ({ start: 1, end: 3 }))
  await e.process(async (c) => c.map((x) => x.subarray(0, 1)))
  assert.deepEqual(e.selection, { start: 1, end: 2 })
})

test('with Smooth Delete on, cut and delete fill the join, as one undo step', () => {
  const wave = Float32Array.from({ length: 2000 }, (_, i) => (i < 1000 ? Math.sin(i / 9) : 0.6 - (i % 50) / 100))
  for (const run of ['cut', 'delete'] as const) {
    const e = ed(wave.slice())
    e.setSmoothDelete(true)
    e.select(800, 1000)
    assert.equal(e[run](), true)
    const joined = Float32Array.from([...wave.subarray(0, 800), ...wave.subarray(1000)])
    assert.deepEqual(e.data, smoothJoin([joined], 800))
    assert.equal(e.length, 1800)
    assert.equal(e.cursor, 800)
    assert.equal(e.undo(), true)
    assert.deepEqual(e.data[0], wave)
    assert.equal(e.undo(), false)
  }
})

test('Smooth Delete is off until set, and never smooths a one-channel delete', () => {
  const wave = Float32Array.from({ length: 600 }, (_, i) => (i < 300 ? 0.5 : -0.5))
  const plain = ed(wave.slice())
  plain.select(250, 300)
  plain.delete()
  assert.deepEqual(plain.data[0], Float32Array.from([...wave.subarray(0, 250), ...wave.subarray(300)]))
  const e = stereo(wave.slice(), wave.slice())
  e.setSmoothDelete(true)
  e.setChannel('left')
  e.select(250, 300)
  e.delete()
  assert.deepEqual(e.data[1], wave)
  assert.deepEqual(
    Array.from(e.data[0].subarray(250, 300)),
    Array.from({ length: 50 }, () => 0),
  )
  assert.deepEqual(e.data[0].subarray(300), wave.subarray(300))
})

/** The frame indices the comparison reads while `run` edits. It reads samples through Uint32Array views. */
function comparedFrames(run: () => void): number[] {
  const real = globalThis.Uint32Array
  const reads: number[] = []
  globalThis.Uint32Array = function (buffer: ArrayBufferLike, offset: number, length: number) {
    return new Proxy(new real(buffer, offset, length), {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads.push(Number(key))
        return Reflect.get(target, key)
      },
    })
  } as unknown as Uint32ArrayConstructor
  try {
    run()
  } finally {
    globalThis.Uint32Array = real
  }
  return reads
}

test('silencing a short range compares no samples outside it', () => {
  const e = ed(new Float32Array(100_000).fill(0.5))
  e.select(50_000, 50_010)
  const reads = comparedFrames(() => e.silence())
  assert.ok(reads.length > 0)
  assert.ok(reads.every((i) => i >= 50_000 && i < 50_010))
})

test('a smooth delete compares only samples near the join', () => {
  const e = ed(Float32Array.from({ length: 100_000 }, (_, i) => Math.sin(i / 7)))
  e.setSmoothDelete(true)
  e.select(50_000, 50_010)
  const reads = comparedFrames(() => e.delete())
  assert.ok(reads.length > 0)
  assert.ok(reads.every((i) => i >= 50_000 - 128 && i < 50_000 + 128 + 10))
})

test('a sample rate change reads no samples', () => {
  const e = ed(new Float32Array(100_000))
  assert.deepEqual(
    comparedFrames(() => e.setSampleRate(48000)),
    [],
  )
})

test('onAudio gets the old and new arrays and the exact change, before onChange', () => {
  const e = ed(f(1, 2, 3, 4, 5, 6))
  const log: unknown[] = []
  e.onAudio = (before, after, change) => {
    assert.equal(after, e.data)
    log.push([Array.from(before[0]), Array.from(after[0]), change])
  }
  e.onChange = () => log.push('change')
  e.select(1, 3)
  e.cut()
  assert.deepEqual(log.splice(0), [[[1, 2, 3, 4, 5, 6], [1, 4, 5, 6], { start: 1, removed: 2, inserted: 0 }], 'change'])
  e.select(1, 2)
  e.silence()
  assert.deepEqual(log.splice(0), [[[1, 4, 5, 6], [1, 0, 5, 6], { start: 1, removed: 1, inserted: 1 }], 'change'])
  e.undo()
  assert.deepEqual(log.splice(0), [[[1, 0, 5, 6], [1, 4, 5, 6], { start: 1, removed: 1, inserted: 1 }], 'change'])
  e.setSampleRate(22050)
  assert.deepEqual(log, ['change'])
})

test('onAudio gets the same arrays twice for a drawn frame', () => {
  const e = stereo(f(1, 2), f(3, 4))
  e.beginDraw()
  const calls: unknown[] = []
  e.onAudio = (before, after, change) => calls.push([before === e.data, after === e.data, change])
  e.drawFrame(0.5, 0.5)
  assert.deepEqual(calls, [[true, true, { start: 0, removed: 1, inserted: 1 }]])
})
