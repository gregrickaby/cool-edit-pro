import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Editor, type Change } from '../../src/domain/editor.ts'
import type { Audio, Channels, EditChannel, SampleFormat } from '../../src/domain/audio.ts'
import type { Range } from '../../src/domain/edits.ts'

const FRAMES = 2000

const format = (channels: 1 | 2): SampleFormat => ({ sampleRate: 44100, bits: 16, channels })

const bits = (c: Float32Array) => new Uint32Array(c.buffer, c.byteOffset, c.length)

// Seeded noise with a -0 and a NaN (with a payload) near the start, the middle and the end.
function noise(frames: number, seed: number): Float32Array {
  let state = seed
  const out = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    out[i] = state / 2 ** 31 - 1
  }
  if (frames >= 20) {
    for (const at of [3, frames / 2, frames - 4]) {
      out[at] = -0
      bits(out)[at + 1] = 0x7fc00001
    }
  }
  return out
}

const stereoNoise = (frames = FRAMES): Audio => ({ format: format(2), data: [noise(frames, 1), noise(frames, 2)] })
const monoNoise = (frames = FRAMES): Audio => ({ format: format(1), data: [noise(frames, 3)] })
const constant = (value: number, frames = FRAMES): Audio => ({
  format: format(2),
  data: [new Float32Array(frames).fill(value), new Float32Array(frames).fill(value)],
})

/** The reference: the smallest frame range where `a` and `b` differ, compared bit for bit across both whole buffers. */
function fullChange(a: Channels, b: Channels): Change {
  const la = a[0]?.length ?? 0
  const lb = b[0]?.length ?? 0
  if (a.length !== b.length) return { start: 0, removed: la, inserted: lb }
  const ua = a.map(bits)
  const ub = b.map(bits)
  const min = Math.min(la, lb)
  let start = 0
  while (start < min && ua.every((c, i) => c[start] === ub[i][start])) start++
  let tail = 0
  while (tail < min - start && ua.every((c, i) => c[la - 1 - tail] === ub[i][lb - 1 - tail])) tail++
  return { start, removed: la - start - tail, inserted: lb - start - tail }
}

const snapshot = (e: Editor): Audio => ({ format: { ...e.format }, data: e.data.map((c) => c.slice()) })

function assertSameSamples(actual: Channels, expected: Channels, what: string): void {
  assert.equal(actual.length, expected.length, `${what}: channel count`)
  actual.forEach((c, ch) => {
    assert.equal(c.length, expected[ch].length, `${what}: length of channel ${ch}`)
    const a = bits(c)
    const b = bits(expected[ch])
    assert.equal(
      a.findIndex((x, i) => x !== b[i]),
      -1,
      `${what}: first differing frame of channel ${ch}`,
    )
  })
}

function assertSameAudio(e: Editor, expected: Audio, what: string): void {
  assert.deepEqual(e.format, expected.format, `${what}: format`)
  assertSameSamples(e.data, expected.data, what)
}

/** `change` turns `from` into `to`: the frames outside it are kept, and the ones inside come from `to`. */
function assertChange(change: Change | null, from: Channels, to: Channels, what: string): void {
  assert.ok(change, `${what}: lastChange is set`)
  const { start, removed, inserted } = change
  if (from.length !== to.length) {
    assert.equal(removed, from[0].length, `${what}: removed is the whole old length`)
    assert.equal(inserted, to[0].length, `${what}: inserted is the whole new length`)
    return
  }
  const spliced = from.map((c, i) => {
    const head = c.subarray(0, start)
    const middle = to[i].subarray(start, start + inserted)
    const tail = c.subarray(start + removed)
    const out = new Float32Array(head.length + middle.length + tail.length)
    bits(out).set(bits(head))
    bits(out).set(bits(middle), head.length)
    bits(out).set(bits(tail), head.length + middle.length)
    return out
  })
  assertSameSamples(spliced, to, `${what}: lastChange ${JSON.stringify(change)}`)
}

/** Checks undo, redo and `lastChange` for the step that turned `before` into the editor's current audio. */
function assertStep(e: Editor, before: Audio): void {
  const after = snapshot(e)
  assertChange(e.lastChange, before.data, after.data, 'edit')
  assert.equal(e.undo(), true, 'undo')
  assertSameAudio(e, before, 'after undo')
  assertChange(e.lastChange, after.data, before.data, 'undo')
  assert.equal(e.redo(), true, 'redo')
  assertSameAudio(e, after, 'after redo')
  assertChange(e.lastChange, before.data, after.data, 'redo')
}

interface Op {
  name: string
  run: (e: Editor, sel: Range, cursor: number) => unknown
  smooth?: boolean
  valid?: (audio: Audio) => boolean
}

const clipFor = (e: Editor, frames: number): Float32Array[] =>
  Array.from({ length: e.lanes.length }, (_, i) => noise(frames, 10 + i))

const half = (clip: Float32Array[]) => clip.map((c) => c.map((x) => x * 0.5))
const doubled = (clip: Float32Array[]) =>
  clip.map((c) => {
    const out = new Float32Array(c.length * 2)
    out.set(c)
    out.set(c, c.length)
    return out
  })
const shortened = (clip: Float32Array[]) => clip.map((c) => c.slice(0, Math.floor(c.length / 2)))

const select = (e: Editor, sel: Range) => e.select(sel.start, sel.end)

const paste = (extra: number, select_: boolean) => (e: Editor, sel: Range) => {
  select(e, sel)
  e.clipboard = clipFor(e, Math.max(1, sel.end - sel.start + extra))
  return e.paste({ select: select_ })
}

const notEmpty = (audio: Audio) => audio.data[0].length > 0

const ops: Op[] = [
  ...[false, true].flatMap((smooth): Op[] =>
    (['cut', 'delete'] as const).map((edit) => ({
      name: `${edit}, Smooth Delete ${smooth ? 'on' : 'off'}`,
      smooth,
      valid: notEmpty,
      run: (e, sel) => {
        select(e, sel)
        return e[edit]()
      },
    })),
  ),
  { name: 'paste longer than the selection', valid: notEmpty, run: paste(7, false) },
  { name: 'paste shorter than the selection', valid: notEmpty, run: paste(-7, false) },
  { name: 'paste equal to the selection', valid: notEmpty, run: paste(0, false) },
  { name: 'paste with select', valid: notEmpty, run: paste(7, true) },
  {
    name: 'paste at a cursor',
    run: (e, _, cursor) => {
      e.setCursor(cursor)
      e.clipboard = clipFor(e, 25)
      return e.paste()
    },
  },
  {
    name: 'silence',
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      return e.silence()
    },
  },
  {
    name: 'trim',
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      return e.trim()
    },
  },
  {
    name: 'insert over a selection',
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      e.insert(clipFor(e, 25))
    },
  },
  {
    name: 'insert at a cursor',
    run: (e, _, cursor) => {
      e.setCursor(cursor)
      e.insert(clipFor(e, 25))
    },
  },
  { name: 'insertAt', run: (e, sel) => e.insertAt(clipFor(e, 25), sel.start, sel.end, e.lanes) },
  ...(
    [
      ['same length', half],
      ['longer', doubled],
      ['shorter', shortened],
    ] as const
  ).map(([size, fn]): Op => ({
    name: `transform, ${size}`,
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      return e.transform(fn)
    },
  })),
  {
    name: 'rewrite',
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      return e.rewrite(half)
    },
  },
  ...(
    [
      ['same length', half, 0],
      ['longer', doubled, 0],
      ['with frames after the target', half, 30],
    ] as const
  ).map(([size, fn, after]): Op => ({
    name: `process, ${size}`,
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      return e.process(async (clip) => fn(clip), after)
    },
  })),
  {
    name: 'generate over a selection',
    valid: notEmpty,
    run: (e, sel) => {
      select(e, sel)
      return e.generate(async () => clipFor(e, 25))
    },
  },
  {
    name: 'generate at a cursor',
    run: (e, _, cursor) => {
      e.setCursor(cursor)
      return e.generate(async () => clipFor(e, 25))
    },
  },
  {
    name: 'Draw stroke',
    valid: (audio) => audio.format.channels === 2 && notEmpty(audio),
    run: (e, sel) => {
      e.setCursor(sel.start)
      assert.equal(e.beginDraw(), true)
      for (let i = 0; i < 15; i++) e.drawFrame(i / 32, -i / 32)
      return e.endDraw() > 0
    },
  },
  {
    name: 'replaceAudio, same channel count',
    valid: notEmpty,
    run: (e, sel) => {
      const data = e.data.map((c) => c.slice())
      for (const c of data) c.set(half([c.slice(sel.start, sel.end)])[0], sel.start)
      e.replaceAudio({ format: { ...e.format, bits: 32 }, data })
    },
  },
  {
    name: 'replaceAudio, channel count change',
    valid: notEmpty,
    run: (e) => {
      const channels = e.format.channels === 2 ? 1 : 2
      const data = Array.from({ length: channels }, () => e.data[0].slice())
      e.replaceAudio({ format: { ...e.format, channels }, data })
    },
  },
  { name: 'setSampleRate', run: (e) => e.setSampleRate(48000) },
]

/** Runs `op` on a copy of `audio` and checks that the step is exact and no bigger than the frames that differ. */
function check(audio: Audio, channel: EditChannel, sel: Range, cursor: number, op: Op): () => Promise<void> {
  return async () => {
    const e = new Editor({ format: audio.format, data: audio.data.map((c) => c.slice()) })
    e.setChannel(channel)
    e.setSmoothDelete(op.smooth ?? false)
    const before = snapshot(e)
    assert.notEqual(await op.run(e, sel, cursor), false, 'the edit ran')
    const full = fullChange(before.data, e.data)
    const limit = 4 * (before.data.length * full.removed + e.data.length * full.inserted)
    assert.ok(e.historyBytes <= limit, `historyBytes ${e.historyBytes} is over ${limit}`)
    assertStep(e, before)
  }
}

const channelsOf = (audio: Audio): EditChannel[] => (audio.format.channels === 2 ? ['both', 'left', 'right'] : ['both'])

const files: [string, Audio][] = [
  ['stereo noise', stereoNoise()],
  ['mono noise', monoNoise()],
  ['constant stereo', constant(0.25)],
]

for (const [file, audio] of files) {
  const n = audio.data[0].length
  const selections: [string, Range, number][] = [
    ['first frame', { start: 0, end: 1 }, 0],
    ['last frame', { start: n - 1, end: n }, n - 1],
    ['first frames', { start: 0, end: 10 }, 0],
    ['middle', { start: n / 2 - 5, end: n / 2 + 5 }, n / 2],
    ['last frames', { start: n - 10, end: n }, n - 10],
    ['whole file', { start: 0, end: n }, n],
  ]
  for (const channel of channelsOf(audio))
    for (const [where, sel, cursor] of selections)
      for (const op of ops)
        if (op.valid?.(audio) ?? true)
          test(`${op.name} is exact on ${file}, ${where}, ${channel} channel`, check(audio, channel, sel, cursor, op))

  // Smooth Delete joins close to each end, where its fill window is cut short.
  for (const op of ops.filter((o) => o.smooth !== undefined))
    for (const distance of [1, 5, 40, 200])
      for (const [end, start] of [
        ['start', distance],
        ['end', n - 20 - distance],
      ] as const)
        test(
          `${op.name} is exact on ${file} with a join ${distance} frames from the ${end}`,
          check(audio, 'both', { start, end: start + 20 }, start, op),
        )
}

for (const [file, audio] of [
  ['an empty stereo file', stereoNoise(0)],
  ['an empty mono file', monoNoise(0)],
] as const)
  for (const channel of channelsOf(audio))
    for (const op of ops.filter((o) => ['insert at a cursor', 'paste at a cursor'].includes(o.name)))
      test(`${op.name} is exact on ${file}, ${channel} channel`, check(audio, channel, { start: 0, end: 0 }, 0, op))

test('silencing silence is an exact step that holds no samples', async () => {
  const silence: Op = ops.find((o) => o.name === 'silence')!
  await check(constant(0), 'both', { start: 1000, end: 1010 }, 1000, silence)()
})

const otherEdits: [string, (e: Editor) => void][] = [
  [
    'a silence elsewhere',
    (e) => {
      e.select(1500, 1600)
      assert.equal(e.silence(), true)
    },
  ],
  [
    'a delete before it',
    (e) => {
      e.select(100, 150)
      assert.equal(e.delete(), true)
    },
  ],
]

for (const method of ['process', 'generate'] as const)
  for (const [name, other] of otherEdits)
    test(`a ${method} that finishes after ${name} still undoes exactly`, async () => {
      const e = new Editor(stereoNoise())
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      e.select(1000, 1100)
      const done = e[method](async (clip) => {
        await gate
        return half(clip)
      })
      other(e)
      const before = snapshot(e)
      release()
      await done
      assertStep(e, before)
    })

test('a sample rate change compares no samples', () => {
  const e = new Editor(stereoNoise())
  assert.equal(e.setSampleRate(48000), true)
  assert.deepEqual(e.lastChange, { start: 0, removed: 0, inserted: 0 })
})

test('silencing a short range compares only samples in that range', () => {
  const e = new Editor(constant(0))
  e.select(1000, 1010)
  assert.equal(e.silence(), true)
  const { start, removed, inserted } = e.lastChange!
  assert.ok(start >= 1000 && start <= 1010, `start ${start} is outside 1000 to 1010`)
  assert.deepEqual({ removed, inserted }, { removed: 0, inserted: 0 })
})

test('deleting frames compares only samples in that range', () => {
  const e = new Editor(constant(0.25))
  e.select(1000, 1010)
  assert.equal(e.delete(), true)
  assert.deepEqual(e.lastChange, { start: 1000, removed: 10, inserted: 0 })
})
