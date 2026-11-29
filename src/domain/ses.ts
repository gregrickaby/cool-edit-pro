// Cool Edit Pro 2.1's multitrack session files (.ses): the reader, the writer, and the mapping to the app's session.
//
// A file is `COOLNESS`, a u32 size, then chunks: a 4-character tag, a u32 length and the data, with no padding. A
// `LIST` chunk puts its type before its length (`LIST`, `FILE`, length) and holds more chunks. All numbers are
// little-endian. Gains are stored as linear left and right doubles; envelopes are (u32 frame, f64 y) points.

import type { EnvelopePoint, MultitrackSession, Track, WaveBlock } from './multitrack.ts'
import { DEFAULT_RECORD_INPUT, MAX_GROUPS, MAX_TRACKS, defaultGroupHue, groupHue, panGains } from './multitrack.ts'
import { DEFAULT_METRONOME, clampMetronome, sameMetronome, type Metronome } from './metronome.ts'
import { NEW_SESSION_TEMPO, clampTempo, sameTempo, type Tempo } from './tempo.ts'
import { defaultTrackEq, holdTrackEq, type TrackEq } from './track-eq.ts'

/** The largest file `readSes` reads. */
export const SES_MAX_BYTES = 64 * 1024 * 1024
const SES_MAX_WAVES = 10000
const SES_MAX_BLOCKS = 10000
const SES_MAX_ENVELOPE_POINTS = 100000
/** How far into the session a block may reach, in hours at the session's rate. */
const SES_MAX_HOURS = 6

export interface SesTrack {
  name: string
  /** Linear left and right gains: the volume and pan through the pan law. */
  gains: [number, number]
  mute: boolean
  solo: boolean
  armed: boolean
  /** Lock Track: the track's blocks can't be edited. */
  locked: boolean
  /** The track's equalizer, as read. */
  eq: TrackEq
}

export interface SesWave {
  /** The file name, without its directory. */
  name: string
  /** The Windows path Cool Edit saved. */
  path: string
  frames: number
  /** The `wav ` chunk's second word: 19 for the .wav files here, 8 for the theme's .cel files. */
  format: number
}

/** An envelope Cool Edit keeps that the app doesn't use, such as type 4, kept so a file round-trips. */
export interface SesEnvelope {
  type: number
  splines: boolean
  points: EnvelopePoint[]
}

export interface SesBlock {
  /** Index into `SesFile.waves`. */
  wave: number
  /** Index into `SesFile.tracks`. */
  track: number
  start: number
  /** The first frame read from the wave. */
  offset: number
  length: number
  gains: [number, number]
  mute: boolean
  /** Lock in Time. */
  locked: boolean
  /** Lock for Play Only. */
  playOnly: boolean
  /** The flag bits other than mute, lock and play only, kept as read. */
  flags: number
  /** Block Color's hue, 0..255. */
  hue: number
  /** The group number, 1 to 63, or 0 for none: the `bk20` record's word at byte 44. */
  group: number
  /** As stored: Cool Edit writes a flat envelope as two points at frames 0 and length - 1. */
  volumeEnvelope: EnvelopePoint[]
  panEnvelope: EnvelopePoint[]
  volumeSplines: boolean
  panSplines: boolean
  otherEnvelopes: SesEnvelope[]
}

export interface SesFile {
  sampleRate: number
  /** Cool Edit always writes 32. */
  bits: number
  /** The header's second word: frames, larger than the last block's end in the reference files. */
  lengthFrames: number
  masterGains: [number, number]
  /** The master track's equalizer, which the app doesn't run, kept so a file round-trips. */
  masterEq: TrackEq
  tracks: SesTrack[]
  waves: SesWave[]
  blocks: SesBlock[]
  /** The hue of each group the `grp2` chunk lists, by group number. */
  groupHues: Record<number, number>
  /** The `tmpo` chunk's tempo, or a new session's when the file has none. */
  tempo: Tempo
  /** The `mtro` chunk's metronome settings, or a new session's when the file has none. */
  metronome: Metronome
}

const TRACK_MUTE = 1
const TRACK_SOLO = 2
const TRACK_ARMED = 4
const TRACK_LOCKED = 8
const BLOCK_LOCKED = 2
const BLOCK_MUTE = 4
const BLOCK_PLAY_ONLY = 8

const VOLUME_ENVELOPE = 1
const PAN_ENVELOPE = 2
/** A third envelope every block holds, flat at 1 in a new block. */
const DEFAULT_OTHER_ENVELOPE = 4

const TMPO_BYTES = 36
const HDR_BYTES = 352
const TRACK_BYTES = 104
const TRACK_NAME_BYTES = 32
const BK20_BYTES = 72
/** A `grp2` entry: the group's number, that number mod 12, its hue and a zero. */
const GRP2_BYTES = 16
/** A `tkeq` entry: the track's number (0 for the master), a pointer, 9 doubles and the two Band flags. */
const TKEQ_BYTES = 88
const WAV_FORMAT = 19

// ---- reading

class Reader {
  readonly bytes: Uint8Array
  readonly view: DataView
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  need(at: number, n: number, what: string): void {
    if (at < 0 || at + n > this.bytes.length) throw new Error(`The session file is truncated in ${what}`)
  }
  u32(at: number): number {
    this.need(at, 4, 'a chunk')
    return this.view.getUint32(at, true)
  }
  i32(at: number): number {
    this.need(at, 4, 'a chunk')
    return this.view.getInt32(at, true)
  }
  u16(at: number): number {
    this.need(at, 2, 'a chunk')
    return this.view.getUint16(at, true)
  }
  f64(at: number): number {
    this.need(at, 8, 'a chunk')
    return this.view.getFloat64(at, true)
  }
  tag(at: number): string {
    this.need(at, 4, 'a chunk tag')
    return String.fromCharCode(...this.bytes.subarray(at, at + 4))
  }
  /** Latin-1 text up to the first NUL or `end`. */
  text(at: number, end: number): string {
    let s = ''
    for (let i = at; i < end && this.bytes[i] !== 0; i++) s += String.fromCharCode(this.bytes[i])
    return s
  }
}

interface Chunk {
  tag: string
  at: number
  length: number
}

function readChunks(r: Reader, start: number, end: number, out: Chunk[], depth: number): void {
  let i = start
  while (i < end) {
    if (i + 8 > end) throw new Error('The session file is truncated in a chunk header')
    const tag = r.tag(i)
    if (tag === 'LIST') {
      if (i + 12 > end || depth > 4) throw new Error('The session file is truncated in a LIST chunk')
      const length = r.u32(i + 8)
      if (i + 12 + length > end) throw new Error('The session file is truncated in a LIST chunk')
      readChunks(r, i + 12, i + 12 + length, out, depth + 1)
      i += 12 + length
      continue
    }
    const length = r.u32(i + 4)
    if (i + 8 + length > end) throw new Error(`The session file is truncated in its ${tag.trim()} chunk`)
    out.push({ tag, at: i + 8, length })
    i += 8 + length
  }
}

const MTRO_FIXED_BYTES = 52
const MTRO_MAX_SIGNATURE = 64
const MTRO_MAX_PATTERN = 256

/**
 * The metronome chunk: its own length, the rate, the tempo and a second double, the volume in dB, two words, the
 * sound set, Enable, the signature name and the pattern (each with its length), then Output To and the note length,
 * which older files lack. A chunk that doesn't fit reads as a new session's metronome.
 */
function readMetronome(r: Reader, c: Chunk): Metronome {
  const end = c.at + c.length
  const bad = { ...DEFAULT_METRONOME }
  if (c.length < MTRO_FIXED_BYTES + 4) return bad
  const signatureLength = r.u32(c.at + 48)
  const patternAt = c.at + 52 + signatureLength
  if (signatureLength > MTRO_MAX_SIGNATURE || patternAt + 4 > end) return bad
  const patternLength = r.u32(patternAt)
  const tail = patternAt + 4 + patternLength
  if (patternLength > MTRO_MAX_PATTERN || tail > end) return bad
  return clampMetronome({
    enabled: r.u32(c.at + 44) !== 0,
    soundSet: r.u32(c.at + 40),
    volumeDb: r.f64(c.at + 24),
    outDev: tail + 4 <= end ? r.u32(tail) : DEFAULT_METRONOME.outDev,
    signature: r.text(c.at + 52, c.at + 52 + signatureLength),
    pattern: r.text(patternAt + 4, patternAt + 4 + patternLength),
    noteLen: tail + 8 <= end ? r.u32(tail + 4) : DEFAULT_METRONOME.noteLen,
  })
}

/** A track equalizer stored as Cool Edit's struct: 9 doubles, then the low and high Band flags. */
function readTrackEq(r: Reader, o: number): TrackEq {
  return {
    lowHz: r.f64(o),
    lowGainDb: r.f64(o + 8),
    highHz: r.f64(o + 16),
    highGainDb: r.f64(o + 24),
    midHz: r.f64(o + 32),
    midQ: r.f64(o + 40),
    midGainDb: r.f64(o + 48),
    lowQ: r.f64(o + 56),
    highQ: r.f64(o + 64),
    lowBand: r.u32(o + 72) !== 0,
    highBand: r.u32(o + 76) !== 0,
  }
}

function count(r: Reader, at: number, max: number, what: string): number {
  const n = r.u32(at)
  if (n > max) throw new Error(`The session has ${n} ${what}; at most ${max} can be read`)
  return n
}

function fileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1)
}

/** Reads a Cool Edit Pro 2.1 session. Throws an Error a user can read for a bad, truncated or oversized file. */
export function readSes(bytes: Uint8Array): SesFile {
  if (bytes.length > SES_MAX_BYTES) throw new Error('The session file is too large to open')
  const r = new Reader(bytes)
  if (bytes.length < 12 || r.tag(0) + r.tag(4) !== 'COOLNESS') throw new Error('This is not a Cool Edit session file')
  const size = r.u32(8)
  if (12 + size > bytes.length) throw new Error('The session file is truncated')
  const chunks: Chunk[] = []
  readChunks(r, 12, 12 + size, chunks, 0)
  const first = (tag: string) => chunks.find((c) => c.tag === tag)

  const hdr = first('hdr ')
  if (!hdr || hdr.length < 32) throw new Error('The session file has no header')
  const sampleRate = r.u32(hdr.at)
  if (sampleRate < 1000 || sampleRate > 1000000)
    throw new Error(`The session's sample rate ${sampleRate} is out of range`)
  const file: SesFile = {
    sampleRate,
    bits: r.u16(hdr.at + 12),
    lengthFrames: r.u32(hdr.at + 4),
    masterGains: [r.f64(hdr.at + 16), r.f64(hdr.at + 24)],
    masterEq: defaultTrackEq(),
    tracks: [],
    waves: [],
    blocks: [],
    groupHues: {},
    tempo: { ...NEW_SESSION_TEMPO },
    metronome: { ...DEFAULT_METRONOME },
  }

  // Tempo: f64 BPM, beats per bar, ticks per beat, f64 song start in ms, 8 bytes, then the beat length.
  const tmpo = first('tmpo')
  if (tmpo && tmpo.length >= TMPO_BYTES) {
    file.tempo = clampTempo({
      bpm: r.f64(tmpo.at),
      beatsPerBar: r.u32(tmpo.at + 8),
      ticksPerBeat: r.u32(tmpo.at + 12),
      startMs: r.f64(tmpo.at + 16),
      beatLength: r.u32(tmpo.at + 32),
    })
  }

  const mtro = first('mtro')
  if (mtro) file.metronome = readMetronome(r, mtro)

  const trackIndex = new Map<number, number>()
  const trks = first('trks')
  if (trks) {
    const n = count(r, trks.at, MAX_TRACKS, 'tracks')
    if (4 + n * TRACK_BYTES > trks.length) throw new Error('The session file is truncated in its track list')
    for (let k = 0; k < n; k++) {
      const o = trks.at + 4 + k * TRACK_BYTES
      const flags = r.u32(o + 16)
      file.tracks.push({
        name: r.text(o + 20, o + 20 + TRACK_NAME_BYTES - 1),
        gains: [r.f64(o), r.f64(o + 8)],
        mute: (flags & TRACK_MUTE) !== 0,
        solo: (flags & TRACK_SOLO) !== 0,
        armed: (flags & TRACK_ARMED) !== 0,
        locked: (flags & TRACK_LOCKED) !== 0,
        eq: defaultTrackEq(),
      })
      trackIndex.set(r.i32(o + 96), k)
    }
  }

  const tkeq = first('tkeq')
  if (tkeq) {
    const n = count(r, tkeq.at, MAX_TRACKS + 1, 'track equalizers')
    if (4 + n * TKEQ_BYTES > tkeq.length) throw new Error('The session file is truncated in its track equalizers')
    for (let k = 0; k < n; k++) {
      const o = tkeq.at + 4 + k * TKEQ_BYTES
      const which = r.u32(o)
      const eq = readTrackEq(r, o + 8)
      if (which === 0) file.masterEq = eq
      else if (file.tracks[which - 1]) file.tracks[which - 1].eq = eq
    }
  }

  const waveIndex = new Map<number, number>()
  for (const c of chunks.filter((ch) => ch.tag === 'wav ')) {
    if (file.waves.length >= SES_MAX_WAVES) throw new Error(`The session has over ${SES_MAX_WAVES} waves`)
    if (c.length < 17) throw new Error('The session file is truncated in a wave chunk')
    const path = r.text(c.at + 8, c.at + c.length - 8)
    waveIndex.set(r.u32(c.at), file.waves.length)
    file.waves.push({ name: fileName(path), path, frames: r.u32(c.at + c.length - 4), format: r.u32(c.at + 4) })
  }

  const envelopes = new Map<
    number,
    Pick<SesBlock, 'volumeEnvelope' | 'panEnvelope' | 'volumeSplines' | 'panSplines' | 'otherEnvelopes'>
  >()
  const ep20 = first('ep20')
  if (ep20) {
    const end = ep20.at + ep20.length
    const n = count(r, ep20.at, SES_MAX_BLOCKS, 'blocks')
    let o = ep20.at + 4
    for (let k = 0; k < n; k++) {
      if (o + 16 > end) throw new Error('The session file is truncated in its envelopes')
      const handle = r.u32(o + 8)
      const envCount = count(r, o + 12, 64, 'envelopes on a block')
      o += 16
      const e = {
        volumeEnvelope: [],
        panEnvelope: [],
        volumeSplines: false,
        panSplines: false,
        otherEnvelopes: [],
      } as {
        volumeEnvelope: EnvelopePoint[]
        panEnvelope: EnvelopePoint[]
        volumeSplines: boolean
        panSplines: boolean
        otherEnvelopes: SesEnvelope[]
      }
      for (let j = 0; j < envCount; j++) {
        if (o + 12 > end) throw new Error('The session file is truncated in its envelopes')
        const points = count(r, o, SES_MAX_ENVELOPE_POINTS, 'points in an envelope')
        const type = r.u32(o + 4)
        const splines = r.u32(o + 8) !== 0
        o += 12
        if (o + points * 12 > end) throw new Error('The session file is truncated in its envelopes')
        const pts: EnvelopePoint[] = []
        for (let p = 0; p < points; p++, o += 12) pts.push({ frame: r.u32(o), y: r.f64(o + 4) })
        if (type === VOLUME_ENVELOPE) {
          e.volumeEnvelope = pts
          e.volumeSplines = splines
        } else if (type === PAN_ENVELOPE) {
          e.panEnvelope = pts
          e.panSplines = splines
        } else e.otherEnvelopes.push({ type, splines, points: pts })
      }
      envelopes.set(handle, e)
    }
  }

  const grp2 = first('grp2')
  if (grp2) {
    const n = count(r, grp2.at, MAX_GROUPS, 'groups')
    if (4 + n * GRP2_BYTES > grp2.length) throw new Error('The session file is truncated in its groups')
    for (let k = 0; k < n; k++) {
      const o = grp2.at + 4 + k * GRP2_BYTES
      const id = r.u32(o)
      if (id >= 1 && id <= MAX_GROUPS) file.groupHues[id] = Math.min(255, r.u32(o + 8))
    }
  }

  const bk20 = first('bk20')
  if (bk20) {
    const end = bk20.at + bk20.length
    const n = count(r, bk20.at, SES_MAX_BLOCKS, 'blocks')
    const recordBytes = r.u32(bk20.at + 4)
    if (recordBytes < BK20_BYTES) throw new Error('The session file has an unknown block layout')
    let o = bk20.at + 8
    for (let k = 0; k < n; k++) {
      if (o + recordBytes > end) throw new Error('The session file is truncated in its blocks')
      const wave = waveIndex.get(r.u32(o + 4))
      if (wave === undefined) throw new Error('A block in the session refers to a missing wave')
      const track = trackIndex.get(r.i32(o + 40))
      if (track === undefined) throw new Error('A block in the session refers to a missing track')
      const flags = r.u32(o + 36)
      const length = r.u32(o + 28)
      const start = r.u32(o + 24)
      const offset = r.u32(o + 32)
      const maxFrames = file.sampleRate * SES_MAX_HOURS * 3600
      if (start + length > maxFrames) throw new Error(`A block in the session runs past ${SES_MAX_HOURS} hours`)
      if (offset + length > maxFrames)
        throw new Error(`A block in the session reads past ${SES_MAX_HOURS} hours of its wave`)
      const e = envelopes.get(r.u32(o)) ?? {
        volumeEnvelope: flatEnvelope(length, 1),
        panEnvelope: flatEnvelope(length, 0.5),
        volumeSplines: false,
        panSplines: false,
        otherEnvelopes: [defaultOtherEnvelope(length)],
      }
      file.blocks.push({
        wave,
        track,
        start,
        offset,
        length,
        gains: [r.f64(o + 8), r.f64(o + 16)],
        mute: (flags & BLOCK_MUTE) !== 0,
        locked: (flags & BLOCK_LOCKED) !== 0,
        playOnly: (flags & BLOCK_PLAY_ONLY) !== 0,
        flags: flags & ~(BLOCK_MUTE | BLOCK_LOCKED | BLOCK_PLAY_ONLY),
        hue: r.u32(o + 60),
        group: heldGroup(r.u32(o + 44)),
        ...e,
      })
      o += recordBytes + r.u32(o + 64)
    }
  }
  return file
}

/** A group number as stored, or 0 when it isn't 1 to 63. */
function heldGroup(n: number): number {
  return n >= 1 && n <= MAX_GROUPS ? n : 0
}

function flatEnvelope(length: number, y: number): EnvelopePoint[] {
  return [
    { frame: 0, y },
    { frame: Math.max(0, length - 1), y },
  ]
}

function defaultOtherEnvelope(length: number): SesEnvelope {
  return { type: DEFAULT_OTHER_ENVELOPE, splines: false, points: flatEnvelope(length, 1) }
}

// ---- writing

class Writer {
  #bytes = new Uint8Array(4096)
  #view = new DataView(this.#bytes.buffer)
  length = 0
  #room(n: number): void {
    if (this.length + n <= this.#bytes.length) return
    const next = new Uint8Array(Math.max(this.#bytes.length * 2, this.length + n))
    next.set(this.#bytes)
    this.#bytes = next
    this.#view = new DataView(next.buffer)
  }
  u32(v: number): void {
    this.#room(4)
    this.#view.setUint32(this.length, v >>> 0, true)
    this.length += 4
  }
  i32(v: number): void {
    this.#room(4)
    this.#view.setInt32(this.length, v, true)
    this.length += 4
  }
  u16(v: number): void {
    this.#room(2)
    this.#view.setUint16(this.length, v, true)
    this.length += 2
  }
  f64(v: number): void {
    this.#room(8)
    this.#view.setFloat64(this.length, v, true)
    this.length += 8
  }
  /** Latin-1 text, `?` for characters outside it, NUL-padded to `size` bytes (or NUL-terminated when omitted). */
  text(s: string, size?: number): void {
    const n = size ?? s.length + 1
    this.#room(n)
    for (let i = 0; i < n; i++) {
      const c = i < s.length && i < n - 1 ? s.charCodeAt(i) : 0
      this.#bytes[this.length + i] = c > 255 ? 0x3f : c
    }
    this.length += n
  }
  tag(t: string): void {
    this.#room(4)
    for (let i = 0; i < 4; i++) this.#bytes[this.length + i] = t.charCodeAt(i)
    this.length += 4
  }
  zeros(n: number): void {
    this.#room(n)
    this.length += n
  }
  setU32(at: number, v: number): void {
    this.#view.setUint32(at, v >>> 0, true)
  }
  /** Writes `tag`, a length, then what `body` writes, and fills in the length. */
  chunk(tag: string, body: () => void): void {
    this.tag(tag)
    const at = this.length
    this.u32(0)
    body()
    this.setU32(at, this.length - at - 4)
  }
  list(body: () => void): void {
    this.tag('LIST')
    this.tag('FILE')
    const at = this.length
    this.u32(0)
    body()
    this.setU32(at, this.length - at - 4)
  }
  done(): Uint8Array {
    return this.#bytes.slice(0, this.length)
  }
}

// Handles Cool Edit uses to link blocks, waves and envelopes. Its own are pointers; any distinct non-zero values do.
const blockHandle = (i: number) => 0x01000000 + i * 0x200
const waveHandle = (i: number) => 0x02000000 + i * 0x200

function writeEnvelope(
  w: Writer,
  type: number,
  splines: boolean,
  points: EnvelopePoint[],
  length: number,
  flatY: number,
) {
  const pts = points.length > 0 ? points : flatEnvelope(length, flatY)
  w.u32(pts.length)
  w.u32(type)
  w.u32(splines ? 1 : 0)
  for (const p of pts) {
    w.u32(Math.round(p.frame))
    w.f64(p.y)
  }
}

/**
 * Writes a session as Cool Edit Pro 2.1 saves one. The chunks Cool Edit reads but the app has no use for (view,
 * tempo, metronome, MIDI and channel maps) hold the values a new session in Cool Edit holds.
 */
export function writeSes(file: SesFile): Uint8Array {
  for (const b of file.blocks) {
    if (!file.waves[b.wave]) throw new Error('A block refers to a missing wave')
    if (!file.tracks[b.track]) throw new Error('A block refers to a missing track')
  }
  if (file.tracks.length > MAX_TRACKS) throw new Error(`A session holds at most ${MAX_TRACKS} tracks`)
  const w = new Writer()
  w.tag('COOL')
  w.tag('NESS')
  w.u32(0)

  w.chunk('hdr ', () => {
    const at = w.length
    w.u32(file.sampleRate)
    w.u32(file.lengthFrames)
    w.u32(file.blocks.length)
    w.u16(file.bits)
    w.u16(1)
    w.f64(file.masterGains[0])
    w.f64(file.masterGains[1])
    w.zeros(300 - (w.length - at))
    w.u32(0)
    w.u32(0)
    w.u32(32)
    w.text('Master', 32)
    w.u32(1)
    w.zeros(HDR_BYTES - (w.length - at))
  })
  w.chunk('vers', () => w.text('Cool Edit Pro 2.1'))
  // The view and selection, as in a new session.
  w.chunk('stat', () => {
    w.f64(-0.5)
    w.f64(1439999.5)
    w.f64(1)
    w.f64(8)
    w.u32(153000)
    w.u32(152999)
  })
  // The tempo; a new session is 145 BPM, 4 beats per bar, 16 ticks per beat, 4 for the beat length.
  const tempo = clampTempo(file.tempo)
  w.chunk('tmpo', () => {
    w.f64(tempo.bpm)
    w.u32(tempo.beatsPerBar)
    w.u32(tempo.ticksPerBeat)
    w.f64(tempo.startMs)
    w.zeros(8)
    w.u32(tempo.beatLength)
    w.u32(0x40200000)
  })
  w.chunk('trks', () => {
    w.u32(file.tracks.length)
    file.tracks.forEach((t, k) => {
      w.f64(t.gains[0])
      w.f64(t.gains[1])
      w.u32(
        (t.mute ? TRACK_MUTE : 0) |
          (t.solo ? TRACK_SOLO : 0) |
          (t.armed ? TRACK_ARMED : 0) |
          (t.locked ? TRACK_LOCKED : 0),
      )
      w.text(t.name, TRACK_NAME_BYTES)
      // Input and output device settings, as Cool Edit writes them for a new track.
      w.u32(1)
      w.u32(1)
      w.u32(4)
      w.u32(40)
      w.u32(0)
      w.f64(100)
      w.f64(0)
      w.i32(-99)
      w.i32(-99)
      w.u32(k + 1)
      w.u32(0)
    })
  })
  w.list(() => {
    file.waves.forEach((v, i) => {
      w.chunk('wav ', () => {
        w.u32(waveHandle(i))
        w.u32(v.format)
        w.text(v.path)
        w.i32(-1)
        w.u32(v.frames)
      })
    })
  })
  w.list(() => {})
  w.list(() => {})
  w.chunk('bk20', () => {
    w.u32(file.blocks.length)
    w.u32(BK20_BYTES)
    file.blocks.forEach((b, i) => {
      w.u32(blockHandle(i))
      w.u32(waveHandle(b.wave))
      w.f64(b.gains[0])
      w.f64(b.gains[1])
      w.u32(b.start)
      w.u32(b.length)
      w.u32(b.offset)
      w.u32(b.flags | (b.mute ? BLOCK_MUTE : 0) | (b.locked ? BLOCK_LOCKED : 0) | (b.playOnly ? BLOCK_PLAY_ONLY : 0))
      w.u32(b.track + 1)
      w.u32(b.group)
      w.zeros(12)
      w.u32(b.hue)
      w.u32(0)
      w.u32(1)
    })
  })
  const groups = [...new Set(file.blocks.map((b) => b.group).filter((g) => g > 0))].toSorted((a, b) => a - b)
  if (groups.length > 0) {
    w.chunk('grp2', () => {
      w.u32(groups.length)
      for (const id of groups) {
        w.u32(id)
        w.u32(id % 12)
        w.u32(file.groupHues[id] ?? defaultGroupHue(id))
        w.u32(0)
      }
    })
  }
  // The master track's equalizer, then each track's.
  w.chunk('tkeq', () => {
    const eqs = [file.masterEq, ...file.tracks.map((t) => t.eq)]
    w.u32(eqs.length)
    eqs.forEach((eq, which) => {
      w.u32(which)
      w.u32(0x03000000)
      for (const v of [
        eq.lowHz,
        eq.lowGainDb,
        eq.highHz,
        eq.highGainDb,
        eq.midHz,
        eq.midQ,
        eq.midGainDb,
        eq.lowQ,
        eq.highQ,
      ])
        w.f64(v)
      w.u32(eq.lowBand ? 1 : 0)
      w.u32(eq.highBand ? 1 : 0)
    })
  })
  w.chunk('ep20', () => {
    w.u32(file.blocks.length)
    file.blocks.forEach((b, i) => {
      w.u32(16)
      w.u32(12)
      w.u32(blockHandle(i))
      w.u32(2 + b.otherEnvelopes.length)
      writeEnvelope(w, VOLUME_ENVELOPE, b.volumeSplines, b.volumeEnvelope, b.length, 1)
      writeEnvelope(w, PAN_ENVELOPE, b.panSplines, b.panEnvelope, b.length, 0.5)
      for (const e of b.otherEnvelopes) writeEnvelope(w, e.type, e.splines, e.points, b.length, 1)
    })
  })
  w.chunk('loop', () => w.u32(0))
  w.chunk('cues', () => w.u32(0))
  // The metronome: the engine's 44100 Hz, the session's BPM, the volume, then the settings.
  const metronome = clampMetronome(file.metronome)
  w.chunk('mtro', () => {
    const at = w.length
    w.u32(0)
    w.u32(44100)
    w.f64(tempo.bpm)
    w.f64(0)
    w.f64(metronome.volumeDb)
    w.u32(0x4748)
    w.u32(0)
    w.u32(metronome.soundSet)
    w.u32(metronome.enabled ? 1 : 0)
    w.u32(metronome.signature.length + 1)
    w.text(metronome.signature)
    w.u32(metronome.pattern.length + 1)
    w.text(metronome.pattern)
    w.u32(metronome.outDev)
    w.u32(metronome.noteLen)
    w.setU32(at, w.length - at - 4)
  })
  // The MIDI map: 129 entries, (index, 0) for 1..128 and an empty last one.
  w.chunk('midx', () => {
    w.u32(129)
    for (let i = 1; i <= 128; i++) {
      w.u32(i)
      w.u32(0)
    }
    w.zeros(8)
  })
  w.chunk('MChn', () => {})
  const out = w.done()
  new DataView(out.buffer).setUint32(8, out.length - 12, true)
  return out
}

// ---- the app's session

/** Volume in dB and pan (-100..100) from left and right gains, the inverse of `panGains`, rounded to 1e-6. */
export function gainsToVolumePan(gains: readonly [number, number]): { volumeDb: number; pan: number } {
  const [l, r] = gains.map((g) => (Number.isFinite(g) ? Math.min(65000, Math.max(1e-90, g)) : 1))
  const hi = Math.max(l, r)
  const volumeDb = round6(20 * Math.log10(hi))
  let cutDb = 20 * Math.log10(hi / Math.min(l, r))
  if (cutDb > 55) cutDb = 55 + (cutDb - 55) / 10
  const size = Math.min(100, round6(100 * Math.sqrt(cutDb / 61)))
  const pan = size === 0 ? 0 : l > r ? -size : size
  return { volumeDb, pan }
}

function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6
  return r === 0 ? 0 : r
}

function isFlat(points: EnvelopePoint[], length: number, y: number): boolean {
  return (
    points.length === 2 &&
    points[0].frame === 0 &&
    points[1].frame === Math.max(0, length - 1) &&
    points[0].y === y &&
    points[1].y === y
  )
}

/** A read envelope with each y held to 0..1 (one that isn't a number reads as `flat`), or [] when it is flat. */
function appEnvelope(points: EnvelopePoint[], length: number, flat: number): EnvelopePoint[] {
  const held = points.map((p) => ({ frame: p.frame, y: Number.isFinite(p.y) ? Math.min(1, Math.max(0, p.y)) : flat }))
  return isFlat(held, length, flat) ? [] : held
}

/** The app's session from a read file. `sourceIdForWave` names the source file for each wave index. */
export function sesToSession(file: SesFile, sourceIdForWave: (waveIndex: number) => string): MultitrackSession {
  const tracks: Track[] = file.tracks.map((t) => ({
    name: t.name,
    ...gainsToVolumePan(t.gains),
    mute: t.mute,
    solo: t.solo,
    armed: t.armed,
    // The track's input settings in `trks` aren't decoded yet.
    input: { ...DEFAULT_RECORD_INPUT },
    ...appEq(t.eq, file.sampleRate),
    blocks: [],
  }))
  for (const b of file.blocks) {
    const block: WaveBlock = {
      source: sourceIdForWave(b.wave),
      start: b.start,
      offset: b.offset,
      length: b.length,
      mute: b.mute,
      locked: b.locked,
      playOnly: b.playOnly,
      ...gainsToVolumePan(b.gains),
      volumeEnvelope: appEnvelope(b.volumeEnvelope, b.length, 1),
      panEnvelope: appEnvelope(b.panEnvelope, b.length, 0.5),
      volumeSplines: b.volumeSplines,
      panSplines: b.panSplines,
      hue: b.hue,
    }
    if (b.group > 0) block.group = b.group
    tracks[b.track].blocks.push(block)
  }
  const bits = file.bits === 8 || file.bits === 16 ? file.bits : 32
  const session: MultitrackSession = { sampleRate: file.sampleRate, bits, tracks }
  const used = new Set(file.blocks.map((b) => b.group))
  const hues = Object.entries(file.groupHues).filter(
    ([id, hue]) => used.has(Number(id)) && hue !== defaultGroupHue(Number(id)),
  )
  if (hues.length > 0) session.groupHues = Object.fromEntries(hues.map(([id, hue]) => [Number(id), hue]))
  const { volumeDb } = gainsToVolumePan(file.masterGains)
  if (volumeDb !== 0) session.masterDb = Math.min(20, Math.max(-200, volumeDb))
  const tempo = clampTempo(file.tempo)
  if (!sameTempo(tempo, NEW_SESSION_TEMPO)) session.tempo = tempo
  const metronome = clampMetronome(file.metronome)
  if (!sameMetronome(metronome, DEFAULT_METRONOME)) session.metronome = metronome
  return session
}

/** `{ eq }` held to the Track EQ window's limits, or nothing when it has the defaults. */
function appEq(eq: TrackEq, sampleRate: number): { eq?: TrackEq } {
  const held = holdTrackEq(eq, sampleRate)
  const d = defaultTrackEq()
  return (Object.keys(d) as (keyof TrackEq)[]).every((k) => held[k] === d[k]) ? {} : { eq: held }
}

/**
 * A file for the app's session. `waveFor` gives each source id's Windows path and length in frames; each source is
 * written once. Empty envelopes are written flat, as Cool Edit stores them.
 */
export function sessionToSes(
  session: MultitrackSession,
  waveFor: (sourceId: string) => { path: string; frames: number },
): SesFile {
  const waves: SesWave[] = []
  const waveIndex = new Map<string, number>()
  const blocks: SesBlock[] = []
  let endFrame = 0
  session.tracks.forEach((t, track) =>
    t.blocks.forEach((b) => {
      let wave = waveIndex.get(b.source)
      if (wave === undefined) {
        const { path, frames } = waveFor(b.source)
        wave = waves.length
        waveIndex.set(b.source, wave)
        waves.push({ name: fileName(path), path, frames, format: WAV_FORMAT })
      }
      endFrame = Math.max(endFrame, b.start + b.length)
      blocks.push({
        wave,
        track,
        start: b.start,
        offset: b.offset,
        length: b.length,
        gains: panGains(b.pan, b.volumeDb),
        mute: b.mute,
        locked: b.locked,
        playOnly: b.playOnly,
        flags: 0,
        hue: b.hue,
        group: b.group ?? 0,
        volumeEnvelope:
          b.volumeEnvelope.length > 0 ? b.volumeEnvelope.map((p) => ({ ...p })) : flatEnvelope(b.length, 1),
        panEnvelope: b.panEnvelope.length > 0 ? b.panEnvelope.map((p) => ({ ...p })) : flatEnvelope(b.length, 0.5),
        volumeSplines: b.volumeSplines,
        panSplines: b.panSplines,
        otherEnvelopes: [defaultOtherEnvelope(b.length)],
      })
    }),
  )
  return {
    sampleRate: session.sampleRate,
    bits: 32,
    lengthFrames: endFrame,
    masterGains: panGains(0, session.masterDb ?? 0),
    masterEq: defaultTrackEq(),
    tracks: session.tracks.map((t) => ({
      name: t.name,
      gains: panGains(t.pan, t.volumeDb),
      mute: t.mute,
      solo: t.solo,
      armed: t.armed,
      locked: false,
      eq: { ...(t.eq ?? defaultTrackEq()) },
    })),
    waves,
    blocks,
    groupHues: Object.fromEntries(
      [...new Set(blocks.map((b) => b.group).filter((g) => g > 0))].map((g) => [g, groupHue(session, g)]),
    ),
    tempo: clampTempo(session.tempo ?? NEW_SESSION_TEMPO),
    metronome: clampMetronome(session.metronome ?? DEFAULT_METRONOME),
  }
}
