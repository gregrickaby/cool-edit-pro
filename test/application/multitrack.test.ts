import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { MixRunner } from '../../src/application/ports.ts'
import type { Channels } from '../../src/domain/audio.ts'
import { Multitrack } from '../../src/application/multitrack.ts'
import { MAX_TRACKS, createBlock, runMix } from '../../src/domain/multitrack.ts'
import type { Audio } from '../../src/domain/audio.ts'

const mono = (frames: number, sampleRate = 48000): Audio => ({
  format: { sampleRate, bits: 32, channels: 1 },
  data: [new Float32Array(frames).fill(0.5)],
})

const mixer: MixRunner = async (request) => runMix(request)

test('a new multitrack session has 128 empty tracks at 48 kHz, track 1 current', () => {
  const m = new Multitrack()
  assert.equal(m.session.tracks.length, MAX_TRACKS)
  assert.equal(m.session.sampleRate, 48000)
  assert.equal(m.currentTrack, 0)
  assert.equal(m.cursor, 0)
})

test('insert places a file at the cursor on the current track, names it and selects it', () => {
  const m = new Multitrack()
  m.cursor = 100
  const ref = m.insert('a', 'Take 1', mono(50))
  assert.deepEqual(ref, { track: 0, index: 0 })
  const b = m.session.tracks[0].blocks[0]
  assert.equal(b.start, 100)
  assert.equal(b.length, 50)
  assert.equal(m.sourceName('a'), 'Take 1')
  assert.equal(m.sourceChannels('a')?.[0].length, 50)
  assert.deepEqual(m.selected, [b])
})

test('insert moves down to the next track with room, and makes it current', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(50))
  const ref = m.insert('b', 'B', mono(10))
  assert.deepEqual(ref, { track: 1, index: 0 })
  assert.equal(m.currentTrack, 1)
})

test('insert resamples a file at another rate to the session rate', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(441, 44100))
  assert.equal(m.session.tracks[0].blocks[0].length, 480)
})

test('insert returns null for an empty file, or when no track has room', () => {
  const m = new Multitrack()
  assert.equal(m.insert('a', 'A', mono(0)), null)
  for (let i = 0; i < MAX_TRACKS; i++) m.insert(`f${i}`, 'F', mono(10))
  m.currentTrack = 0
  assert.equal(m.insert('x', 'X', mono(10)), null)
})

test('blockAt finds the topmost block under a frame on a track', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(50))
  m.session.tracks[0].blocks.push({ ...m.session.tracks[0].blocks[0], source: 'b', start: 40 })
  assert.equal(m.blockAt(0, 45), 1)
  assert.equal(m.blockAt(0, 10), 0)
  assert.equal(m.blockAt(0, 90), -1)
  assert.equal(m.blockAt(5, 10), -1)
})

test('select picks one block, or adds and removes one with add', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(50))
  m.insert('b', 'B', mono(50))
  const [a, b] = [m.session.tracks[0].blocks[0], m.session.tracks[1].blocks[0]]
  m.select({ track: 0, index: 0 })
  assert.deepEqual(m.selected, [a])
  assert.equal(m.currentTrack, 0)
  m.select({ track: 1, index: 0 }, true)
  assert.deepEqual(m.selected, [a, b])
  m.select({ track: 0, index: 0 }, true)
  assert.deepEqual(m.selected, [b])
  m.select(null)
  assert.deepEqual(m.selected, [])
})

test('move drops a block on another track and frame, snapping its edges to other blocks', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  m.insert('b', 'B', mono(50))
  const moved = m.move({ track: 1, index: 0 }, 1, 103, 5)
  assert.equal(m.session.tracks[1].blocks[moved.index].start, 100)
  const again = m.move(moved, 2, 47, 5)
  assert.equal(m.session.tracks[2].blocks[again.index].start, 50)
  assert.equal(m.move(again, 2, 70, 0).track, 2)
  assert.equal(m.session.tracks[2].blocks[0].start, 70)
  assert.equal(m.currentTrack, 2)
})

test('move keeps a start already on an edge rather than pulling the end to a farther one', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  m.cursor = 0
  m.insert('b', 'B', mono(40))
  m.session.tracks[2].blocks.push({ ...m.session.tracks[0].blocks[0], source: 'c', start: 143, length: 10 })
  const moved = m.move({ track: 1, index: 0 }, 1, 100, 5)
  assert.equal(m.session.tracks[1].blocks[moved.index].start, 100)
})

test('insert copies the file, so later edits to it leave the block alone', () => {
  const m = new Multitrack()
  const a = mono(4)
  m.insert('a', 'A', a)
  a.data[0][0] = 9
  assert.equal(m.sourceChannels('a')?.[0][0], 0.5)
})

test('move holds a block on the existing tracks', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(10))
  assert.equal(m.move({ track: 0, index: 0 }, MAX_TRACKS + 4, 0, 0).track, MAX_TRACKS - 1)
  assert.equal(m.move({ track: MAX_TRACKS - 1, index: 0 }, -3, 0, 0).track, 0)
})

test('inserting the same file again keeps the first block on its own copy', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(50))
  m.cursor = 0
  m.insert('a', 'A', { ...mono(10), data: [new Float32Array(10).fill(0.25)] })
  const [first, second] = [m.session.tracks[0].blocks[0], m.session.tracks[1].blocks[0]]
  assert.notEqual(first.source, second.source)
  assert.equal(m.sourceChannels(first.source)?.[0].length, 50)
  assert.equal(m.sourceChannels(second.source)?.[0][0], 0.25)
  assert.equal(m.sourceName(second.source), 'A')
})

test('mix sums the blocks to stereo from the session state at the time of the call', () => {
  const m = new Multitrack()
  m.cursor = 10
  m.insert('a', 'A', mono(20))
  const [l, r] = m.mix(0, 40)
  assert.equal(l.length, 40)
  assert.equal(l[5], 0)
  assert.ok(Math.abs(l[15] - r[15]) < 1e-9)
  assert.ok(l[15] > 0)
  m.session.tracks[0].mute = true
  assert.equal(m.mix(0, 40)[0][15], 0)
})

test('an envelope edit changes the block, and undo puts the points back one edit at a time', () => {
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(100))
  const b = m.session.tracks[0].blocks[0]
  assert.equal(m.canUndo, false)
  const first = [
    { frame: 0, y: 1 },
    { frame: 100, y: 0.5 },
  ]
  m.beginEnvelopeEdit(b, 'volume')
  m.setEnvelope(b, 'volume', first)
  m.setEnvelope(b, 'volume', [first[0], { frame: 100, y: 0.4 }])
  m.beginEnvelopeEdit(b, 'pan')
  m.setEnvelope(b, 'pan', first)
  assert.equal(m.canUndo, true)
  assert.equal(m.undo(), true)
  assert.deepEqual(b.panEnvelope, [])
  assert.equal(b.volumeEnvelope[1].y, 0.4)
  assert.equal(m.undo(), true)
  assert.deepEqual(b.volumeEnvelope, [])
  assert.equal(m.undo(), false)
})

test('an envelope edit that changes nothing leaves no undo step', () => {
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(100))
  const b = m.session.tracks[0].blocks[0]
  m.beginEnvelopeEdit(b, 'volume')
  m.endEnvelopeEdit()
  assert.equal(m.canUndo, false)
})

test('mixDown renders the whole session as a stereo file, or null when it is empty', async () => {
  const m = new Multitrack()
  assert.equal(await m.mixDown({}, mixer), null)
  m.cursor = 10
  m.insert('a', 'A', mono(20))
  const out = await m.mixDown({}, mixer)
  assert.equal(out?.format.channels, 2)
  assert.equal(out?.format.sampleRate, 48000)
  assert.equal(out?.data[0].length, 30)
  assert.equal(out?.data[0][0], 0)
  assert.ok((out?.data[0][15] ?? 0) > 0)
})

test('a saved .ses opens with its waves matched by name, and a wave not picked opens as a missing block', () => {
  const a = new Multitrack()
  a.insert('x', 'Voice.wav', mono(30))
  a.cursor = 100
  a.insert('y', 'Music', mono(20))
  a.session.tracks[0].mute = true
  const saved = a.saveSession()
  assert.deepEqual(
    saved.waves.map((w) => w.name),
    ['Voice.wav', 'Music.wav'],
  )

  const b = new Multitrack()
  let n = 0
  const missing = b.openSession(saved.ses, [{ name: 'voice.WAV', audio: mono(30) }], () => `id${++n}`)
  assert.deepEqual(missing, ['Music.wav'])
  assert.equal(b.session.tracks.length, 128)
  assert.equal(b.session.tracks[0].mute, true)
  const [v, m] = b.session.tracks[0].blocks
  assert.equal(b.sourceName(v.source), 'Voice.wav')
  assert.equal(b.sourceChannels(v.source)?.[0].length, 30)
  assert.equal(b.sourceName(m.source), 'Music.wav (missing)')
  assert.deepEqual(b.sourceChannels(m.source), [])
  assert.equal(m.start, 100)
  assert.equal(m.length, 20)
  assert.equal(b.mix(100, 20)[0][5], 0)
  assert.deepEqual(b.selected, [])
})

test('openSession resamples a wave of another rate to the session rate', () => {
  const a = new Multitrack()
  a.insert('x', 'A.wav', mono(480))
  const ses = a.saveSession().ses
  const b = new Multitrack()
  const half: Audio = { format: { sampleRate: 24000, bits: 16, channels: 1 }, data: [new Float32Array(240)] }
  b.openSession(ses, [{ name: 'A.wav', audio: half }], () => 'id')
  assert.equal(b.sourceChannels('id')?.[0].length, 480)
})

test('saveSession names each wave once, adds .wav, keeps names distinct, and skips missing waves', () => {
  const a = new Multitrack()
  a.insert('x', 'Take', mono(10))
  a.cursor = 50
  a.insert('y', 'take.wav', mono(10))
  a.cursor = 100
  a.insert('x', 'Take', mono(10))
  assert.deepEqual(
    a.saveSession().waves.map((w) => w.name),
    ['Take.wav', 'take (2).wav', 'Take (3).wav'],
  )
  const b = new Multitrack()
  b.openSession(a.saveSession().ses, [], () => String(Math.random()))
  assert.deepEqual(b.saveSession().waves, [])
})

test('saveSession gives each wave a name every file system accepts', () => {
  const a = new Multitrack()
  a.insert('x', 'Verse 1/2: take', mono(10))
  a.cursor = 50
  a.insert('y', '..', mono(10))
  assert.deepEqual(
    a.saveSession().waves.map((w) => w.name),
    ['Verse 1-2- take.wav', 'Untitled.wav'],
  )
})

test('saveSession avoids names it is told are taken', () => {
  const a = new Multitrack()
  a.insert('x', 'Take', mono(10))
  assert.deepEqual(
    a.saveSession(['TAKE.wav']).waves.map((w) => w.name),
    ['Take (2).wav'],
  )
})

test('record puts one take at the cursor on every armed track and selects the blocks', () => {
  const m = new Multitrack()
  m.cursor = 30
  m.insert('old', 'Old', mono(100))
  m.session.tracks[0].armed = true
  m.session.tracks[2].armed = true
  const refs = m.record('take', 'Take 1', mono(40))
  assert.deepEqual(refs, [
    { track: 0, index: 1 },
    { track: 2, index: 0 },
  ])
  const blocks = refs.map((r) => m.session.tracks[r.track].blocks[r.index])
  assert.ok(blocks.every((b) => b.source === 'take' && b.start === 30 && b.length === 40))
  assert.deepEqual(m.selected, blocks)
  assert.equal(m.sourceName('take'), 'Take 1')
  assert.equal(m.currentTrack, 0)
})

test('one undo takes a recorded take off every armed track and drops its sources', () => {
  const m = new Multitrack()
  m.insert('old', 'Old', mono(100))
  m.session.tracks[0].armed = true
  m.session.tracks[2].armed = true
  m.setRecordInput(2, { channel: 'left', bits: 16 })
  m.record('take', 'Take 1', mono(40))
  const sources = m.session.tracks.flatMap((t) => t.blocks.map((b) => b.source)).filter((s) => s !== 'old')
  assert.equal(new Set(sources).size, 2)
  assert.equal(m.canUndo, true)
  assert.equal(m.undo(), true)
  assert.deepEqual(
    m.session.tracks.map((t) => t.blocks.map((b) => b.source)),
    m.session.tracks.map((_, i) => (i === 0 ? ['old'] : [])),
  )
  for (const s of sources) assert.equal(m.sourceChannels(s), undefined)
  assert.ok(m.sourceChannels('old'))
  assert.deepEqual(m.selected, [])
})

test('record does nothing with no armed track or an empty take', () => {
  const m = new Multitrack()
  assert.deepEqual(m.record('take', 'Take 1', mono(40)), [])
  m.session.tracks[1].armed = true
  assert.deepEqual(m.record('take', 'Take 1', mono(0)), [])
  assert.equal(m.sourceChannels('take'), undefined)
  assert.ok(m.session.tracks.every((t) => t.blocks.length === 0))
})

test('with a time range, record puts the take at its start, cut to its length', () => {
  const m = new Multitrack()
  m.cursor = 5
  m.range = { start: 20, end: 50 }
  m.session.tracks[0].armed = true
  const [ref] = m.record('take', 'Take 1', mono(100))
  const b = m.session.tracks[0].blocks[ref.index]
  assert.deepEqual([b.start, b.length], [20, 30])
  assert.equal(m.record('short', 'Take 2', mono(10)).length, 1)
  assert.equal(m.session.tracks[0].blocks[1].length, 10)
})

test('setRange orders its ends and clears an empty range', () => {
  const m = new Multitrack()
  m.setRange(40, 10)
  assert.deepEqual(m.range, { start: 10, end: 40 })
  m.setRange(7, 7)
  assert.equal(m.range, null)
  m.setRange(1, 2)
  m.close()
  assert.equal(m.range, null)
})

const stereo = (frames: number): Audio => ({
  format: { sampleRate: 48000, bits: 32, channels: 2 },
  data: [new Float32Array(frames).fill(0.25), new Float32Array(frames).fill(-0.5)],
})

test('each armed track records its own input, and tracks with the same input share a source', () => {
  const m = new Multitrack()
  for (const t of [0, 1, 2]) m.session.tracks[t].armed = true
  m.setRecordInput(0, { channel: 'left', bits: 32 })
  m.setRecordInput(1, { channel: 'right', bits: 32 })
  m.record('take', 'Take 1', stereo(4))
  const source = (t: number) => m.sourceChannels(m.session.tracks[t].blocks[0].source)
  assert.deepEqual([...(source(0)?.[0] ?? [])], [0.25, 0.25, 0.25, 0.25])
  assert.equal(source(0)?.length, 1)
  assert.deepEqual([...(source(1)?.[0] ?? [])], [-0.5, -0.5, -0.5, -0.5])
  assert.equal(source(2)?.length, 2)
  m.session.tracks[3].armed = true
  m.record('two', 'Take 2', stereo(4))
  assert.equal(m.session.tracks[2].blocks[1].source, m.session.tracks[3].blocks[0].source)
})

test('setRecordInput with Same for All Tracks sets every track', () => {
  const m = new Multitrack()
  m.setRecordInput(5, { channel: 'right', bits: 16 }, true)
  assert.ok(m.session.tracks.every((t) => t.input.channel === 'right' && t.input.bits === 16))
  m.setRecordInput(2, { channel: 'left', bits: 32 })
  assert.deepEqual(m.session.tracks[2].input, { channel: 'left', bits: 32 })
  assert.equal(m.session.tracks[3].input.channel, 'right')
  m.session.tracks[4].input.channel = 'stereo'
  assert.equal(m.session.tracks[6].input.channel, 'right')
})

test('setBlockProps sets a block volume, pan, hue, mute, lock and start, held to their ranges', () => {
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(50))
  const b = m.session.tracks[0].blocks[0]
  m.setBlockProps(b, { volumeDb: -6.5, pan: 150, hue: 300.4, mute: true, start: 1000.6 })
  assert.equal(b.volumeDb, -6.5)
  assert.equal(b.pan, 100)
  assert.equal(b.hue, 255)
  assert.equal(b.mute, true)
  assert.equal(b.start, 1001)
  m.setBlockProps(b, { pan: -40, hue: -3, start: -20 })
  m.setBlockProps(b, { locked: true })
  m.setBlockProps(b, { volumeDb: 99999 })
  assert.equal(b.volumeDb, 20)
  m.setBlockProps(b, { volumeDb: -99999 })
  assert.equal(b.volumeDb, -200)
  assert.equal(b.pan, -40)
  assert.equal(b.hue, 0)
  assert.equal(b.start, 0)
  assert.equal(b.locked, true)
})

test('setBlockProps keeps the start of a block locked in time, and ignores values that are not finite', () => {
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(50))
  const b = m.session.tracks[0].blocks[0]
  m.setBlockProps(b, { locked: true })
  m.setBlockProps(b, { start: 500, volumeDb: Number.NaN, pan: Number.POSITIVE_INFINITY })
  assert.equal(b.start, 0)
  assert.equal(b.volumeDb, 0)
  assert.equal(b.pan, 0)
})

test('setTrackProps sets a track name, volume, pan, mute, solo and record arm, held to their ranges', () => {
  const m = new Multitrack()
  m.setTrackProps(2, { name: 'Vocals', volumeDb: 99, pan: -250, mute: true, solo: true, armed: true })
  const t = m.session.tracks[2]
  assert.equal(t.name, 'Vocals')
  assert.equal(t.volumeDb, 20)
  assert.equal(t.pan, -100)
  assert.equal(t.mute, true)
  assert.equal(t.solo, true)
  assert.equal(t.armed, true)
  m.setTrackProps(2, { volumeDb: Number.NaN, pan: Number.NaN, mute: false })
  assert.equal(t.volumeDb, 20)
  assert.equal(t.pan, -100)
  assert.equal(t.mute, false)
  assert.equal(t.solo, true)
  m.setTrackProps(2, { volumeDb: -9999 })
  assert.equal(t.volumeDb, -200)
  m.setTrackProps(2, { name: 'x'.repeat(100) })
  assert.equal(t.name.length, 31)
})

test('setTrackProps ignores a track that is not there', () => {
  const m = new Multitrack()
  m.setTrackProps(-1, { name: 'x' })
  m.setTrackProps(9999, { name: 'x' })
  assert.equal(m.session.tracks[0].name, 'Track 1')
})

test('setTrackEq merges fields into a track EQ, held to their ranges', () => {
  const m = new Multitrack()
  assert.equal(m.trackEq(0).lowHz, 160)
  m.setTrackEq(0, { lowGainDb: 99, midQ: 0, highHz: 1e9, lowHz: 1, lowBand: true, midGainDb: Number.NaN })
  const eq = m.session.tracks[0].eq!
  assert.equal(eq.lowGainDb, 32)
  assert.equal(eq.midQ, 0.01)
  assert.equal(eq.highHz, m.session.sampleRate * 0.49)
  assert.equal(eq.lowHz, 20)
  assert.equal(eq.lowBand, true)
  assert.equal(eq.midGainDb, 0)
  assert.equal(eq.midHz, 2500)
  m.setTrackEq(0, { highGainDb: -99, highQ: 5000 })
  assert.equal(eq === m.session.tracks[0].eq, false)
  assert.equal(m.session.tracks[0].eq!.highGainDb, -32)
  assert.equal(m.session.tracks[0].eq!.highQ, 100)
  assert.equal(m.session.tracks[0].eq!.lowGainDb, 32)
  m.setTrackEq(999, { lowGainDb: 3 })
  assert.equal(m.session.tracks[1].eq, undefined)
})

test('setMasterDb holds the master volume to -200..20 dB, and Close Session clears it', () => {
  const m = new Multitrack()
  m.setMasterDb(-6)
  assert.equal(m.session.masterDb, -6)
  m.setMasterDb(99)
  assert.equal(m.session.masterDb, 20)
  m.setMasterDb(Number.NaN)
  assert.equal(m.session.masterDb, 20)
  m.close()
  assert.equal(m.session.masterDb, undefined)
})

test('setTempo holds the session tempo to the dialog limits, and Close Session goes back to the new-session one', () => {
  const m = new Multitrack()
  assert.deepEqual(m.tempo, { bpm: 145, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  assert.equal(m.session.tempo, undefined)
  m.setTempo({ bpm: 90, beatsPerBar: 99, beatLength: 4, ticksPerBeat: 16, startMs: 20 })
  assert.deepEqual([m.tempo.bpm, m.tempo.beatsPerBar, m.tempo.startMs], [90, 64, 20])
  m.close()
  assert.equal(m.session.tempo, undefined)
  assert.equal(m.tempo.bpm, 145)
})

test('a saved session keeps its tempo, and restoring one without it clears the tempo', () => {
  const m = new Multitrack()
  m.setTempo({ bpm: 77, beatsPerBar: 3, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  const named = m.saveSession()
  const n = new Multitrack()
  n.openSession(named.ses, [], () => 'id')
  assert.equal(n.tempo.bpm, 77)
  const plain = new Multitrack().saveSession()
  n.openSession(plain.ses, [], () => 'id')
  assert.equal(n.tempo.bpm, 145)
})

function twoBlocks() {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  m.currentTrack = 1
  m.cursor = 50
  m.insert('b', 'B', mono(100))
  return m
}
const spans = (m: Multitrack, track: number) => m.session.tracks[track].blocks.map((b) => [b.start, b.offset, b.length])

test('muteBlocks and lockBlocks turn the selected blocks on, then off when all are on, and undo', () => {
  const m = twoBlocks()
  m.select(null)
  assert.equal(m.muteBlocks(), false)
  m.selectAll()
  m.session.tracks[0].blocks[0].mute = true
  assert.equal(m.muteBlocks(), true)
  assert.deepEqual(
    m.selected.map((b) => b.mute),
    [true, true],
  )
  m.muteBlocks()
  assert.deepEqual(
    m.selected.map((b) => b.mute),
    [false, false],
  )
  m.lockBlocks()
  assert.deepEqual(
    m.selected.map((b) => b.locked),
    [true, true],
  )
  m.undo()
  m.undo()
  m.undo()
  assert.deepEqual(
    m.session.tracks.slice(0, 2).map((t) => [t.blocks[0].mute, t.blocks[0].locked]),
    [
      [true, false],
      [false, false],
    ],
  )
  assert.equal(m.canUndo, false)
})

test('splitBlocks cuts the selected blocks at the cursor and selects the parts, as one undo step', () => {
  const m = twoBlocks()
  m.selectAll()
  m.cursor = 60
  m.range = null
  assert.equal(m.splitBlocks(), true)
  assert.deepEqual(spans(m, 0), [
    [0, 0, 60],
    [60, 60, 40],
  ])
  assert.deepEqual(spans(m, 1), [
    [50, 0, 10],
    [60, 10, 90],
  ])
  assert.equal(m.selected.length, 4)
  m.cursor = 0
  assert.equal(m.splitBlocks(), false)
  assert.equal(m.undo(), true)
  assert.deepEqual(spans(m, 0), [[0, 0, 100]])
  assert.deepEqual(spans(m, 1), [[50, 0, 100]])
  assert.deepEqual(m.selected, [])
  assert.equal(m.canUndo, false)
})

test('splitBlocks with a time range cuts at both of its ends', () => {
  const m = twoBlocks()
  m.select({ track: 0, index: 0 })
  m.setRange(20, 70)
  assert.equal(m.splitBlocks(), true)
  assert.deepEqual(spans(m, 0), [
    [0, 0, 20],
    [20, 20, 50],
    [70, 70, 30],
  ])
  assert.deepEqual(spans(m, 1), [[50, 0, 100]])
})

test('mergeSplit rejoins a block with its split neighbours as one undo step', () => {
  const m = twoBlocks()
  m.select({ track: 0, index: 0 })
  m.cursor = 30
  m.range = null
  assert.equal(m.mergeSplit(), false)
  m.splitBlocks()
  m.cursor = 70
  m.select({ track: 0, index: 1 })
  m.splitBlocks()
  assert.equal(m.session.tracks[0].blocks.length, 3)
  m.select({ track: 0, index: 1 })
  assert.equal(m.mergeSplit(), true)
  assert.deepEqual(spans(m, 0), [[0, 0, 100]])
  assert.equal(m.selected.length, 1)
  assert.equal(m.undo(), true)
  assert.deepEqual(spans(m, 0), [
    [0, 0, 30],
    [30, 30, 40],
    [70, 70, 30],
  ])
})

test('mergeSplit needs one selected block with a neighbour from the same source and alignment', () => {
  const m = twoBlocks()
  m.selectAll()
  assert.equal(m.mergeSplit(), false)
  m.select({ track: 1, index: 0 })
  assert.equal(m.mergeSplit(), false)
  m.select(null)
  assert.equal(m.mergeSplit(), false)
})

test('trimBlocks keeps the range, cutBlocks takes it out, and both need a range that touches a selected block', () => {
  const m = twoBlocks()
  m.selectAll()
  assert.equal(m.trimBlocks(), false)
  m.setRange(500, 600)
  assert.equal(m.cutBlocks(), false)
  m.setRange(40, 80)
  assert.equal(m.trimBlocks(), true)
  assert.deepEqual(spans(m, 0), [[40, 40, 40]])
  assert.deepEqual(spans(m, 1), [[50, 0, 30]])
  m.undo()
  m.selectAll()
  assert.equal(m.cutBlocks(), true)
  assert.deepEqual(spans(m, 0), [
    [0, 0, 40],
    [80, 80, 20],
  ])
  assert.deepEqual(spans(m, 1), [[80, 30, 70]])
  m.undo()
  assert.deepEqual(spans(m, 0), [[0, 0, 100]])
})

test('alignBlocks lines the selected blocks up with the last one picked, leaving locked blocks, and undoes', () => {
  const m = twoBlocks()
  m.setRange(50, 80)
  m.select({ track: 1, index: 0 })
  m.trimBlocks()
  m.setRange(0, 0)
  m.select({ track: 1, index: 0 })
  assert.equal(m.alignBlocks('left'), false)
  m.select({ track: 0, index: 0 }, true)
  assert.equal(m.alignBlocks('left'), true)
  assert.deepEqual(spans(m, 1), [[0, 0, 30]])
  assert.equal(m.selected.at(-1), m.session.tracks[0].blocks[0])
  assert.equal(m.alignBlocks('right'), true)
  assert.deepEqual(spans(m, 1), [[70, 0, 30]])
  assert.equal(m.alignBlocks('right'), false)
  m.undo()
  assert.deepEqual(spans(m, 1), [[0, 0, 30]])
  m.session.tracks[1].blocks[0].locked = true
  m.select({ track: 1, index: 0 })
  m.select({ track: 0, index: 0 }, true)
  assert.equal(m.alignBlocks('right'), false)
})

test('fullBlocks gives the selected blocks all of their source again, from session frame 0 at the earliest', () => {
  const m = twoBlocks()
  m.select({ track: 0, index: 0 })
  assert.equal(m.fullBlocks(), false)
  m.setRange(0, 40)
  m.cutBlocks()
  m.move({ track: 0, index: 0 }, 0, 10, 0)
  assert.deepEqual(spans(m, 0), [[10, 40, 60]])
  m.select({ track: 0, index: 0 })
  assert.equal(m.fullBlocks(), true)
  assert.deepEqual(spans(m, 0), [[0, 30, 70]])
  m.undo()
  assert.deepEqual(spans(m, 0), [[10, 40, 60]])
})

test('adjustBoundaries sets the selected blocks to the time range, within their source', () => {
  const m = twoBlocks()
  m.select({ track: 0, index: 0 })
  assert.equal(m.adjustBoundaries(), false)
  m.setRange(40, 80)
  m.trimBlocks()
  assert.deepEqual(spans(m, 0), [[40, 40, 40]])
  m.setRange(20, 60)
  assert.equal(m.adjustBoundaries(), true)
  assert.deepEqual(spans(m, 0), [[20, 20, 40]])
  m.setRange(10, 300)
  assert.equal(m.adjustBoundaries(), true)
  assert.deepEqual(spans(m, 0), [[10, 10, 90]])
  m.setRange(200, 300)
  assert.equal(m.adjustBoundaries(), false)
  m.undo()
  assert.deepEqual(spans(m, 0), [[20, 20, 40]])
})

test('crossfade writes volume envelopes on the selected blocks over the time range, as one undo step', () => {
  const m = twoBlocks()
  assert.equal(m.crossfade('linear'), false)
  m.selectAll()
  assert.equal(m.crossfade('linear'), false)
  m.setRange(50, 100)
  assert.equal(m.crossfade('linear'), true)
  const [a] = m.session.tracks[0].blocks
  const [b] = m.session.tracks[1].blocks
  assert.deepEqual(a.volumeEnvelope, [
    { frame: 0, y: 1 },
    { frame: 50, y: 1 },
    { frame: 99, y: 0 },
  ])
  assert.deepEqual(b.volumeEnvelope, [
    { frame: 0, y: 0 },
    { frame: 49, y: 1 },
    { frame: 99, y: 1 },
  ])
  assert.deepEqual(m.selected, [a, b])
  assert.equal(m.canUndo, true)
  m.undo()
  assert.deepEqual(m.session.tracks[0].blocks[0].volumeEnvelope, [])
  assert.deepEqual(m.session.tracks[1].blocks[0].volumeEnvelope, [])
})

test('crossfade leaves unselected blocks and the pan envelope alone, and does nothing off the range', () => {
  const m = twoBlocks()
  m.select({ track: 1, index: 0 })
  m.setRange(50, 100)
  assert.equal(m.crossfade('sine'), true)
  assert.deepEqual(m.session.tracks[0].blocks[0].volumeEnvelope, [])
  assert.equal(m.session.tracks[1].blocks[0].volumeEnvelope.length, 10)
  assert.deepEqual(m.session.tracks[1].blocks[0].panEnvelope, [])
  m.setRange(300, 400)
  assert.equal(m.crossfade('log-in'), false)
})

test('removeBlocks takes the selected blocks off, undo puts them back, and selectAll picks a track or all', () => {
  const m = twoBlocks()
  m.selectAll(1)
  assert.equal(m.selected.length, 1)
  assert.equal(m.currentTrack, 1)
  assert.equal(m.removeBlocks(), true)
  assert.deepEqual(spans(m, 1), [])
  assert.deepEqual(m.selected, [])
  assert.equal(m.removeBlocks(), false)
  m.undo()
  assert.deepEqual(spans(m, 1), [[50, 0, 100]])
  m.selectAll()
  assert.equal(m.selected.length, 2)
  m.selectAll(999)
  assert.equal(m.selected.length, 2)
})

test('an envelope undo from before a block edit still reaches its block after the block edit is undone', () => {
  const m = twoBlocks()
  const b = m.session.tracks[0].blocks[0]
  m.beginEnvelopeEdit(b, 'volume')
  m.setEnvelope(b, 'volume', [
    { frame: 0, y: 0 },
    { frame: 99, y: 1 },
  ])
  m.endEnvelopeEdit()
  m.select({ track: 0, index: 0 })
  m.cursor = 30
  m.range = null
  m.splitBlocks()
  m.undo()
  assert.equal(m.session.tracks[0].blocks[0], b)
  assert.equal(b.volumeEnvelope.length, 2)
  m.undo()
  assert.deepEqual(b.volumeEnvelope, [])
})

test('mixDown mixes only the selected blocks, or to mono, and gives null with nothing to mix', async () => {
  const m = twoBlocks()
  m.select(null)
  assert.equal(await m.mixDown({ selectedOnly: true }, mixer), null)
  m.select({ track: 1, index: 0 })
  const sel = (await m.mixDown({ selectedOnly: true }, mixer))!
  assert.equal(sel.format.channels, 2)
  assert.equal(sel.data[0].length, 150)
  assert.equal(sel.data[0][10], 0)
  const all = (await m.mixDown({}, mixer))!
  assert.equal(sel.data[0][120], m.sourceChannels('b')![0][70])
  assert.equal(all.data[0][10], m.sourceChannels('a')![0][10])
  const one = (await m.mixDown({ mono: true }, mixer))!
  assert.equal(one.format.channels, 1)
  assert.equal(one.data.length, 1)
  assert.equal(one.data[0][10], (all.data[0][10] + all.data[1][10]) / 2)
  assert.equal(m.session.tracks[0].blocks.length, 1)
})

const halve = { name: 'Half', step: { effect: 'amplify' } as never }
const runHalf = async (data: Channels) => data.map((c) => c.map((x) => x / 2))

test('a track with an effects rack plays dry until renderFx runs, then plays the rack output', async () => {
  const m = twoBlocks()
  const dry = m.mix(0, 150)
  assert.deepEqual(m.staleFx(), [])
  m.setTrackFx(1, [halve])
  assert.deepEqual(m.staleFx(), [1])
  assert.deepEqual(m.mix(0, 150), dry)
  assert.equal(await m.renderFx(1, runHalf), true)
  assert.deepEqual(m.staleFx(), [])
  const wet = m.mix(0, 150)
  const a = m.sourceChannels('a')![0]
  const b = m.sourceChannels('b')![0]
  assert.equal(wet[0][10], a[10])
  assert.equal(wet[0][120], Math.fround(b[70] / 2))
  assert.equal(wet[0][60], Math.fround(a[60] + Math.fround(b[10] / 2)))
  assert.equal((await m.mixDown({}, mixer))!.data[0][120], wet[0][120])
})

test('a change to the track makes its rack output stale, and a render that finishes after a change is dropped', async () => {
  const m = twoBlocks()
  m.setTrackFx(1, [halve])
  await m.renderFx(1, runHalf)
  const b = m.session.tracks[1].blocks[0]
  m.setBlockProps(b, { volumeDb: -6 })
  assert.deepEqual(m.staleFx(), [1])
  const late = m.renderFx(1, async (data) => {
    m.setBlockProps(b, { volumeDb: -12 })
    return runHalf(data)
  })
  assert.equal(await late, false)
  assert.deepEqual(m.staleFx(), [1])
  m.setTrackFx(1, [])
  assert.equal(m.session.tracks[1].fx, undefined)
  assert.deepEqual(m.staleFx(), [])
  assert.equal(await m.renderFx(1, runHalf), false)
  m.setTrackFx(0, [halve])
  m.session.tracks[0].blocks = []
  assert.deepEqual(m.staleFx(), [])
})

test('loopDuplicate adds copies end to end or evenly spaced, as one undo step, and refuses bad counts', () => {
  const m = twoBlocks()
  m.select({ track: 0, index: 0 })
  assert.equal(m.loopDuplicate(0), false)
  assert.equal(m.loopDuplicate(1.5), false)
  assert.equal(m.loopDuplicate(1001), false)
  assert.equal(m.loopDuplicate(2, 0), false)
  assert.equal(m.loopDuplicate(3), true)
  assert.deepEqual(
    spans(m, 0).map((x) => x[0]),
    [0, 100, 200, 300],
  )
  assert.deepEqual(spans(m, 1), [[50, 0, 100]])
  assert.equal(m.session.tracks[0].blocks[3].source, 'a')
  m.undo()
  assert.deepEqual(spans(m, 0), [[0, 0, 100]])
  m.select({ track: 0, index: 0 })
  assert.equal(m.loopDuplicate(2, 250), true)
  assert.deepEqual(
    spans(m, 0).map((x) => x[0]),
    [0, 250, 500],
  )
  m.select(null)
  assert.equal(m.loopDuplicate(2), false)
})

test('undoing a block edit leaves a later move and property change alone', () => {
  const m = twoBlocks()
  const a = m.session.tracks[0].blocks[0]
  m.select({ track: 0, index: 0 })
  m.muteBlocks()
  m.move({ track: 0, index: 0 }, 3, 500, 0)
  m.setBlockProps(a, { volumeDb: -9 })
  assert.equal(m.undo(), true)
  assert.equal(a.mute, false)
  assert.equal(m.session.tracks[3].blocks[0], a)
  assert.equal(a.start, 500)
  assert.equal(a.volumeDb, -9)
  m.select({ track: 3, index: 0 })
  m.removeBlocks()
  m.undo()
  assert.equal(m.session.tracks[3].blocks[0], a)
})

test('undoing a split puts the block back in its place on the track', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  m.currentTrack = 0
  m.cursor = 100
  m.insert('b', 'B', mono(100))
  const [a, b] = m.session.tracks[0].blocks
  m.select({ track: 0, index: 0 })
  m.cursor = 40
  assert.equal(m.splitBlocks(), true)
  assert.equal(m.session.tracks[0].blocks.length, 3)
  m.undo()
  assert.deepEqual(m.session.tracks[0].blocks, [a, b])
})

test('soloOnly solos one track and clears the others', () => {
  const m = new Multitrack()
  m.setTrackProps(0, { solo: true })
  m.setTrackProps(3, { solo: true })
  assert.equal(m.onlySoloed(3), false)
  m.soloOnly(3)
  assert.deepEqual(
    m.session.tracks.flatMap((t, i) => (t.solo ? [i] : [])),
    [3],
  )
  assert.equal(m.onlySoloed(3), true)
  assert.equal(m.onlySoloed(0), false)
  m.soloOnly(999)
  assert.equal(m.onlySoloed(3), true)
})

test('snapping starts on for blocks only, and ruler coarse and fine exclude each other', () => {
  const m = new Multitrack()
  assert.deepEqual(m.snapping, { blocks: true, rulerCoarse: false, rulerFine: false })
  assert.equal(m.rulerSnap, null)
  m.toggleSnap('ruler-coarse')
  assert.equal(m.rulerSnap, 'coarse')
  m.toggleSnap('ruler-fine')
  assert.deepEqual([m.snapping.rulerCoarse, m.snapping.rulerFine], [false, true])
  m.toggleSnap('ruler-fine')
  assert.equal(m.rulerSnap, null)
  m.toggleSnap('blocks')
  assert.equal(m.snapping.blocks, false)
})

test('setSnapping restores saved choices and keeps coarse and fine apart', () => {
  const m = new Multitrack()
  m.setSnapping({ blocks: false, rulerCoarse: false, rulerFine: true })
  assert.deepEqual(m.snapping, { blocks: false, rulerCoarse: false, rulerFine: true })
  m.setSnapping({ blocks: true, rulerCoarse: true, rulerFine: true })
  assert.deepEqual(m.snapping, { blocks: true, rulerCoarse: true, rulerFine: false })
})

test('the toolbar toggle turns ruler snapping on as coarse and off again', () => {
  const m = new Multitrack()
  m.toggleRulerSnap()
  assert.equal(m.rulerSnap, 'coarse')
  m.toggleRulerSnap()
  assert.equal(m.rulerSnap, null)
  m.toggleSnap('ruler-fine')
  m.toggleRulerSnap()
  assert.equal(m.rulerSnap, null)
})

test('move snaps to ruler ticks, and a block edge wins a tie', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  m.insert('b', 'B', mono(30))
  const free = m.move({ track: 1, index: 0 }, 1, 203, 5, ticks)
  assert.equal(m.session.tracks[1].blocks[free.index].start, 203)
  m.toggleSnap('ruler-coarse')
  const onTick = m.move(free, 1, 203, 5, ticks)
  assert.equal(m.session.tracks[1].blocks[onTick.index].start, 200)
  const edge = m.move(onTick, 1, 98, 5, ticks)
  assert.equal(m.session.tracks[1].blocks[edge.index].start, 100)
  const byEnd = m.move(edge, 1, 118, 5, ticks)
  assert.equal(m.session.tracks[1].blocks[byEnd.index].start, 120)
  m.toggleSnap('ruler-coarse')
  const none = m.move(byEnd, 1, 203, 5, ticks)
  assert.equal(m.session.tracks[1].blocks[none.index].start, 203)
})

test('snapCursor lands on block edges and ruler ticks within the tolerance', () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  assert.equal(m.snapCursor(103, 5), 100)
  assert.equal(m.snapCursor(147, 5, ticks), 147)
  m.toggleSnap('ruler-coarse')
  assert.equal(m.snapCursor(147, 5, ticks), 150)
  assert.equal(m.snapCursor(103, 5, ticks), 100)
  assert.equal(m.snapCursor(128, 5, ticks), 128)
  m.toggleSnap('blocks')
  assert.equal(m.snapCursor(147, 5, ticks), 150)
  assert.equal(m.snapCursor(112, 5, ticks), 112)
  assert.equal(m.snapCursor(-2, 5), 0)
})

/** The ticks a ruler with a major step of 50 frames offers near `f`. */
function ticks(f: number): number[] {
  const low = Math.floor(f / 50) * 50
  return [low, low + 50]
}

test('bounce puts the mix on the first empty track as one block, and undo takes it and its source away', async () => {
  const m = twoBlocks()
  m.currentTrack = 1
  assert.equal(m.emptyTrack(), 2)
  assert.equal(await m.bounce({}, mixer), true)
  assert.deepEqual(spans(m, 2), [[0, 0, 150]])
  const b = m.session.tracks[2].blocks[0]
  assert.deepEqual(m.selected, [b])
  assert.equal(m.currentTrack, 2)
  assert.equal(m.sourceChannels(b.source)?.length, 2)
  assert.equal(m.sourceChannels(b.source)?.[0].length, 150)
  assert.equal(m.sourceChannels(b.source)?.[0][10], m.sourceChannels('a')![0][10])
  assert.equal(m.session.tracks[0].mute, false)
  assert.equal(m.undo(), true)
  assert.equal(m.session.tracks[2].blocks.length, 0)
  assert.equal(m.sourceChannels(b.source), undefined)
  assert.equal(m.session.tracks[0].blocks.length, 1)
  assert.equal(await m.bounce({}, mixer), true)
  assert.equal(await m.bounce({}, mixer), true)
  assert.notEqual(m.session.tracks[2].blocks[0].source, m.session.tracks[3].blocks[0].source)
})

test('bounce mixes the time range or the selected blocks only, and mono is the mean of left and right', async () => {
  const m = twoBlocks()
  m.select({ track: 1, index: 0 })
  assert.equal(await m.bounce({ selectedOnly: true }, mixer), true)
  assert.deepEqual(spans(m, 2), [[50, 0, 100]])
  const sel = m.sourceChannels(m.session.tracks[2].blocks[0].source)!
  assert.equal(sel[0][0], m.sourceChannels('b')![0][0])
  m.setRange(20, 80)
  const all = (await m.mixDown({ start: 20, frames: 60 }, mixer))!
  assert.equal(await m.bounce({ mono: true }, mixer), true)
  const b = m.session.tracks[3].blocks[0]
  assert.deepEqual([b.start, b.length], [20, 60])
  const one = m.sourceChannels(b.source)!
  assert.equal(one.length, 1)
  assert.equal(one[0][40], (all.data[0][40] + all.data[1][40]) / 2)
})

test('bounce refuses with nothing to mix, nothing selected or no empty track', async () => {
  const m = new Multitrack()
  assert.equal(await m.bounce({}, mixer), false)
  m.insert('a', 'A', mono(10))
  m.select(null)
  assert.equal(await m.bounce({ selectedOnly: true }, mixer), false)
  for (const t of m.session.tracks) if (t.blocks.length === 0) t.blocks.push({ ...m.session.tracks[0].blocks[0] })
  assert.equal(m.emptyTrack(), -1)
  assert.equal(await m.bounce({}, mixer), false)
})

test('lockPlayOnly sets the flag on the selected blocks, clears it when all have it, and undoes', () => {
  const m = twoBlocks()
  m.select(null)
  assert.equal(m.lockPlayOnly(), false)
  m.selectAll()
  const blocks = [...m.selected]
  m.selected[0].playOnly = true
  assert.equal(m.lockPlayOnly(), true)
  assert.deepEqual(
    m.selected.map((b) => b.playOnly),
    [true, true],
  )
  m.lockPlayOnly()
  assert.deepEqual(
    m.selected.map((b) => b.playOnly),
    [false, false],
  )
  m.undo()
  assert.deepEqual(
    blocks.map((b) => b.playOnly),
    [true, true],
  )
  m.setBlockProps(blocks[0], { playOnly: false })
  assert.equal(blocks[0].playOnly, false)
})

function groupedThree() {
  const m = new Multitrack()
  m.insert('a', 'A', mono(100))
  m.currentTrack = 1
  m.cursor = 50
  m.insert('b', 'B', mono(100))
  m.currentTrack = 2
  m.cursor = 400
  m.insert('c', 'C', mono(100))
  return m
}
const [bA, bB, bC] = [0, 1, 2].map((i) => (m: Multitrack) => m.session.tracks[i].blocks[0])

test('groupBlocks groups the selected blocks, ungroups them when all share a group, and undoes', () => {
  const m = groupedThree()
  m.select({ track: 0, index: 0 })
  assert.equal(m.groupBlocks(), false)
  m.select({ track: 1, index: 0 }, true)
  assert.equal(m.groupBlocks(), true)
  assert.equal(bA(m).group, 1)
  assert.equal(bB(m).group, 1)
  assert.equal(bC(m).group, undefined)
  assert.equal(m.groupBlocks(), true)
  assert.equal(bA(m).group, undefined)
  m.undo()
  assert.equal(bA(m).group, 1)
  assert.equal(bB(m).group, 1)
  m.undo()
  assert.equal(bA(m).group, undefined)
  assert.equal(bB(m).group, undefined)
  assert.equal(m.canUndo, false)
})

test('selecting a grouped block selects its group, and a Ctrl-click toggles the group', () => {
  const m = groupedThree()
  m.select({ track: 0, index: 0 })
  m.select({ track: 1, index: 0 }, true)
  m.groupBlocks()
  m.select(null)
  m.select({ track: 1, index: 0 })
  assert.deepEqual(m.selected, [bB(m), bA(m)])
  m.select({ track: 2, index: 0 }, true)
  assert.deepEqual(m.selected, [bB(m), bA(m), bC(m)])
  m.select({ track: 0, index: 0 }, true)
  assert.deepEqual(m.selected, [bC(m)])
})

test('a group moves together: selection, double-click, select track and moves keep it whole', () => {
  const m = groupedThree()
  m.select({ track: 0, index: 0 })
  m.select({ track: 1, index: 0 }, true)
  m.groupBlocks()
  m.select(null)
  m.selectAll(0)
  assert.deepEqual(m.selected, [bA(m), bB(m)])
  m.select(null)
  m.selectBlocks(m.session.tracks[1].blocks)
  assert.deepEqual(m.selected, [bB(m), bA(m)])
  m.selectBlocks([bC(m)], true)
  assert.equal(m.selected.length, 3)
})

test('moving a grouped block moves its group by the same frames and tracks, held to frame 0 and the track range', () => {
  const m = groupedThree()
  m.select({ track: 0, index: 0 })
  m.select({ track: 1, index: 0 }, true)
  m.groupBlocks()
  m.snapping.blocks = false
  const ref = m.move({ track: 0, index: 0 }, 2, 30, 0)
  assert.deepEqual(ref, { track: 2, index: 1 })
  assert.deepEqual(
    m.session.tracks.slice(0, 4).map((t) => t.blocks.map((b) => b.start)),
    [[], [], [400, 30], [80]],
  )
  m.move({ track: 2, index: 1 }, 0, -500, 0)
  assert.deepEqual(
    m.session.tracks.slice(0, 4).map((t) => t.blocks.map((b) => b.start)),
    [[0], [50], [400], []],
  )
})

test('a group moves down only as far as its last track allows', () => {
  const m = groupedThree()
  m.select({ track: 1, index: 0 })
  m.select({ track: 2, index: 0 }, true)
  m.groupBlocks()
  m.snapping.blocks = false
  m.move({ track: 1, index: 0 }, 127, 50, 0)
  assert.equal(m.session.tracks[127].blocks.length, 1)
  assert.equal(m.session.tracks[126].blocks.length, 1)
  assert.equal(m.currentTrack, 126)
})

test('a group does not snap to its own edges, and a locked block keeps its start', () => {
  const m = groupedThree()
  m.select({ track: 0, index: 0 })
  m.select({ track: 1, index: 0 }, true)
  m.groupBlocks()
  const near = m.move({ track: 0, index: 0 }, 0, 49, 10)
  assert.equal(m.session.tracks[near.track].blocks[near.index].start, 49)
  bB(m).locked = true
  m.move({ track: 0, index: 0 }, 0, 200, 0)
  assert.equal(bB(m).start, 99)
  assert.equal(m.session.tracks[0].blocks[0].start, 200)
})

test('the metronome clicks play with the live mix, not in a mixdown or a bounce', async () => {
  const m = new Multitrack()
  m.insert('a', 'A', mono(96000))
  const dry = m.mix(0, 4800)
  m.setMetronome({ ...m.metronome, enabled: true })
  const live = m.mix(0, 4800)
  assert.notDeepEqual(live[0], dry[0])
  assert.deepEqual(live[0], live[1])
  const a = m.mix(0, 1000)
  const b = m.mix(1000, 3800)
  assert.deepEqual([...a[0], ...b[0]], [...live[0]])
  assert.deepEqual((await m.mixDown({ start: 0, frames: 4800 }, mixer))!.data[0], dry[0])
  m.setMetronome({ ...m.metronome, enabled: false })
  assert.deepEqual(m.mix(0, 4800), dry)
})

test('the metronome follows the session tempo, and the settings go back to the defaults on Close Session', () => {
  const m = new Multitrack()
  m.insert('a', 'A', { ...mono(96000), data: [new Float32Array(96000)] })
  m.setMetronome({ ...m.metronome, enabled: true, pattern: '1' })
  m.setTempo({ ...m.tempo, bpm: 60, startMs: 0 })
  const out = m.mix(0, 96000)[0]
  assert.ok(out.subarray(48000 + 1, 48000 + 100).some((x) => x !== 0))
  assert.ok(out.subarray(30000, 47000).every((x) => x === 0))
  m.setSmpteStartMs(1000)
  m.setNotes('x')
  m.setSessionName('Song.ses')
  m.close()
  assert.equal(m.sessionName, undefined)
  assert.equal(m.metronome.enabled, false)
  assert.equal(m.smpteStartMs, 0)
  assert.equal(m.notes, '')
})

test('setMetronome holds the fields, setNotes cuts long text and setPreMixBits takes 16 or 32', () => {
  const m = new Multitrack()
  m.setMetronome({ ...m.metronome, soundSet: 99, noteLen: 0 })
  assert.equal(m.metronome.soundSet, 9)
  assert.equal(m.metronome.noteLen, 1)
  m.setNotes('x'.repeat(20000))
  assert.equal(m.notes.length, 10000)
  m.setSmpteStartMs(Number.NaN)
  assert.equal(m.smpteStartMs, 0)
  m.setKey(5)
  m.setKey(13)
  assert.equal(m.key, 5)
  m.setKey(0)
  assert.equal(m.key, 0)
  m.setPreMixBits(16)
  assert.equal(m.session.bits, 16)
  m.setPreMixBits(8 as never)
  assert.equal(m.session.bits, 16)
})

test('setSessionName keeps the name, and an empty name clears it', () => {
  const m = new Multitrack()
  assert.equal(m.sessionName, undefined)
  m.setSessionName('Song.ses')
  assert.equal(m.sessionName, 'Song.ses')
  m.setSessionName('')
  assert.equal(m.sessionName, undefined)
  m.setSessionName(`${'a'.repeat(300)}.ses`)
  assert.equal(m.sessionName, `${'a'.repeat(251)}.ses`)
})

test('openSession keys a wave that comes with an id by that id, and the others by new ids', () => {
  const a = new Multitrack()
  a.insert('v', 'Voice', mono(30))
  a.cursor = 100
  a.insert('m', 'Music', mono(20))
  const b = new Multitrack()
  b.openSession(
    a.saveSession().ses,
    [
      { name: 'Voice.wav', audio: mono(30), id: 'file-1' },
      { name: 'Music.wav', audio: mono(20) },
    ],
    () => 'new',
  )
  assert.deepEqual(
    b.session.tracks.flatMap((t) => t.blocks.map((x) => x.source)),
    ['file-1', 'new'],
  )
})

const changes = {
  closed: (m: Multitrack) => m.close(),
  'given a block on the target track': (m: Multitrack) => void m.session.tracks[1].blocks.push(createBlock('a', 0, 10)),
}

for (const [name, change] of Object.entries(changes)) {
  test(`a bounce whose session was ${name} while it mixed adds nothing`, async () => {
    const m = new Multitrack()
    m.insert('a', 'A', mono(10))
    let after = ''
    const during: MixRunner = async (request) => {
      const out = runMix(request)
      change(m)
      after = JSON.stringify(m.session)
      return out
    }
    assert.equal(await m.bounce({}, during), false)
    assert.equal(JSON.stringify(m.session), after)
    assert.equal(m.sourceChannels('mixdown'), undefined)
  })
}

test('insert takes over channels already converted to the session rate', () => {
  const m = new Multitrack()
  const converted = [new Float32Array(480)]
  assert.ok(m.insert('a', 'A', mono(441, 44100), converted))
  assert.equal(m.sourceChannels('a'), converted)
  assert.equal(m.session.tracks[0].blocks[0].length, 480)
})

test('hasRoomFor goes by the converted length, and refuses an empty file and a full session', () => {
  const m = new Multitrack()
  assert.equal(m.hasRoomFor(mono(441, 44100)), true)
  assert.equal(m.hasRoomFor(mono(0, 44100)), false)
  // A block at frame 450 on every track: 441 frames fit before it, the 480 they convert to don't.
  m.cursor = 450
  for (let i = 0; i < MAX_TRACKS; i++) {
    m.currentTrack = i
    m.insert('b', 'B', mono(100))
  }
  m.currentTrack = 0
  m.cursor = 0
  assert.equal(m.hasRoomFor(mono(441)), true)
  assert.equal(m.hasRoomFor(mono(441, 44100)), false)
})
