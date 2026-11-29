import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createBlock, createSession, defaultGroupHue as defaultHue, panGains } from '../../src/domain/multitrack.ts'
import type { SesFile } from '../../src/domain/ses.ts'
import { defaultTrackEq } from '../../src/domain/track-eq.ts'
import { DEFAULT_METRONOME } from '../../src/domain/metronome.ts'
import { SES_MAX_BYTES, gainsToVolumePan, readSes, sesToSession, sessionToSes, writeSes } from '../../src/domain/ses.ts'

// Optional local sample files in the gitignored reference/ folder. Tests skip without it.
const mix = join(import.meta.dirname, '..', '..', 'reference', 'mix')
const casePath = (name: string) => join(mix, name, 'Untitled.ses')
const cases = JSON.parse(readFileSync(new URL('multitrack-cases.json', import.meta.url), 'utf8')) as {
  name: string
  tracks: Record<string, unknown>[]
}[]

function sampleSession() {
  const s = createSession(48000, 32, 3)
  s.tracks[0].name = 'Drums'
  s.tracks[0].volumeDb = -6
  s.tracks[1].pan = -50
  s.tracks[1].mute = true
  s.tracks[2].solo = true
  s.tracks[2].armed = true
  const a = createBlock('take', 0, 1000)
  a.volumeDb = -8.1
  a.pan = 32
  a.hue = 217
  a.volumeEnvelope = [
    { frame: 0, y: 0.16 },
    { frame: 400, y: 0.5 },
    { frame: 999, y: 1 },
  ]
  a.volumeSplines = true
  const b = createBlock('take', 500, 800)
  b.offset = 200
  b.mute = true
  b.locked = true
  b.playOnly = true
  b.panEnvelope = [
    { frame: 0, y: 0.38 },
    { frame: 799, y: 0.5 },
  ]
  b.panSplines = true
  const c = createBlock('other', 100, 50)
  s.tracks[0].blocks.push(a)
  s.tracks[1].blocks.push(b)
  s.tracks[2].blocks.push(c)
  return s
}

const waves: Record<string, { path: string; frames: number }> = {
  take: { path: 'C:\\audio\\Take 3.wav', frames: 2000 },
  other: { path: 'D:\\x\\Other.wav', frames: 50 },
}
const waveFor = (id: string) => waves[id]

test('a session written and read back is the same session', () => {
  const s = sampleSession()
  const file = sessionToSes(s, waveFor)
  const back = readSes(writeSes(file))
  assert.deepEqual(back, file)
  const ids = ['take', 'other']
  const session = sesToSession(back, (i) => ids[i])
  assert.equal(session.sampleRate, 48000)
  assert.equal(session.tracks.length, 3)
  assert.equal(session.tracks[0].name, 'Drums')
  assert.equal(session.tracks[0].volumeDb, -6)
  assert.equal(session.tracks[1].pan, -50)
  assert.equal(session.tracks[1].mute, true)
  assert.equal(session.tracks[2].solo, true)
  assert.equal(session.tracks[2].armed, true)
  assert.deepEqual(session.tracks, s.tracks)
})

test('waves keep their path and file name, once each', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  assert.deepEqual(file.waves, [
    { name: 'Take 3.wav', path: 'C:\\audio\\Take 3.wav', frames: 2000, format: 19 },
    { name: 'Other.wav', path: 'D:\\x\\Other.wav', frames: 50, format: 19 },
  ])
  assert.deepEqual(
    file.blocks.map((b) => [b.wave, b.track]),
    [
      [0, 0],
      [0, 1],
      [1, 2],
    ],
  )
})

test('flat envelopes are written as Cool Edit stores them and read back as none', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  assert.deepEqual(file.blocks[2].volumeEnvelope, [
    { frame: 0, y: 1 },
    { frame: 49, y: 1 },
  ])
  assert.deepEqual(file.blocks[2].panEnvelope, [
    { frame: 0, y: 0.5 },
    { frame: 49, y: 0.5 },
  ])
  const session = sesToSession(readSes(writeSes(file)), String)
  assert.deepEqual(session.tracks[2].blocks[0].volumeEnvelope, [])
  assert.deepEqual(session.tracks[2].blocks[0].panEnvelope, [])
})

test('gains turn back into the volume and pan they came from', () => {
  for (const [pan, db] of [
    [0, -6],
    [-50, 0],
    [25, 0],
    [32, -8.1],
    [-100, 0],
    [100, -3],
    [96, 2],
  ]) {
    assert.deepEqual(gainsToVolumePan(panGains(pan, db)), { volumeDb: db, pan })
  }
  assert.deepEqual(gainsToVolumePan([1, 1.778279410038923e-6]), { volumeDb: 0, pan: -100 })
})

test('readSes refuses files that are not sessions', () => {
  const good = writeSes(sessionToSes(sampleSession(), waveFor))
  assert.throws(() => readSes(new Uint8Array(4)), /not a Cool Edit session/)
  const bad = good.slice()
  bad[0] = 0x41
  assert.throws(() => readSes(bad), /not a Cool Edit session/)
  assert.throws(() => readSes(good.subarray(0, good.length - 10)), /truncated/)
  assert.throws(() => readSes(new Uint8Array(SES_MAX_BYTES + 1)), /too large/)
})

function chunkAt(bytes: Uint8Array, tag: string): number {
  for (let i = 0; i + 4 <= bytes.length; i++) {
    if (String.fromCharCode(...bytes.subarray(i, i + 4)) === tag) return i
  }
  throw new Error(`no ${tag}`)
}

test('readSes refuses out-of-range counts and a missing header', () => {
  const good = writeSes(sessionToSes(sampleSession(), waveFor))
  const trks = good.slice()
  new DataView(trks.buffer).setUint32(chunkAt(trks, 'trks') + 8, 129, true)
  assert.throws(() => readSes(trks), /tracks/)
  const blocks = good.slice()
  new DataView(blocks.buffer).setUint32(chunkAt(blocks, 'bk20') + 8, 10001, true)
  assert.throws(() => readSes(blocks), /blocks/)
  const noHdr = good.slice()
  noHdr.set([0x78, 0x78, 0x78, 0x78], chunkAt(noHdr, 'hdr '))
  assert.throws(() => readSes(noHdr), /header/)
  const short = good.slice()
  new DataView(short.buffer).setUint32(chunkAt(short, 'trks') + 8, 4, true)
  assert.throws(() => readSes(short), /truncated in its track list/)
  const long = good.slice()
  new DataView(long.buffer).setUint32(chunkAt(long, 'trks') + 4, good.length, true)
  assert.throws(() => readSes(long), /truncated/)
})

test('readSes refuses over 10000 waves', () => {
  const file = sessionToSes(createSession(48000, 32, 1), waveFor)
  const wave = { name: 'a.wav', path: 'a.wav', frames: 1, format: 19 }
  const many: SesFile = { ...file, waves: Array.from({ length: 10001 }, () => wave) }
  assert.throws(() => readSes(writeSes(many)), /waves/)
})

test('a block on a missing track or wave is refused', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  const onTrack: SesFile = { ...file, blocks: [{ ...file.blocks[0], track: 7 }] }
  assert.throws(() => readSes(writeSes(onTrack)), /track/)
  const onWave: SesFile = { ...file, blocks: [{ ...file.blocks[0], wave: 5 }] }
  assert.throws(() => writeSes(onWave), /wave/)
})

test('sesToSession holds envelope y to 0..1 and reads gains that are not finite numbers as unity', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  const b = file.blocks[0]
  const bad: SesFile = {
    ...file,
    tracks: [
      Object.assign(structuredClone(file.tracks[0]), { gains: [Number.NaN, Infinity] }),
      ...file.tracks.slice(1),
    ],
    blocks: [
      {
        ...b,
        gains: [Number.NaN, 1],
        volumeEnvelope: [
          { frame: 0, y: Number.NaN },
          { frame: b.length - 1, y: 3 },
        ],
        panEnvelope: [
          { frame: 0, y: -1 },
          { frame: b.length - 1, y: 0.25 },
        ],
      },
    ],
  }
  const s = sesToSession(bad, () => 'a')
  assert.deepEqual({ volumeDb: s.tracks[0].volumeDb, pan: s.tracks[0].pan }, { volumeDb: 0, pan: 0 })
  const out = s.tracks[b.track].blocks[0]
  assert.deepEqual({ volumeDb: out.volumeDb, pan: out.pan }, { volumeDb: 0, pan: 0 })
  assert.deepEqual(out.volumeEnvelope, [])
  assert.deepEqual(
    out.panEnvelope.map((p) => p.y),
    [0, 0.25],
  )
})

const refTest = (name: string) => ({ skip: !existsSync(casePath(name)) })

test('case1 from Cool Edit reads as two tracks, the second hard left', refTest('case1'), () => {
  const file = readSes(readFileSync(casePath('case1')))
  assert.equal(file.sampleRate, 48000)
  assert.equal(file.bits, 32)
  assert.equal(file.tracks.length, 2)
  assert.deepEqual(file.tracks[1].gains, [1, 1.778279410038923e-6])
  assert.equal(file.waves.length, 1)
  assert.equal(file.waves[0].name, 'Take 3.wav')
  assert.equal(file.waves[0].frames, 365833)
  const s = sesToSession(file, () => 'take')
  assert.equal(s.tracks[1].pan, -100)
  assert.equal(s.tracks[1].volumeDb, 0)
  assert.deepEqual(readSes(writeSes(file)), file)
})

function close(actual: number, expected: number, tolerance: number, what: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not ${expected}`)
}

for (const dir of ['case2', 'case3', 'case4', 'case5']) {
  test(`${dir} from Cool Edit matches multitrack-cases.json`, refTest(dir), () => {
    const file = readSes(readFileSync(casePath(dir)))
    const s = sesToSession(file, () => 'take')
    const expected = cases.find((c) => c.name.startsWith(`${dir}:`))
    assert.ok(expected)
    expected.tracks.forEach((t, i) => {
      const track = s.tracks[i]
      const block = track.blocks[0]
      assert.equal(track.blocks.length, 1)
      close(track.volumeDb, t.volumeDb as number, 1e-6, 'track volume')
      close(track.pan, t.pan as number, 1e-6, 'track pan')
      assert.equal(block.start, t.start)
      assert.equal(block.length, 365833)
      close(block.volumeDb, (t.blockVolumeDb as number | undefined) ?? 0, 1e-6, 'block volume')
      close(block.pan, (t.blockPan as number | undefined) ?? 0, 1e-6, 'block pan')
      assert.equal(block.volumeSplines, t.volumeSplines === true)
      assert.equal(block.panSplines, t.panSplines === true)
      for (const key of ['volumeEnvelope', 'panEnvelope'] as const) {
        const want = (t[key] as { frame: number; y: number }[] | undefined) ?? []
        assert.equal(block[key].length, want.length, key)
        // The JSON rounds one point's y to 6 places.
        block[key].forEach((p, k) => {
          assert.equal(p.frame, want[k].frame)
          close(p.y, want[k].y, 1e-6, key)
        })
      }
    })
    assert.deepEqual(readSes(writeSes(file)), file)
  })
}

test(
  'the theme session reads its 8 tracks and 18 blocks',
  { skip: !existsSync(join(mix, 'theme', 'cep21-theme.ses')) },
  () => {
    const file = readSes(readFileSync(join(mix, 'theme', 'cep21-theme.ses')))
    assert.equal(file.sampleRate, 44100)
    assert.equal(file.tracks.length, 8)
    assert.equal(file.tracks[2].locked, true)
    assert.equal(file.waves.length, 17)
    assert.equal(file.waves[0].name, 'MoogHarmony.cel')
    assert.equal(file.blocks.length, 18)
    assert.equal(file.blocks[0].hue, 77)
    assert.equal(file.blocks[2].locked, true)
    assert.deepEqual(readSes(writeSes(file)), file)
  },
)

test('track EQ and the master volume round-trip through a session file', () => {
  const s = sampleSession()
  s.tracks[1].eq = { ...defaultTrackEq(), lowHz: 90, lowGainDb: -4.5, lowBand: true, lowQ: 2.5, midGainDb: 3 }
  s.masterDb = -8
  const file = sessionToSes(s, waveFor)
  assert.deepEqual(file.masterEq, defaultTrackEq())
  const back = readSes(writeSes(file))
  assert.deepEqual(back, file)
  const session = sesToSession(back, (i) => ['take', 'other'][i])
  assert.deepEqual(session.tracks[1].eq, s.tracks[1].eq)
  assert.equal(session.tracks[0].eq, undefined)
  assert.equal(session.masterDb, -8)
})

test('a session with no master volume or EQ reads back with none', () => {
  const session = sesToSession(readSes(writeSes(sessionToSes(sampleSession(), waveFor))), (i) => ['take', 'other'][i])
  assert.equal('masterDb' in session, false)
  assert.ok(session.tracks.every((t) => !('eq' in t)))
})

test('sesToSession holds a read EQ to the limits the Track EQ window sets', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  file.tracks[0].eq = { ...defaultTrackEq(), highHz: 40000, lowGainDb: Number.NaN }
  const session = sesToSession(file, () => 'take')
  assert.equal(session.tracks[0].eq?.highHz, 48000 * 0.49)
  assert.equal(session.tracks[0].eq?.lowGainDb, 0)
})

test(
  'the theme session reads the master and track EQs and the -8 dB master',
  { skip: !existsSync(join(mix, 'theme', 'cep21-theme.ses')) },
  () => {
    const file = readSes(readFileSync(join(mix, 'theme', 'cep21-theme.ses')))
    assert.deepEqual(file.masterEq, defaultTrackEq())
    assert.deepEqual(file.tracks[0].eq, {
      lowHz: 32.5,
      lowGainDb: -3.5,
      lowQ: 1,
      lowBand: false,
      midHz: 325,
      midGainDb: -5,
      midQ: 2.05,
      highHz: 5330,
      highGainDb: 5.3,
      highQ: 1,
      highBand: false,
    })
    assert.equal(file.tracks[4].eq.lowBand, true)
    assert.equal(file.tracks[4].eq.highBand, true)
    // The file holds the Q boxes' doubles as Cool Edit parsed them, which can be one step off the typed value.
    assert.ok(Math.abs(file.tracks[4].eq.lowQ - 3.09) < 1e-12)
    assert.ok(Math.abs(file.tracks[4].eq.highQ - 2.53) < 1e-12)
    const session = sesToSession(file, () => 'x')
    assert.equal(session.masterDb, -8)
  },
)

test('block groups and their hues round-trip through a session file', () => {
  const s = sampleSession()
  s.tracks[0].blocks[0].group = 2
  s.tracks[1].blocks[0].group = 2
  s.tracks[2].blocks[0].group = 11
  s.groupHues = { 11: 77 }
  const file = sessionToSes(s, waveFor)
  assert.deepEqual(
    file.blocks.map((b) => b.group),
    [2, 2, 11],
  )
  assert.deepEqual(file.groupHues, { 2: 30, 11: 77 })
  const back = readSes(writeSes(file))
  assert.deepEqual(back, file)
  const session = sesToSession(back, (i) => ['take', 'other'][i])
  assert.deepEqual(
    session.tracks.map((t) => t.blocks[0].group),
    [2, 2, 11],
  )
  assert.deepEqual(session.groupHues, { 11: 77 })
})

test('a session with no groups writes no grp2 chunk and reads back with none', () => {
  const bytes = writeSes(sessionToSes(sampleSession(), waveFor))
  assert.equal(new TextDecoder('latin1').decode(bytes).includes('grp2'), false)
  const session = sesToSession(readSes(bytes), (i) => ['take', 'other'][i])
  assert.ok(session.tracks.every((t) => t.blocks.every((b) => !('group' in b))))
  assert.equal('groupHues' in session, false)
})

test('a block record holds its group at byte 44 and grp2 lists group, group mod 12, hue and zero', () => {
  const s = sampleSession()
  s.tracks[0].blocks[0].group = 14
  const bytes = writeSes(sessionToSes(s, waveFor))
  const view = new DataView(bytes.buffer)
  const find = (tag: string) => {
    const at = new TextDecoder('latin1').decode(bytes).indexOf(tag)
    assert.ok(at > 0, tag)
    return at + 8
  }
  const bk20 = find('bk20')
  assert.equal(view.getUint32(bk20 + 8 + 44, true), 14)
  const grp2 = find('grp2')
  assert.deepEqual(
    [0, 4, 8, 12, 16].map((o) => view.getUint32(grp2 + o, true)),
    [1, 14, 2, defaultHue(14), 0],
  )
})

test('a group number outside 1 to 63 reads as no group', () => {
  const bytes = writeSes(sessionToSes(sampleSession(), waveFor))
  const at = new TextDecoder('latin1').decode(bytes).indexOf('bk20') + 8 + 8 + 44
  new DataView(bytes.buffer).setUint32(at, 64, true)
  assert.equal(readSes(bytes).blocks[0].group, 0)
})

test('a session with a new session tempo reads back with none, and the tmpo chunk holds Cool Edit’s layout', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  assert.deepEqual(file.tempo, { bpm: 145, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  const bytes = writeSes(file)
  const at = Buffer.from(bytes).indexOf('tmpo')
  assert.ok(at > 0)
  const v = new DataView(bytes.buffer, bytes.byteOffset)
  assert.equal(v.getUint32(at + 4, true), 40)
  assert.equal(v.getFloat64(at + 8, true), 145)
  assert.equal(v.getUint32(at + 16, true), 4)
  assert.equal(v.getUint32(at + 20, true), 16)
  assert.equal(v.getUint32(at + 8 + 32, true), 4)
  assert.equal('tempo' in sesToSession(readSes(bytes), (i) => ['take', 'other'][i]), false)
})

test('the session tempo round-trips through a session file', () => {
  const s = sampleSession()
  s.tempo = { bpm: 98.25, beatsPerBar: 3, beatLength: 8, ticksPerBeat: 24, startMs: 312.5 }
  const file = sessionToSes(s, waveFor)
  const bytes = writeSes(file)
  const back = readSes(bytes)
  assert.deepEqual(back.tempo, s.tempo)
  assert.deepEqual(back, file)
  const session = sesToSession(back, (i) => ['take', 'other'][i])
  assert.deepEqual(session.tempo, s.tempo)
  const at = Buffer.from(bytes).indexOf('tmpo')
  assert.equal(new DataView(bytes.buffer, bytes.byteOffset).getFloat64(at + 8 + 16, true), 312.5)
})

test('a tempo read from a file is held to the dialog limits, and a file with no tmpo chunk has the new-session one', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  const bytes = writeSes({ ...file, tempo: { bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 } })
  const at = Buffer.from(bytes).indexOf('tmpo')
  const v = new DataView(bytes.buffer, bytes.byteOffset)
  v.setFloat64(at + 8, 9999, true)
  v.setUint32(at + 16, 0, true)
  v.setUint32(at + 20, 1, true)
  v.setFloat64(at + 24, Number.NaN, true)
  assert.deepEqual(readSes(bytes).tempo, { bpm: 1280, beatsPerBar: 1, beatLength: 4, ticksPerBeat: 2, startMs: 0 })
  bytes.set(Buffer.from('tmpX'), at)
  assert.equal(readSes(bytes).tempo.bpm, 145)
})

test('the metronome settings round-trip through a session file', () => {
  const s = sampleSession()
  s.metronome = {
    enabled: true,
    soundSet: 8,
    volumeDb: -12.5,
    outDev: 2,
    signature: '6/8 time',
    pattern: '1 3 3 2 3 3',
    noteLen: 8,
  }
  const file = sessionToSes(s, waveFor)
  const back = readSes(writeSes(file))
  assert.deepEqual(back.metronome, s.metronome)
  assert.deepEqual(back, file)
  assert.deepEqual(sesToSession(back, (i) => ['take', 'other'][i]).metronome, s.metronome)
})

test('a new session keeps the new-session metronome, and a session with it stores none', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  assert.deepEqual(file.metronome, DEFAULT_METRONOME)
  assert.equal(sesToSession(readSes(writeSes(file)), (i) => ['take', 'other'][i]).metronome, undefined)
})

test("a metronome chunk with a signature that is too long reads as a new session's", () => {
  const file = sessionToSes(sampleSession(), waveFor)
  const bytes = writeSes({ ...file, metronome: { ...DEFAULT_METRONOME, enabled: true, soundSet: 2 } })
  assert.equal(readSes(bytes).metronome.soundSet, 2)
  const at = Buffer.from(bytes).indexOf('mtro')
  new DataView(bytes.buffer, bytes.byteOffset).setUint32(at + 8 + 48, 5000, true)
  assert.deepEqual(readSes(bytes).metronome, DEFAULT_METRONOME)
})

test('readSes refuses a block that ends more than 6 hours into the session', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  const limit = file.sampleRate * 6 * 3600
  const b = file.blocks[0]
  const at = (start: number, length: number, offset = 0): SesFile => ({
    ...file,
    blocks: [{ ...b, start, length, offset }],
  })
  assert.doesNotThrow(() => readSes(writeSes(at(limit - 10, 10))))
  assert.throws(() => readSes(writeSes(at(limit - 10, 11))), /6 hours/)
  assert.throws(() => readSes(writeSes(at(0, 0xffffffff))), /6 hours/)
  assert.throws(() => readSes(writeSes(at(0, 10, limit))), /6 hours/)
})

test('a track name reads from its 32-byte field and never runs into the next field', () => {
  const file = sessionToSes(sampleSession(), waveFor)
  const named: SesFile = { ...file, tracks: [{ ...file.tracks[0], name: 'x'.repeat(40) }, ...file.tracks.slice(1)] }
  const bytes = writeSes(named)
  const at = Buffer.from(bytes).indexOf('x'.repeat(31))
  bytes[at + 31] = 0x79
  assert.equal(readSes(bytes).tracks[0].name, 'x'.repeat(31))
})
