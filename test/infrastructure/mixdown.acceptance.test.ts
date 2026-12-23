import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../src/application/multitrack.ts'
import { abortable, type MixRunner } from '../../src/application/ports.ts'
import { processChain, type Convolver } from '../../src/domain/dsp.ts'
import type { Audio, Channels } from '../../src/domain/audio.ts'
import {
  createBlock,
  createSession,
  mixDown,
  sessionFrames,
  type MixRequest,
  type MultitrackSession,
  type Track,
} from '../../src/domain/multitrack.ts'
import { createTrackEqState, defaultTrackEq, designTrackEq, processTrackEq } from '../../src/domain/track-eq.ts'
import {
  chainClient,
  serveChain,
  type ChainConnection,
  type ChainPort,
} from '../../src/infrastructure/chain-protocol.ts'

const RATES = [48000, 44100]

const noConvolve: Convolver = async () => {
  throw new Error('a mix does not convolve')
}

// A client served over real MessageChannels, so every message is cloned or transferred as with a worker.
function client() {
  const closers: (() => void)[] = []
  let t = 0
  const run = chainClient((): ChainConnection => {
    const { port1, port2 } = new MessageChannel()
    const close = () => {
      port1.close()
      port2.close()
    }
    closers.push(close)
    // Each reading of the clock is 1000 ms on, so the progress throttle lets every report through.
    serveChain(port2 as unknown as ChainPort, processChain, () => (t += 1000))
    return { port: port1 as unknown as ChainPort, stop: close }
  }, noConvolve)
  return { run, close: () => closers.forEach((c) => c()) }
}

// A client whose port takes messages and never replies. `posted` resolves when the first one arrives.
function silentClient() {
  const counts = { posts: 0, stops: 0 }
  let arrived!: () => void
  const posted = new Promise<void>((resolve) => (arrived = resolve))
  const run = chainClient(
    (): ChainConnection => ({
      port: {
        onmessage: null,
        postMessage: () => {
          counts.posts++
          arrived()
        },
      },
      stop: () => void counts.stops++,
    }),
    noConvolve,
  )
  return { run, counts, posted }
}

const wave = (frames: number, step: number, gain = 0.5) =>
  Float32Array.from({ length: frames }, (_, i) => Math.sin(i * step) * gain)

function addBlock(track: Track, source: string, start: number, length: number) {
  const block = createBlock(source, start, length)
  track.blocks.push(block)
  return block
}

const eq = () => ({ ...defaultTrackEq(), lowGainDb: 6, midGainDb: -4, highGainDb: 3 })

function fixture(sampleRate: number) {
  const session = createSession(sampleRate, 32, 4)
  session.masterDb = -2.5
  const sources = new Map<string, Channels>([
    ['stereo', [wave(12000, 0.031), wave(12000, 0.047)]],
    ['mono', [wave(9000, 0.019, 0.8)]],
    ['missing', []],
  ])
  const [first, second, muted, rack] = session.tracks

  first.volumeDb = -3
  first.pan = -35
  first.eq = eq()
  const a = addBlock(first, 'stereo', 500, 10000)
  a.offset = 700
  a.volumeDb = -1.5
  a.pan = 40
  a.volumeEnvelope = [
    { frame: 0, y: 0.2 },
    { frame: 3000, y: 1 },
    { frame: 9999, y: 0.4 },
  ]
  a.panEnvelope = [
    { frame: 0, y: 0.5 },
    { frame: 2500, y: 0.9 },
    { frame: 6000, y: 0.1 },
    { frame: 9999, y: 0.6 },
  ]
  a.panSplines = true

  second.volumeDb = 1.5
  second.pan = 60
  const b = addBlock(second, 'mono', 2000, 8000)
  b.volumeDb = 2
  b.pan = -25
  b.volumeEnvelope = [
    { frame: 0, y: 1 },
    { frame: 2000, y: 0.1 },
    { frame: 5000, y: 0.8 },
    { frame: 7999, y: 0.3 },
  ]
  b.volumeSplines = true
  b.panEnvelope = [
    { frame: 0, y: 0.8 },
    { frame: 7999, y: 0.2 },
  ]
  addBlock(second, 'stereo', 11000, 3000)
  addBlock(second, 'missing', 3000, 5000)

  muted.mute = true
  addBlock(muted, 'stereo', 0, 12000)

  rack.volumeDb = -6
  rack.pan = 15
  rack.fx = [{ name: 'Amplify', step: { effect: 'amplify' } as never }]
  addBlock(rack, 'mono', 1000, 4000)
  const wet = new Map<Track, Channels>([[rack, [wave(7000, 0.11, 0.3), wave(7000, 0.13, 0.3)]]])

  return { session, sources, wet }
}

const frameCount = (s: MultitrackSession) => ({ start: 0, frames: sessionFrames(s) })

const reference = (r: MixRequest) => mixDown(r.session, r.sources, r.start, r.frames, r.wet)

function monoOf(audio: Audio): Audio {
  const [left, right] = audio.data
  return { format: { ...audio.format, channels: 1 }, data: [Float32Array.from(left, (l, i) => (l + right[i]) / 2)] }
}

const bytes = (c: Float32Array) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)

function sameChannels(actual: Channels, expected: Channels) {
  assert.equal(actual.length, expected.length)
  expected.forEach((channel, i) => {
    assert.ok(actual[i] instanceof Float32Array)
    assert.equal(actual[i].length, channel.length)
    assert.ok(bytes(actual[i]).equals(bytes(channel)), `channel ${i} differs`)
  })
}

function sameAudio(actual: Audio, expected: Audio) {
  assert.deepEqual(actual.format, expected.format)
  sameChannels(actual.data, expected.data)
}

const audible = (audio: Audio) => audio.data.every((c) => c.some((x) => x !== 0))

async function matchesMixDown(request: MixRequest, expected = reference(request)) {
  const c = client()
  try {
    sameAudio(await c.run.mix(request), expected)
  } finally {
    c.close()
  }
}

for (const rate of RATES) {
  test(`a mix in the worker matches mixDown over the whole session at ${rate}`, async () => {
    const f = fixture(rate)
    const request: MixRequest = { ...f, ...frameCount(f.session) }
    assert.ok(audible(reference(request)))
    assert.notDeepEqual(reference(request), reference({ ...request, wet: undefined }))
    await matchesMixDown(request)
  })

  test(`a mix in the worker matches mixDown over a range starting inside a block at ${rate}`, async () => {
    const request: MixRequest = { ...fixture(rate), start: 4321, frames: 5000 }
    assert.ok(audible(reference(request)))
    await matchesMixDown(request)
  })
}

test('a track EQ runs unbroken through a long block', async () => {
  const session = createSession(48000, 32, 1)
  session.tracks[0].eq = eq()
  addBlock(session.tracks[0], 'long', 0, 400000)
  const source = [wave(400000, 0.031), wave(400000, 0.047)]
  const [left, right] = source.map((c) => c.slice())
  processTrackEq(designTrackEq(eq(), 48000), createTrackEqState(), left, right)
  const request: MixRequest = { session, sources: new Map([['long', source]]), start: 0, frames: 400000 }
  await matchesMixDown(request, { format: { sampleRate: 48000, bits: 32, channels: 2 }, data: [left, right] })
})

test('a mix in the worker plays only the soloed track', async () => {
  const f = fixture(48000)
  const request: MixRequest = { ...f, ...frameCount(f.session) }
  const all = reference(request)
  f.session.tracks[1].solo = true
  assert.notDeepEqual(reference(request), all)
  await matchesMixDown(request)
})

test('a mono mix is the mean of left and right', async () => {
  const f = fixture(48000)
  const request: MixRequest = { ...f, ...frameCount(f.session), mono: true }
  await matchesMixDown(request, monoOf(reference(request)))
})

test('a mix of a range with no blocks is silence of that length', async () => {
  const request: MixRequest = { ...fixture(48000), start: 100000, frames: 1234 }
  const silence = [new Float32Array(1234), new Float32Array(1234)]
  await matchesMixDown(request, { format: { sampleRate: 48000, bits: 32, channels: 2 }, data: silence })
})

test('a mix of an empty session with no frames has empty channels', async () => {
  const request: MixRequest = { session: createSession(48000, 32, 4), sources: new Map(), start: 0, frames: 0 }
  const empty = [new Float32Array(0), new Float32Array(0)]
  await matchesMixDown(request, { format: { sampleRate: 48000, bits: 32, channels: 2 }, data: empty })
})

test('a mix leaves the source and wet arrays in place, and mixing again gives the same audio', async () => {
  const f = fixture(48000)
  const request: MixRequest = { ...f, ...frameCount(f.session) }
  const arrays = () => [...f.sources.values(), ...f.wet.values()].flat()
  const before = arrays().map((c) => c.slice())
  const c = client()
  try {
    const first = await c.run.mix(request)
    sameChannels(arrays(), before)
    const second = await c.run.mix(request)
    sameChannels(arrays(), before)
    sameAudio(second, first)
  } finally {
    c.close()
  }
})

test('mix progress rises from below 1 to 1', async () => {
  const f = fixture(48000)
  const seen: number[] = []
  const c = client()
  try {
    await c.run.mix({ ...f, start: 0, frames: 400000 }, undefined, (fraction: number) => seen.push(fraction))
  } finally {
    c.close()
  }
  assert.ok(seen.length >= 2, `${seen.length} progress reports`)
  assert.ok(seen.every((x) => x >= 0 && x <= 1))
  assert.ok(seen.every((x, i) => i === 0 || x >= seen[i - 1]))
  assert.ok(seen[0] < 1)
  assert.ok(seen.some((x) => x > 0 && x < 1))
  assert.equal(seen.at(-1), 1)
})

// The client's mix, counting the jobs sent through it.
function counted(run: MixRunner) {
  const calls = { count: 0 }
  const mix: MixRunner = (request, signal, onProgress) => {
    calls.count++
    return run(request, signal, onProgress)
  }
  return { mix, calls }
}

const file = (data: Channels): Audio => ({
  format: { sampleRate: 48000, bits: 32, channels: data.length as 1 | 2 },
  data,
})

// A store with two blocks on tracks 1 and 2 and a rendered rack on track 2, the second block selected, and a range.
async function store() {
  const m = new Multitrack()
  m.insert('a', 'A', file([wave(12000, 0.031), wave(12000, 0.047)]))
  m.insert('b', 'B', file([wave(9000, 0.019, 0.8)]))
  const [first, second] = m.session.tracks
  first.pan = -30
  first.blocks[0].volumeEnvelope = [
    { frame: 0, y: 0.2 },
    { frame: 11999, y: 1 },
  ]
  m.setTrackFx(1, [{ name: 'Amplify', step: { effect: 'amplify' } as never }])
  const rendered = [wave(9000, 0.11, 0.3), wave(9000, 0.13, 0.3)]
  assert.equal(await m.renderFx(1, async () => rendered), true)
  m.setRange(1000, 8000)
  const sources = new Map(m.sources().map((s) => [s.id, s.data]))
  const wet = new Map<Track, Channels>([[second, rendered]])
  return { m, sources, wet }
}

const snapshot = (m: Multitrack) =>
  structuredClone({
    session: m.session,
    selected: m.selected,
    currentTrack: m.currentTrack,
    cursor: m.cursor,
    range: m.range,
    sources: m.sources(),
    canUndo: m.canUndo,
  })

test('the store mixes down through the worker to the same audio as mixDown', async () => {
  const { m, sources, wet } = await store()
  const c = client()
  const { mix, calls } = counted(c.run.mix)
  const seen: number[] = []
  try {
    const whole = mixDown(m.session, sources, 0, sessionFrames(m.session), wet)
    sameAudio((await m.mixDown({}, mix, undefined, (fraction: number) => seen.push(fraction)))!, whole)
    assert.equal(seen.at(-1), 1)
    sameAudio((await m.mixDown({ mono: true }, mix))!, monoOf(whole))
    sameAudio((await m.mixDown({ start: 3000, frames: 4000 }, mix))!, mixDown(m.session, sources, 3000, 4000, wet))
    const tracks = m.session.tracks.map((t) => ({ ...t, blocks: t.blocks.filter((b) => m.selected.includes(b)) }))
    const selected = { ...m.session, tracks }
    sameAudio((await m.mixDown({ selectedOnly: true }, mix))!, mixDown(selected, sources, 0, sessionFrames(selected)))
    assert.equal(calls.count, 4)
  } finally {
    c.close()
  }
})

for (const mono of [false, true]) {
  test(`the store bounces ${mono ? 'a mono' : 'a stereo'} mix through the worker`, async () => {
    const { m, sources, wet } = await store()
    const stereo = mixDown(m.session, sources, 1000, 7000, wet)
    const c = client()
    const { mix, calls } = counted(c.run.mix)
    const seen: number[] = []
    try {
      assert.equal(await m.bounce({ mono }, mix, undefined, (fraction: number) => seen.push(fraction)), true)
      assert.equal(seen.at(-1), 1)
      assert.equal(calls.count, 1)
    } finally {
      c.close()
    }
    const [block] = m.session.tracks[m.currentTrack].blocks
    assert.equal(block.start, 1000)
    assert.equal(block.length, 7000)
    assert.deepEqual(m.selected, [block])
    sameChannels(m.sourceChannels(block.source)!, (mono ? monoOf(stereo) : stereo).data)
  })
}

test('aborting a running bounce rejects with an AbortError and leaves the store unchanged', async () => {
  const { m } = await store()
  const before = snapshot(m)
  const c = silentClient()
  const { signal, abort } = abortable()
  const running = m.bounce({}, c.run.mix, signal)
  await Promise.race([c.posted, running])
  assert.ok(c.counts.posts > 0)
  abort()
  await assert.rejects(running, { name: 'AbortError' })
  assert.ok(c.counts.stops > 0)
  assert.deepEqual(snapshot(m), before)
})

test('aborting a running mixdown rejects with an AbortError and leaves the store unchanged', async () => {
  const { m } = await store()
  const before = snapshot(m)
  const c = silentClient()
  const { signal, abort } = abortable()
  const running = m.mixDown({}, c.run.mix, signal)
  await Promise.race([c.posted, running])
  assert.ok(c.counts.posts > 0)
  abort()
  await assert.rejects(running, { name: 'AbortError' })
  assert.ok(c.counts.stops > 0)
  assert.deepEqual(snapshot(m), before)
})
