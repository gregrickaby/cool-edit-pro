import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_BLOCK_HUE,
  MAX_GROUPS,
  applyGroupPlan,
  defaultGroupHue,
  groupHue,
  planGroup,
  sharedGroup,
  withGroupMates,
  MAX_TRACKS,
  blockEdges,
  conformSource,
  conformedLength,
  createBlock,
  createSession,
  emptyTrack,
  freeTrack,
  moveBlock,
  snapFrame,
  envelopeCurve,
  envelopeY,
  mixDown,
  mixSession,
  runMix,
  trimMixRequest,
  panEnvelopeGains,
  panGains,
  sessionFrames,
  reframeBlock,
  splitBlock,
  canJoinBlocks,
  joinBlocks,
  takeForInput,
  type EnvelopePoint,
  type MultitrackSession,
  type WaveBlock,
} from '../../src/domain/multitrack.ts'
import { createTrackEqState, defaultTrackEq, designTrackEq, processTrackEq } from '../../src/domain/track-eq.ts'

interface CaseTrack {
  volumeDb: number
  pan: number
  start: number
  blockVolumeDb?: number
  blockPan?: number
  volumeEnvelope?: EnvelopePoint[]
  panEnvelope?: EnvelopePoint[]
  volumeSplines?: boolean
  panSplines?: boolean
}
interface Case {
  name: string
  toleranceSteps: number
  sampleRate: number
  blockLength: number
  frames: number
  tracks: CaseTrack[]
  source: [number, number, number][]
  windows: { start: number; mix: [number, number][] }[]
}

const cases: Case[] = JSON.parse(readFileSync(new URL('./multitrack-cases.json', import.meta.url), 'utf8'))
const STEP = 1 / 32768

function block(over: Partial<WaveBlock> = {}): WaveBlock {
  return {
    source: 'a',
    start: 0,
    offset: 0,
    length: 4,
    mute: false,
    locked: false,
    playOnly: false,
    volumeDb: 0,
    pan: 0,
    volumeEnvelope: [],
    panEnvelope: [],
    volumeSplines: false,
    panSplines: false,
    hue: DEFAULT_BLOCK_HUE,
    ...over,
  }
}

function session(blocks: WaveBlock[][]): MultitrackSession {
  const s = createSession(48000, 32, blocks.length)
  blocks.forEach((b, i) => (s.tracks[i].blocks = b))
  return s
}

const ones = (n: number) => new Float32Array(n).fill(1)
const leftAt = (pan: number) => Math.fround(panGains(pan, 0)[0])

test('panGains follows Cool Edit: 61 dB × (pan / 100)² off the quieter side, stretched past 55 dB', () => {
  const [l50, r50] = panGains(-50, 0)
  assert.equal(l50, 1)
  assert.ok(Math.abs(r50 - 0.1727825980507863) < 1e-15)
  const [l25] = panGains(25, 0)
  assert.ok(Math.abs(l25 - 0.6447257261795367) < 1e-15)
  const [, hardLeftR] = panGains(-100, 0)
  assert.ok(Math.abs(hardLeftR - 1.778279410038923e-6) < 1e-20)
  const [c1, c2] = panGains(0, -6)
  assert.ok(Math.abs(c1 - 0.5011872336272722) < 1e-15)
  assert.equal(c1, c2)
})

test('panEnvelopeGains reads Cool Edit’s table at y × 9999', () => {
  // The table's middle entry sits at pan 0.02, so y 0.5 reads a hair under 1 on the left.
  const [mid, midR] = panEnvelopeGains(0.5)
  assert.ok(Math.abs(mid - 1) < 1e-6 && midR === 1)
  const [l, r] = panEnvelopeGains(0)
  assert.equal(r, 1)
  assert.equal(l, Math.fround(panGains(100, 0)[0]))
  const [l38] = panEnvelopeGains(0.38)
  const v = Math.fround(Math.fround(0.38) * 9999) - 3799
  assert.ok(Math.abs(l38 - (leftAt(24.02) * (1 - v) + v * leftAt(24))) < 1e-7)
})

test('envelopeY draws straight lines between the points and holds the ends', () => {
  const pts = [
    { frame: 2, y: 0 },
    { frame: 12, y: 1 },
    { frame: 14, y: 1 },
  ]
  assert.equal(envelopeY(pts, 0, 1), 0)
  assert.equal(envelopeY(pts, 7, 1), 0.5)
  assert.equal(envelopeY(pts, 12, 1), 1)
  assert.equal(envelopeY(pts, 20, 1), 1)
  assert.equal(envelopeY([], 3, 0.5), 0.5)
})

test('envelopeCurve draws Spline Curves through the B-spline, from the first point to the last', () => {
  const pts = [
    { frame: 0, y: 0 },
    { frame: 10, y: 1 },
    { frame: 20, y: 0 },
  ]
  const curve = envelopeCurve(pts, 1, true)
  assert.equal(curve(-5), 0)
  assert.ok(Math.abs(curve(0)) < 1e-12)
  assert.ok(Math.abs(curve(10) - 2 / 3) < 1e-9)
  assert.ok(Math.abs(curve(20)) < 1e-12)
  assert.equal(curve(30), 0)
  assert.equal(envelopeCurve(pts, 1, false)(10), 1)
  assert.equal(envelopeCurve([{ frame: 4, y: 0.3 }], 1, true)(9), 0.3)
  assert.equal(envelopeCurve([], 0.5, true)(9), 0.5)
})

for (const c of cases) {
  test(`mixSession matches Cool Edit's mixdown, ${c.name}`, () => {
    const l = new Float32Array(c.blockLength)
    const r = new Float32Array(c.blockLength)
    for (const [f, a, b] of c.source) {
      l[f] = a
      r[f] = b
    }
    const s = session(
      c.tracks.map((t) => [
        block({
          start: t.start,
          length: c.blockLength,
          volumeDb: t.blockVolumeDb ?? 0,
          pan: t.blockPan ?? 0,
          volumeEnvelope: t.volumeEnvelope ?? [],
          panEnvelope: t.panEnvelope ?? [],
          volumeSplines: t.volumeSplines ?? false,
          panSplines: t.panSplines ?? false,
        }),
      ]),
    )
    c.tracks.forEach((t, i) => {
      s.tracks[i].volumeDb = t.volumeDb
      s.tracks[i].pan = t.pan
    })
    assert.equal(sessionFrames(s), c.frames)
    const sources = new Map([['a', [l, r]]])
    for (const w of c.windows) {
      const [ml, mr] = mixSession(s, sources, w.start, w.mix.length)
      w.mix.forEach(([el, er], i) => {
        // Cool Edit rounds each product to float32 in another order, and restarts envelope ramps at its mix chunks.
        assert.ok(Math.abs(ml[i] - el) < c.toleranceSteps * STEP, `L at ${w.start + i}: ${ml[i]} vs ${el}`)
        assert.ok(Math.abs(mr[i] - er) < c.toleranceSteps * STEP, `R at ${w.start + i}: ${mr[i]} vs ${er}`)
      })
    }
  })
}

test('mixSession sums overlapping blocks, reads the offset and plays mono in both channels', () => {
  const src = Float32Array.from([1, 2, 3, 4, 5, 6])
  const s = session([[block({ start: 1, offset: 2, length: 3 })], [block({ start: 2, length: 2 })]])
  const [l, r] = mixSession(s, new Map([['a', [src]]]), 0, 6)
  assert.deepEqual(Array.from(l), [0, 3, 4 + 1, 5 + 2, 0, 0])
  assert.deepEqual(Array.from(r), Array.from(l))
})

test('mixSession leaves out muted tracks and blocks, and plays only soloed tracks when any is soloed', () => {
  const src = [ones(4)]
  const sources = new Map([['a', src]])
  const s = session([[block()], [block()], [block()]])
  s.tracks[0].mute = true
  s.tracks[1].blocks[0].mute = true
  assert.deepEqual(Array.from(mixSession(s, sources, 0, 1)[0]), [1])
  s.tracks[0].solo = true
  assert.deepEqual(Array.from(mixSession(s, sources, 0, 1)[0]), [0])
  s.tracks[0].mute = false
  assert.deepEqual(Array.from(mixSession(s, sources, 0, 1)[0]), [1])
})

test('mixSession multiplies the block and track gains', () => {
  const s = session([[block({ volumeDb: -6, pan: -50 })]])
  s.tracks[0].pan = 25
  const [l, r] = mixSession(s, new Map([['a', [ones(4)]]]), 0, 1)
  const [bl, br] = panGains(-50, -6)
  const [tl, tr] = panGains(25, 0)
  assert.equal(l[0], Math.fround(bl * tl))
  assert.equal(r[0], Math.fround(br * tr))
})

test('mixSession reads silence for a missing source or frames past it', () => {
  const s = session([[block({ length: 10 })], [block({ source: 'gone' })]])
  const [l] = mixSession(s, new Map([['a', [ones(4)]]]), 2, 4)
  assert.deepEqual(Array.from(l), [1, 1, 0, 0])
})

test('mixDown renders the whole session, or a range, as a stereo float file', () => {
  const s = session([[block({ start: 2, length: 3 })]])
  const whole = mixDown(s, new Map([['a', [ones(4)]]]))
  assert.deepEqual(whole.format, { sampleRate: 48000, bits: 32, channels: 2 })
  assert.deepEqual(Array.from(whole.data[0]), [0, 0, 1, 1, 1])
  const part = mixDown(s, new Map([['a', [ones(4)]]]), 3, 1)
  assert.deepEqual(Array.from(part.data[1]), [1])
})

test('createSession names its tracks and holds up to 128', () => {
  const s = createSession(44100, 16, 3)
  assert.deepEqual(
    s.tracks.map((t) => t.name),
    ['Track 1', 'Track 2', 'Track 3'],
  )
  assert.equal(MAX_TRACKS, 128)
  assert.equal(createSession(44100, 16, 128).tracks.length, 128)
  assert.throws(() => createSession(44100, 16, 129), RangeError)
})

test('conformSource keeps a source at the session rate and resamples one at another rate', () => {
  const data = [ones(441)]
  assert.equal(conformSource({ format: { sampleRate: 48000, bits: 32, channels: 1 }, data }, 48000), data)
  const out = conformSource({ format: { sampleRate: 44100, bits: 32, channels: 1 }, data }, 48000)
  assert.equal(out[0].length, 480)
})

test('conformSource reports one rising progress across both channels', () => {
  const data = [ones(100_000), ones(100_000)]
  const seen: number[] = []
  conformSource({ format: { sampleRate: 44100, bits: 32, channels: 2 }, data }, 48000, (f) => seen.push(f))
  assert.ok(seen.includes(0.5))
  assert.ok(seen.every((f, i) => f > 0 && f <= 1 && (i === 0 || f >= seen[i - 1])))
  assert.equal(seen.indexOf(1), seen.length - 1)
})

test('conformedLength is the length conformSource makes', () => {
  for (const frames of [0, 1, 441, 1000, 4411]) {
    const data = [ones(frames)]
    const out = conformSource({ format: { sampleRate: 44100, bits: 32, channels: 1 }, data }, 48000)
    assert.equal(conformedLength(frames, 44100, 48000), out[0].length, String(frames))
  }
  assert.equal(conformedLength(123, 48000, 48000), 123)
})

test('createBlock places a whole source at a frame in the default hue, 140', () => {
  const b = createBlock('a', 10, 5)
  assert.deepEqual(b, block({ start: 10, length: 5 }))
  assert.equal(b.hue, 140)
})

test('moveBlock moves a block to another track and frame, never before frame 0', () => {
  const s = session([[block(), block({ source: 'b', start: 8 })], []])
  assert.deepEqual(moveBlock(s, 0, 1, 1, 20), { track: 1, index: 0 })
  assert.deepEqual(
    s.tracks[0].blocks.map((b) => b.source),
    ['a'],
  )
  assert.equal(s.tracks[1].blocks[0].start, 20)
  moveBlock(s, 1, 0, 1, -5)
  assert.equal(s.tracks[1].blocks[0].start, 0)
})

test('moveBlock keeps a block locked in time at its frame, but lets it change track', () => {
  const s = session([[block({ start: 6, locked: true })], []])
  moveBlock(s, 0, 0, 1, 30)
  assert.equal(s.tracks[1].blocks[0].start, 6)
})

test('snapFrame snaps to the nearest target within the tolerance', () => {
  assert.equal(snapFrame(103, [0, 100, 110], 5), 100)
  assert.equal(snapFrame(106, [0, 100, 110], 5), 110)
  assert.equal(snapFrame(50, [0, 100], 5), 50)
  assert.equal(snapFrame(50, [], 5), 50)
})

test('blockEdges lists every block start and end, leaving out one block', () => {
  const s = session([
    [block({ start: 2, length: 3 }), block({ start: 10, length: 4 })],
    [block({ start: 1, length: 1 })],
  ])
  assert.deepEqual(blockEdges(s, { track: 0, index: 1 }), [1, 2, 2, 5])
  assert.deepEqual(blockEdges(s), [1, 2, 2, 5, 10, 14])
})

test('freeTrack finds the first track from a given one with room for a range', () => {
  const s = session([[block({ start: 0, length: 10 })], [block({ start: 20, length: 5 })], []])
  assert.equal(freeTrack(s, 0, 5, 10), 1)
  assert.equal(freeTrack(s, 0, 8, 15), 2)
  assert.equal(freeTrack(s, 2, 0, 100), 2)
  assert.equal(freeTrack(session([[block()]]), 0, 0, 4), -1)
})

test('a new track records in stereo at 32 bits', () => {
  assert.deepEqual(createSession(48000, 32, 1).tracks[0].input, { channel: 'stereo', bits: 32 })
})

test('takeForInput keeps the channel a track records, and rounds 16-bit takes to 16-bit steps', () => {
  const take = [new Float32Array([0.1, -0.2]), new Float32Array([0.3, 1.5])]
  assert.deepEqual(takeForInput(take, { channel: 'left', bits: 32 }), [take[0]])
  assert.deepEqual(takeForInput(take, { channel: 'right', bits: 32 }), [take[1]])
  assert.deepEqual(takeForInput(take, { channel: 'stereo', bits: 32 }), take)
  const mono = [new Float32Array([0.25])]
  assert.deepEqual(takeForInput(mono, { channel: 'right', bits: 32 }), mono)
  const [l, r] = takeForInput(take, { channel: 'stereo', bits: 16 })
  assert.deepEqual([...l], [Math.round(0.1 * 32768) / 32768, Math.round(-0.2 * 32768) / 32768].map(Math.fround))
  assert.equal(r[1], 32767 / 32768)
  assert.equal(take[0][0], Math.fround(0.1))
})

const noise = (n: number, seed = 1) => {
  let x = seed
  return Float32Array.from({ length: n }, () => {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    return x / 0x40000000 - 1
  })
}

test('mixSession runs a track EQ on each block before the block and track gains', () => {
  const src = [noise(6000, 1), noise(6000, 2)]
  const s = session([[block({ start: 100, length: 6000, volumeDb: -6, pan: 20 })]])
  s.tracks[0].volumeDb = -3
  s.tracks[0].eq = { ...defaultTrackEq(), lowGainDb: 9, midGainDb: -6, highGainDb: 4 }
  const [l, r] = mixSession(s, new Map([['a', src]]), 0, 6100)
  const fl = src[0].slice()
  const fr = src[1].slice()
  processTrackEq(designTrackEq(s.tracks[0].eq, s.sampleRate), createTrackEqState(), fl, fr)
  const [bl, br] = panGains(20, -6)
  const [tl, tr] = panGains(0, -3)
  assert.equal(l[99], 0)
  for (const i of [0, 1, 500, 5999]) {
    assert.equal(l[100 + i], Math.fround(fl[i] * (tl * bl)))
    assert.equal(r[100 + i], Math.fround(fr[i] * (tr * br)))
  }
})

test('mixSession with a flat track EQ, or none, mixes the same samples', () => {
  const src = [noise(500)]
  const s = session([[block({ length: 500 })]])
  const plain = mixSession(s, new Map([['a', src]]), 0, 500)
  s.tracks[0].eq = defaultTrackEq()
  assert.deepEqual(mixSession(s, new Map([['a', src]]), 0, 500), plain)
})

test('a chunk mixed from the middle of a block warms the EQ up on the frames before it', () => {
  const src = [noise(20000, 3), noise(20000, 4)]
  const s = session([[block({ length: 20000 })]])
  s.tracks[0].eq = { ...defaultTrackEq(), lowGainDb: 12, highGainDb: -12 }
  const sources = new Map([['a', src]])
  const whole = mixSession(s, sources, 0, 20000)
  const chunk = mixSession(s, sources, 12000, 2400)
  // The warm-up is 2048 frames, as in Cool Edit, so the low shelf's tail from before it is missing.
  for (let i = 0; i < 2400; i++) assert.ok(Math.abs(chunk[0][i] - whole[0][12000 + i]) < 1e-3, `frame ${i}`)
})

test('mixSession scales the sum by the master volume', () => {
  const s = session([[block()], [block()]])
  const sources = new Map([['a', [ones(4)]]])
  s.masterDb = -20
  const [l, r] = mixSession(s, sources, 0, 2)
  assert.ok(Math.abs(l[0] - 0.2) < 1e-7)
  assert.equal(r[1], l[0])
  s.masterDb = 0
  assert.deepEqual(Array.from(mixSession(s, sources, 0, 1)[0]), [2])
})

test('splitBlock cuts a block in two that play the same frames, and refuses a cut outside it', () => {
  const b = block({ start: 100, offset: 10, length: 50, volumeDb: -3, hue: 7 })
  const [l, r] = splitBlock(b, 20)!
  assert.deepEqual([l.start, l.offset, l.length], [100, 10, 20])
  assert.deepEqual([r.start, r.offset, r.length], [120, 30, 30])
  assert.equal(r.volumeDb, -3)
  assert.equal(r.hue, 7)
  assert.deepEqual(l.volumeEnvelope, [])
  assert.equal(splitBlock(b, 0), null)
  assert.equal(splitBlock(b, 50), null)
  assert.equal(splitBlock(b, 2.5), null)
})

test('reframeBlock moves the edges over the source and keeps the envelope where it was in the source', () => {
  const b = block({ start: 100, offset: 10, length: 50, hue: 7 })
  const flat = reframeBlock(b, 90, 0, 80)
  assert.deepEqual([flat.start, flat.offset, flat.length, flat.hue], [90, 0, 80, 7])
  assert.deepEqual(flat.volumeEnvelope, [])
  b.volumeEnvelope = [
    { frame: 0, y: 0.2 },
    { frame: 20, y: 1 },
    { frame: 49, y: 0.6 },
  ]
  // Out: the old points move 10 frames on, and the new ends hold the old ends' values.
  assert.deepEqual(reframeBlock(b, 90, 0, 80).volumeEnvelope, [
    { frame: 0, y: 0.2 },
    { frame: 10, y: 0.2 },
    { frame: 30, y: 1 },
    { frame: 59, y: 0.6 },
    { frame: 79, y: 0.6 },
  ])
  // In: points outside go, and the new ends read the curve there.
  assert.deepEqual(reframeBlock(b, 110, 20, 20).volumeEnvelope, [
    { frame: 0, y: 0.2 + (0.8 * 10) / 20 },
    { frame: 10, y: 1 },
    { frame: 19, y: 1 - (0.4 * 9) / 29 },
  ])
})

test('splitBlock keeps a sloped envelope: the two halves mix as the whole did', () => {
  const src = [ones(100)]
  const b = block({ length: 100 })
  b.volumeEnvelope = [
    { frame: 0, y: 0 },
    { frame: 99, y: 1 },
  ]
  b.panEnvelope = [
    { frame: 0, y: 0.2 },
    { frame: 50, y: 0.9 },
    { frame: 99, y: 0.5 },
  ]
  const whole = mixSession(session([[b]]), new Map([['a', src]]), 0, 100)
  const halves = mixSession(session([splitBlock(b, 37)!]), new Map([['a', src]]), 0, 100)
  for (let i = 0; i < 100; i++) {
    assert.ok(Math.abs(whole[0][i] - halves[0][i]) < 1e-6, `left ${i}`)
    // At the cut the pan reads the pan law, not Cool Edit's table for a sloped stretch: they differ by 3e-4.
    assert.ok(Math.abs(whole[1][i] - halves[1][i]) < 1e-3, `right ${i}`)
  }
})

test('joinBlocks rejoins the parts of a split, and refuses blocks that do not continue each other', () => {
  const b = block({ start: 100, offset: 10, length: 50, volumeDb: -3, hue: 7 })
  const [l, r] = splitBlock(b, 20)!
  const whole = joinBlocks(l, r)!
  assert.deepEqual([whole.start, whole.offset, whole.length, whole.volumeDb, whole.hue], [100, 10, 50, -3, 7])
  assert.deepEqual(whole.volumeEnvelope, [])
  assert.equal(canJoinBlocks(r, l), false)
  assert.equal(joinBlocks({ ...r, start: r.start + 1 }, r), null)
  assert.equal(joinBlocks({ ...l, offset: l.offset + 1 }, r), null)
  assert.equal(joinBlocks({ ...l, source: 'other' }, r), null)
})

test('joinBlocks keeps a split envelope as it was', () => {
  const b = block({ start: 0, offset: 0, length: 100 })
  b.volumeEnvelope = [
    { frame: 0, y: 0.2 },
    { frame: 99, y: 1 },
  ]
  const [l, r] = splitBlock(b, 40)!
  const whole = joinBlocks(l, r)!
  const src = [ones(100)]
  const mix = (x: WaveBlock) => mixSession(session([[x]]), new Map([['a', src]]), 0, 100)[0]
  const a = mix(whole)
  const c = mix(b)
  for (let i = 0; i < 100; i++) assert.ok(Math.abs(a[i] - c[i]) < 1e-6, `frame ${i}`)
})

test('joinBlocks holds each part level to its own edge when its points stop short of it', () => {
  const l = block({ start: 0, offset: 0, length: 40 })
  l.volumeEnvelope = [
    { frame: 0, y: 0.2 },
    { frame: 20, y: 0.5 },
  ]
  const r = block({ start: 40, offset: 40, length: 60 })
  r.volumeEnvelope = [
    { frame: 30, y: 1 },
    { frame: 59, y: 0.8 },
  ]
  const whole = joinBlocks(l, r)!
  const src = [ones(100)]
  const mix = (blocks: WaveBlock[]) => mixSession(session([blocks]), new Map([['a', src]]), 0, 100)[0]
  const a = mix([whole])
  const c = mix([l, r])
  for (let i = 0; i < 100; i++) assert.ok(Math.abs(a[i] - c[i]) < 1e-6, `frame ${i}`)
})

test('emptyTrack finds the first track with no blocks from a given one, wrapping to the top', () => {
  const s = session([[], [block()], [block()], [block()]])
  assert.equal(emptyTrack(s, 0), 0)
  assert.equal(emptyTrack(s, 1), 0)
  assert.equal(emptyTrack(session([[block()], [block()], []]), 1), 2)
  assert.equal(emptyTrack(session([[block()], [block()]]), 1), -1)
})

function groupSession() {
  const s = createSession(48000, 32, 3)
  const blocks = [
    createBlock('a', 0, 100),
    createBlock('a', 100, 100),
    createBlock('a', 0, 100),
    createBlock('a', 300, 50),
  ]
  s.tracks[0].blocks.push(blocks[0], blocks[1])
  s.tracks[1].blocks.push(blocks[2])
  s.tracks[2].blocks.push(blocks[3])
  return { s, blocks }
}

test('group hues are Cool Edit’s table for groups 1 to 10, then step 23 around 239', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(defaultGroupHue), [186, 30, 146, 46, 202, 166, 62, 130, 96, 218])
  assert.equal(defaultGroupHue(11), 14)
  assert.equal(defaultGroupHue(12), 37)
  assert.equal(defaultGroupHue(63), (23 * 63) % 239)
  const { s } = groupSession()
  assert.equal(groupHue(s, 2), 30)
  s.groupHues = { 2: 99 }
  assert.equal(groupHue(s, 2), 99)
})

test('planGroup groups two or more blocks under the lowest free number, and ungroups blocks that share one', () => {
  const { s, blocks } = groupSession()
  assert.equal(planGroup(s, [blocks[0]]), null)
  const plan = planGroup(s, [blocks[0], blocks[2]])
  assert.equal(plan?.assign, 1)
  applyGroupPlan(s, [blocks[0], blocks[2]], plan!)
  assert.deepEqual(
    blocks.map((b) => b.group),
    [1, undefined, 1, undefined],
  )
  assert.equal(sharedGroup([blocks[0], blocks[2]]), 1)
  assert.equal(planGroup(s, [blocks[1], blocks[3]])?.assign, 2)
  const off = planGroup(s, [blocks[0], blocks[2]])!
  assert.equal(off.assign, 0)
  applyGroupPlan(s, [blocks[0], blocks[2]], off)
  assert.ok(blocks.every((b) => b.group === undefined))
})

test('grouping blocks of a group dissolves that group, whole, and the free number is found after it', () => {
  const { s, blocks } = groupSession()
  applyGroupPlan(s, [blocks[0], blocks[1]], planGroup(s, [blocks[0], blocks[1]])!)
  const plan = planGroup(s, [blocks[1], blocks[3]])!
  assert.equal(plan.assign, 1)
  applyGroupPlan(s, [blocks[1], blocks[3]], plan)
  assert.deepEqual(
    blocks.map((b) => b.group),
    [undefined, 1, undefined, 1],
  )
})

test('planGroup is null when all 63 groups are in use', () => {
  const { s, blocks } = groupSession()
  for (let g = 1; g <= MAX_GROUPS; g++) {
    const b = createBlock('a', 1000 + g, 1)
    b.group = g
    s.tracks[2].blocks.push(b)
  }
  assert.equal(planGroup(s, [blocks[0], blocks[1]]), null)
  assert.equal(planGroup(s, [s.tracks[2].blocks[1], s.tracks[2].blocks[2]])?.assign, 1)
})

test('withGroupMates adds the rest of each group after the blocks given', () => {
  const { s, blocks } = groupSession()
  blocks[1].group = 5
  blocks[3].group = 5
  assert.deepEqual(withGroupMates(s, [blocks[3]]), [blocks[3], blocks[1]])
  assert.deepEqual(withGroupMates(s, [blocks[0]]), [blocks[0]])
  assert.equal(sharedGroup([blocks[1], blocks[0]]), 0)
})

test('trimMixRequest keeps only the sources and wet entries the range plays', () => {
  const mixed = createSession(48000, 32, 4)
  const [dry, muted, rack, unrendered] = mixed.tracks
  dry.blocks.push(createBlock('used', 0, 100), createBlock('later', 500, 100))
  dry.blocks.push({ ...createBlock('mutedBlock', 0, 100), mute: true })
  muted.mute = true
  muted.blocks.push(createBlock('mutedTrack', 0, 100))
  rack.fx = [{ name: 'Amplify', step: { effect: 'amplify' } as never }]
  rack.blocks.push(createBlock('underRack', 0, 100))
  unrendered.fx = rack.fx
  unrendered.blocks.push(createBlock('dryRack', 0, 100))
  const names = ['used', 'later', 'mutedBlock', 'mutedTrack', 'underRack', 'dryRack', 'unused']
  const sources = new Map(names.map((n) => [n, [new Float32Array(100)]]))
  const rendered = [new Float32Array(100)]
  const wet = new Map([
    [rack, rendered],
    [muted, rendered],
  ])
  const trimmed = trimMixRequest({ session: mixed, sources, start: 0, frames: 200, wet })
  assert.deepEqual([...trimmed.sources.keys()], ['used', 'dryRack'])
  assert.deepEqual([...(trimmed.wet?.keys() ?? [])], [rack])
})

test('mix progress counts the EQ pass and never falls', () => {
  const mixed = createSession(48000, 32, 2)
  mixed.tracks[0].eq = { ...defaultTrackEq(), lowGainDb: 6 }
  for (const t of mixed.tracks) t.blocks.push(createBlock('a', 0, 200000))
  const sources = new Map([['a', [new Float32Array(200000)]]])
  const seen: number[] = []
  runMix({ session: mixed, sources, start: 0, frames: 200000 }, (f) => seen.push(f))
  assert.ok(seen.every((x, i) => i === 0 || x > seen[i - 1]))
  assert.ok(seen.includes(2 / 3))
  assert.equal(seen.at(-1), 1)
})

const longWave = (frames: number) => Float32Array.from({ length: frames }, (_, i) => Math.sin(i * 0.013) * 0.5 + 0.1)

for (const kind of ['a dry block', 'an EQ block', 'a wet track']) {
  test(`${kind} longer than a progress chunk mixes the same with and without progress`, () => {
    const long = createSession(48000, 32, 1)
    const [track] = long.tracks
    track.blocks.push(createBlock('a', 0, 200000))
    if (kind === 'an EQ block') track.eq = { ...defaultTrackEq(), lowGainDb: 6, highGainDb: -3 }
    if (kind === 'a wet track') track.fx = [{ name: 'Amplify', step: { effect: 'amplify' } as never }]
    const sources = new Map([['a', [longWave(200000)]]])
    const wet = kind === 'a wet track' ? new Map([[track, [longWave(200000), longWave(200000)]]]) : undefined
    const request = { session: long, sources, start: 100, frames: 199000, wet }
    const plain = runMix(request)
    const reported: number[] = []
    const chunked = runMix(request, (f) => reported.push(f))
    assert.ok(reported.length > 1)
    for (const [ch, data] of plain.data.entries()) {
      assert.ok(data.some((x) => x !== 0))
      assert.ok(Buffer.from(data.buffer).equals(Buffer.from(chunked.data[ch].buffer)), `channel ${ch} differs`)
    }
  })
}
