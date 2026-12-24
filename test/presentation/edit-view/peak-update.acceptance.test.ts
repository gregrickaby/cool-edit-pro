import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SampleFormat } from '../../../src/domain/audio.ts'
import { Editor, type Change } from '../../../src/domain/editor.ts'
import * as pyramid from '../../../src/presentation/edit-view/peak-pyramid.ts'

const { buildPyramid, pyramidFor } = pyramid

type LinkPeaks = (before: Float32Array[], after: Float32Array[], change: Change) => void
interface Wired {
  onAudio?: LinkPeaks
}

// Not a multiple of 256, so the last block is partial.
const FRAMES = 200_123
const BLOCK = 256

const format = (channels: 1 | 2): SampleFormat => ({ sampleRate: 48000, bits: 32, channels })

/** Seeded noise inside -0.5 to 0.5, so a full-scale sample stands out in its block. */
function noise(frames: number, seed: number): Float32Array {
  let s = seed >>> 0
  return Float32Array.from({ length: frames }, () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32 - 0.5
  })
}

const stereo = () => new Editor({ format: format(2), data: [noise(FRAMES, 1), noise(FRAMES, 2)] })
const mono = (samples: Float32Array) => new Editor({ format: format(1), data: [samples] })

function linkPeaksExport(): LinkPeaks {
  const link = (pyramid as unknown as { linkPeaks?: LinkPeaks }).linkPeaks
  assert.ok(typeof link === 'function', 'peak-pyramid.ts must export linkPeaks')
  return link
}

/** Wires linkPeaks to the editor's onAudio and records each call. */
function wire(editor: Editor) {
  const link = linkPeaksExport()
  const calls: { before: Float32Array[]; after: Float32Array[]; change: Change }[] = []
  ;(editor as unknown as Wired).onAudio = (before, after, change) => {
    calls.push({ before, after, change })
    link(before, after, change)
  }
  return calls
}

const readPeaks = (editor: Editor) => editor.data.forEach((c) => pyramidFor(c))

function assertPeaks(editor: Editor, label: string): void {
  editor.data.forEach((c, i) => assert.deepEqual(pyramidFor(c), buildPyramid(c), `${label}, channel ${i}`))
}

/** Builds the peaks, runs one edit, and checks the onAudio call and the peaks after it. */
function check(editor: Editor, calls: ReturnType<typeof wire>, label: string, edit: () => unknown): void {
  readPeaks(editor)
  const earlier = [...editor.data]
  const count = calls.length
  edit()
  assert.equal(calls.length, count + 1, `${label}: editor.onAudio was not called once`)
  const { before, after } = calls[count]
  assert.equal(before.length, earlier.length, `${label}: onAudio before has the earlier channel count`)
  earlier.forEach((c, i) => assert.equal(before[i], c, `${label}: onAudio before is the earlier data`))
  assert.equal(after.length, editor.data.length, `${label}: onAudio after has the new channel count`)
  editor.data.forEach((c, i) => assert.equal(after[i], c, `${label}: onAudio after is the new data`))
  assertPeaks(editor, label)
}

const edits: [string, (editor: Editor) => void][] = [
  [
    'cut',
    (e) => {
      e.select(1000, 71_000)
      assert.equal(e.cut(), true)
    },
  ],
  [
    'paste',
    (e) => {
      e.select(10, 5010)
      e.copy()
      e.setCursor(123_456)
      assert.equal(e.paste(), true)
    },
  ],
  [
    'silence',
    (e) => {
      e.select(70_000, 80_000)
      assert.equal(e.silence(), true)
    },
  ],
  [
    'an effect',
    (e) => {
      e.select(3000, 90_000)
      assert.equal(
        e.transform((clip) => clip.map((c) => c.map((s) => s * 2))),
        true,
      )
    },
  ],
]

for (const [name, edit] of edits) {
  test(`peaks match a full rebuild after ${name}`, () => {
    const editor = stereo()
    const calls = wire(editor)
    check(editor, calls, name, () => edit(editor))
  })
}

for (const step of ['undo', 'redo'] as const) {
  test(`peaks match a full rebuild after ${step}`, () => {
    const editor = stereo()
    const calls = wire(editor)
    editor.select(1000, 71_000)
    editor.cut()
    if (step === 'redo') check(editor, calls, 'undo', () => editor.undo())
    check(editor, calls, step, () => editor[step]())
  })
}

test('peaks match a full rebuild after two edits with no peak read between them', () => {
  const editor = stereo()
  const calls = wire(editor)
  readPeaks(editor)
  editor.select(1000, 9000)
  editor.cut()
  editor.select(100_000, 120_000)
  editor.silence()
  assert.equal(calls.length, 2, 'editor.onAudio was not called for each edit')
  assertPeaks(editor, 'cut then silence')
})

test('silencing 100 frames reads only the samples in the affected blocks', () => {
  const link = linkPeaksExport()
  const start = 499_950
  const end = start + 100
  const old = noise(1_000_000, 3)
  old[500_000] = 1
  const plain = old.slice()
  plain.fill(0, start, end)
  const reads = new Set<number>()
  const after = new Proxy(plain.slice(), {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.add(Number(key))
      return Reflect.get(target, key)
    },
  })
  pyramidFor(old)
  link([old], [after], { start, removed: end - start, inserted: end - start })
  const updated = pyramidFor(after)
  const first = Math.floor(start / BLOCK) * BLOCK
  const last = Math.ceil(end / BLOCK) * BLOCK
  const outside = [...reads].filter((i) => i < first || i >= last)
  assert.equal(outside.length, 0, `linkPeaks read ${outside.length} samples outside frames ${first} to ${last}`)
  assert.ok(reads.size > 0, 'linkPeaks read no sample of the new audio')
  assert.deepEqual(updated, buildPyramid(plain))
})

/** One boundary edit, then its undo, each checked against a full rebuild. */
function boundary(editor: Editor, label: string, edit: () => unknown): void {
  const calls = wire(editor)
  check(editor, calls, label, edit)
  check(editor, calls, `undo of ${label}`, () => editor.undo())
}

const spiked = (frames: number, at: number) => {
  const samples = noise(frames, 4)
  samples[at] = 1
  return samples
}

test('peaks match a full rebuild after a change at the first sample', () => {
  const editor = mono(spiked(FRAMES, 0))
  editor.select(0, 1)
  boundary(editor, 'delete of the first sample', () => editor.delete())
})

test('peaks match a full rebuild after a change at the last sample', () => {
  const editor = mono(spiked(FRAMES, FRAMES - 1))
  editor.select(FRAMES - 1, FRAMES)
  boundary(editor, 'silence of the last sample', () => editor.silence())
})

test('peaks match a full rebuild in a file shorter than one block', () => {
  const editor = mono(spiked(100, 50))
  editor.select(40, 60)
  boundary(editor, 'delete in a short file', () => editor.delete())
})

test('peaks match a full rebuild after an edit that empties the file', () => {
  const editor = mono(noise(FRAMES, 5))
  editor.selectAll()
  boundary(editor, 'delete of the whole file', () => editor.delete())
})

test('peaks match a full rebuild after an edit to an empty file', () => {
  const editor = mono(new Float32Array(0))
  boundary(editor, 'insert into an empty file', () => editor.insert([noise(1000, 6)]))
})

test('peaks match a full rebuild after a change of channel count', () => {
  const editor = mono(noise(FRAMES, 7))
  boundary(editor, 'mono to stereo', () =>
    editor.replaceAudio({ format: format(2), data: [noise(FRAMES, 8), noise(FRAMES, 9)] }),
  )
})

test('linkPeaks can be assigned to onAudio directly', () => {
  const editor = stereo()
  ;(editor as unknown as Wired).onAudio = linkPeaksExport()
  readPeaks(editor)
  editor.select(1000, 71_000)
  editor.cut()
  assertPeaks(editor, 'cut')
})
