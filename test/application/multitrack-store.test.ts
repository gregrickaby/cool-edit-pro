import { test } from 'node:test'
import assert from 'node:assert/strict'
import { factoryPresets } from '../../src/domain/presets.ts'
import type { EffectStep } from '../../src/domain/settings.ts'
import { defaultTrackEq } from '../../src/domain/track-eq.ts'
import { Multitrack } from '../../src/application/multitrack.ts'
import { MultitrackStore } from '../../src/application/multitrack-store.ts'
import { memoryMultitrackBackend } from '../../src/infrastructure/store.ts'
import type { Audio } from '../../src/domain/audio.ts'

const mono = (frames: number, value = 0.5): Audio => ({
  format: { sampleRate: 48000, bits: 32, channels: 1 },
  data: [new Float32Array(frames).fill(value)],
})

test('a saved session loads back with its tracks, blocks, sources, cursor and current track', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.cursor = 10
  m.insert('a', 'Take 1', mono(50))
  m.session.tracks[0].mute = true
  m.session.tracks[0].blocks[0].volumeEnvelope = [
    { frame: 0, y: 1 },
    { frame: 49, y: 0.5 },
  ]
  m.currentTrack = 3
  await new MultitrackStore(backend).save(m)

  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.session, m.session)
  assert.equal(n.sourceName('a'), 'Take 1')
  assert.deepEqual(n.sourceChannels('a'), m.sourceChannels('a'))
  assert.equal(n.cursor, 10)
  assert.equal(n.currentTrack, 3)
  assert.deepEqual(n.selected, [])
  assert.equal(n.canUndo, false)
})

test('load returns false and leaves the session alone when nothing is saved', async () => {
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(5))
  assert.equal(await new MultitrackStore(memoryMultitrackBackend()).load(m), false)
  assert.equal(m.session.tracks[0].blocks.length, 1)
})

test('save writes each source once and deletes sources no block reads', async () => {
  const backend = memoryMultitrackBackend()
  const store = new MultitrackStore(backend)
  const m = new Multitrack()
  m.insert('a', 'A', mono(5))
  m.cursor = 100
  m.insert('b', 'B', mono(5))
  await store.save(m)
  assert.equal((await backend.sources.all()).length, 2)
  m.session.tracks[0].blocks.splice(1, 1)
  await store.save(m)
  assert.deepEqual(
    (await backend.sources.all()).map((s) => s.name),
    ['A'],
  )
})

test('a source id used again for new audio before the next save is written again', async () => {
  const backend = memoryMultitrackBackend()
  const store = new MultitrackStore(backend)
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(5, 0.5))
  await store.save(m)
  m.close()
  m.insert('a', 'Take 2', mono(5, 0.25))
  await store.save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.equal(n.sourceName('a'), 'Take 2')
  assert.equal(n.sourceChannels('a')?.[0][0], 0.25)
})

test('a saved session that is not a session loads as nothing', async () => {
  const backend = memoryMultitrackBackend()
  await backend.sessions.put('current', { version: 99 } as never)
  const m = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(m), false)
  await backend.sessions.put('current', {
    version: 1,
    session: { sampleRate: 48000, bits: 32, tracks: 'x' },
    sources: [],
    cursor: 0,
    currentTrack: 0,
  } as never)
  assert.equal(await new MultitrackStore(backend).load(m), false)
})

test('a block whose source is gone is dropped on load', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.insert('a', 'A', mono(5))
  await new MultitrackStore(backend).save(m)
  await backend.sources.delete('a')
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.equal(n.session.tracks[0].blocks.length, 0)
})

test('close empties the session, its sources, selection and undo, and keeps the rate', () => {
  const m = new Multitrack()
  m.cursor = 40
  m.insert('a', 'A', mono(5))
  const b = m.session.tracks[0].blocks[0]
  m.beginEnvelopeEdit(b, 'volume')
  m.setEnvelope(b, 'volume', [])
  m.endEnvelopeEdit()
  m.close()
  assert.ok(m.session.tracks.every((t) => t.blocks.length === 0))
  assert.equal(m.session.tracks.length, 128)
  assert.equal(m.sourceChannels('a'), undefined)
  assert.equal(m.cursor, 0)
  assert.equal(m.currentTrack, 0)
  assert.deepEqual(m.selected, [])
  assert.equal(m.canUndo, false)
})

test('a saved track without a record input loads with the default, and a bad one is refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.setRecordInput(0, { channel: 'left', bits: 16 })
  await new MultitrackStore(backend).save(m)
  const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
    session: { tracks: Record<string, unknown>[] }
  }
  delete stored.session.tracks[1].input
  await backend.sessions.put('current', stored as never)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.session.tracks[0].input, { channel: 'left', bits: 16 })
  assert.deepEqual(n.session.tracks[1].input, { channel: 'stereo', bits: 32 })
  stored.session.tracks[2].input = { channel: 'middle', bits: 24 }
  await backend.sessions.put('current', stored as never)
  assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
})

test('a track EQ is saved and loaded, and a bad one is refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.session.tracks[1].eq = { ...defaultTrackEq(), lowGainDb: 6, highBand: true }
  await new MultitrackStore(backend).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.session.tracks[1].eq, m.session.tracks[1].eq)
  assert.equal(n.session.tracks[0].eq, undefined)
  const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
    session: { tracks: Record<string, unknown>[] }
  }
  stored.session.tracks[1].eq = { ...defaultTrackEq(), midQ: 'wide' }
  await backend.sessions.put('current', stored as never)
  assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
})

test('the master volume is saved and loaded, and a bad one is refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.setMasterDb(-4.5)
  await new MultitrackStore(backend).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.equal(n.session.masterDb, -4.5)
  const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
    session: Record<string, unknown>
  }
  stored.session.masterDb = 'loud'
  await backend.sessions.put('current', stored as never)
  assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
})

test('the session tempo is saved and loaded, and a bad one is refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  assert.equal(m.tempo.bpm, 145)
  const tempo = { bpm: 101.5, beatsPerBar: 5, beatLength: 8, ticksPerBeat: 48, startMs: 12.5 }
  m.setTempo(tempo)
  await new MultitrackStore(backend).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.tempo, tempo)
  const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
    session: Record<string, unknown>
  }
  stored.session.tempo = { ...tempo, bpm: 0 }
  await backend.sessions.put('current', stored as never)
  assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
})

test('a track effects rack is saved and loaded, and a bad one is refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  const p = factoryPresets()[0]
  const { name, ...step } = p
  m.setTrackFx(3, [{ name, step: step as EffectStep }])
  await new MultitrackStore(backend).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.session.tracks[3].fx, m.session.tracks[3].fx)
  const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
    session: { tracks: Record<string, unknown>[] }
  }
  stored.session.tracks[3].fx = [{ name: 'x', step: { effect: 'no-such-effect', params: {} } }]
  await backend.sessions.put('current', stored as never)
  assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
})

test('a saved block without Lock for Play Only loads with it off, and a bad one is refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(5))
  await new MultitrackStore(backend).save(m)
  const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
    session: { tracks: { blocks: Record<string, unknown>[] }[] }
  }
  delete stored.session.tracks[0].blocks[0].playOnly
  await backend.sessions.put('current', stored as never)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.equal(n.session.tracks[0].blocks[0].playOnly, false)
  stored.session.tracks[0].blocks[0].playOnly = 'yes'
  await backend.sessions.put('current', stored as never)
  assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
})

test('a block group and the session group hues survive a save and load', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.insert('a', 'A', mono(50))
  m.cursor = 60
  m.insert('b', 'B', mono(50))
  m.selectAll()
  m.groupBlocks()
  m.session.groupHues = { 1: 12 }
  await new MultitrackStore(backend).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.session, m.session)
  assert.deepEqual(
    n.session.tracks[0].blocks.map((b) => b.group),
    [1, 1],
  )
})

test('a stored block with a group outside 1 to 63, or a group hue outside 0 to 255, is not a session', async () => {
  for (const bad of [
    (m: Multitrack) => (m.session.tracks[0].blocks[0].group = 64),
    (m: Multitrack) => (m.session.tracks[0].blocks[0].group = 0),
    (m: Multitrack) => (m.session.groupHues = { 1: 256 }),
    (m: Multitrack) => (m.session.groupHues = { 64: 5 }),
  ]) {
    const backend = memoryMultitrackBackend()
    const m = new Multitrack()
    m.insert('a', 'A', mono(5))
    bad(m)
    await new MultitrackStore(backend).save(m)
    assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
  }
})

test('the metronome, SMPTE start offset and notes are saved and loaded, and bad ones are refused', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  const metronome = {
    enabled: true,
    soundSet: 3,
    volumeDb: -9,
    outDev: 1,
    signature: '3/4 time',
    pattern: '1 3 3',
    noteLen: 4,
  }
  m.setMetronome(metronome)
  m.setSmpteStartMs(3600000)
  m.setNotes('Take two')
  m.setKey(7)
  m.setSessionName('Song.ses')
  await new MultitrackStore(backend).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.metronome, metronome)
  assert.equal(n.smpteStartMs, 3600000)
  assert.equal(n.notes, 'Take two')
  assert.equal(n.key, 7)
  assert.equal(n.sessionName, 'Song.ses')
  const bad = async (patch: Record<string, unknown>) => {
    const stored = structuredClone(await backend.sessions.get('current')) as unknown as {
      session: Record<string, unknown>
    }
    Object.assign(stored.session, patch)
    await backend.sessions.put('current', stored as never)
    assert.equal(await new MultitrackStore(backend).load(new Multitrack()), false)
  }
  await bad({ metronome: { ...metronome, soundSet: 40 } })
  await bad({ metronome: 'on' })
  await bad({ smpteStartMs: 'soon' })
  await bad({ notes: 5 })
  await bad({ key: 13 })
  await bad({ name: 5 })
  await bad({ name: 'x'.repeat(256) })
})

const SEPARATE = { chunkFrames: 4, oneWriteBytes: 0 }

test('a session whose long source is one whole record loads, and still loads after its next save', async () => {
  const backend = memoryMultitrackBackend()
  const audio = mono(11)
  const m = new Multitrack()
  m.insert('a', 'A', audio)
  await new MultitrackStore(backend).save(m)
  await backend.sources.put('a', { name: 'A', data: audio.data })

  const store = new MultitrackStore(backend, SEPARATE)
  const n = new Multitrack()
  assert.equal(await store.load(n), true)
  assert.deepEqual(n.sourceChannels('a'), audio.data)
  n.cursor = 7
  await store.save(n)

  const o = new Multitrack()
  assert.equal(await new MultitrackStore(backend, SEPARATE).load(o), true)
  assert.deepEqual(o.sourceChannels('a'), audio.data)
  assert.equal(o.cursor, 7)
})

test('a long source saved in one write never calls putChunk, and loads', async () => {
  const backend = memoryMultitrackBackend()
  backend.sources.putChunk = () => assert.fail('putChunk was called')
  const m = new Multitrack()
  m.insert('a', 'A', mono(11))
  await new MultitrackStore(backend, { chunkFrames: 4, oneWriteBytes: 1e9 }).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.sourceChannels('a'), m.sourceChannels('a'))
})

test('a source inserted while another is written is saved before the session names it', async () => {
  const backend = memoryMultitrackBackend()
  const m = new Multitrack()
  m.insert('a', 'A', mono(11))
  const put = backend.sources.putChunk
  let inserted = false
  backend.sources.putChunk = async (id, generation, index, chunk) => {
    await put(id, generation, index, chunk)
    if (!inserted) {
      inserted = true
      m.cursor = 100
      m.insert('b', 'B', mono(9, 0.25))
    }
  }
  const putSession = backend.sessions.put
  backend.sessions.put = async (key, value) => {
    for (const { id } of value.sources) assert.ok(await backend.sources.get(id), `${id} is not saved`)
    await putSession(key, value)
  }
  await new MultitrackStore(backend, SEPARATE).save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.session, m.session)
  assert.deepEqual(n.sourceChannels('b'), m.sourceChannels('b'))
})

test('a source that fails on a chunk leaves none of its chunks, and the next save writes it', async () => {
  const backend = memoryMultitrackBackend()
  const store = new MultitrackStore(backend, SEPARATE)
  const m = new Multitrack()
  m.insert('a', 'A', mono(11))
  const put = backend.sources.putChunk
  backend.sources.putChunk = async (id, generation, index, chunk) => {
    if (index === 1) throw new Error('full')
    await put(id, generation, index, chunk)
  }
  await assert.rejects(store.save(m), /full/)
  assert.equal(await backend.sources.chunk('a', 1, 0), undefined)
  backend.sources.putChunk = put
  await store.save(m)
  const n = new Multitrack()
  assert.equal(await new MultitrackStore(backend).load(n), true)
  assert.deepEqual(n.sourceChannels('a'), m.sourceChannels('a'))
})
