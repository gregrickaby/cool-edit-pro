// The multitrack session saved in the browser: its tracks and blocks as one record, and each source its blocks read as
// its own record, so an autosave writes only the sources that are new since the last one. A long source's audio is in
// chunks that its record names.

import type { Channels } from '../domain/audio.ts'
import {
  DEFAULT_RECORD_INPUT,
  MAX_GROUPS,
  MAX_TRACK_FX,
  MAX_TRACKS,
  type MultitrackSession,
  type RecordInput,
  type Track,
  type TrackFx,
  type WaveBlock,
} from '../domain/multitrack.ts'
import {
  CHUNK_LIMITS,
  chunkRef,
  cutChunks,
  discardChunks,
  putChunks,
  readChunks,
  saveWay,
  type ChunkLimits,
} from './chunks.ts'
import { parseMetronome } from '../domain/metronome.ts'
import { checkPreset } from '../domain/presets.ts'
import { parseTempo } from '../domain/tempo.ts'
import type { TrackEq } from '../domain/track-eq.ts'
import { MAX_NOTES, MAX_SESSION_NAME, type Multitrack, type MultitrackState } from './multitrack.ts'
import type { ChunkRef, MultitrackBackend } from './ports.ts'

const KEY = 'current'
const VERSION = 1

/** The session as stored: the tracks and blocks, the sources' ids and names, the cursor and the current track. */
export interface StoredSession {
  version: number
  session: MultitrackSession
  sources: { id: string; name: string }[]
  cursor: number
  currentTrack: number
}

/** A source as stored: its name, and its channels at the session's rate or, when long, where their chunks are. */
export type StoredSource = { name: string; data: Channels } | { name: string; chunks: ChunkRef }

/** A source the backend holds: what it was saved from, and the generation of its chunks, 0 without any. */
interface Held {
  name: string
  data: Channels
  generation: number
}

const generationOf = (s: StoredSource | undefined) => (s && 'chunks' in s ? s.chunks.generation : 0)

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoints = (v: unknown) =>
  Array.isArray(v) && v.every((p) => isObject(p) && finite(p.frame) && finite(p.y) && p.y >= 0 && p.y <= 1)

function isBlock(v: unknown): v is WaveBlock {
  return (
    isObject(v) &&
    typeof v.source === 'string' &&
    isCount(v.start) &&
    isCount(v.offset) &&
    isCount(v.length) &&
    v.length > 0 &&
    finite(v.volumeDb) &&
    finite(v.pan) &&
    finite(v.hue) &&
    (v.group === undefined || (isCount(v.group) && v.group >= 1 && v.group <= MAX_GROUPS)) &&
    typeof v.mute === 'boolean' &&
    typeof v.locked === 'boolean' &&
    (v.playOnly === undefined || typeof v.playOnly === 'boolean') &&
    typeof v.volumeSplines === 'boolean' &&
    typeof v.panSplines === 'boolean' &&
    isPoints(v.volumeEnvelope) &&
    isPoints(v.panEnvelope)
  )
}

function isGroupHues(v: unknown): v is Record<number, number> {
  return (
    isObject(v) &&
    Object.entries(v).every(([k, h]) => isCount(Number(k)) && Number(k) >= 1 && Number(k) <= MAX_GROUPS && isHue(h))
  )
}

const isHue = (v: unknown): v is number => finite(v) && v >= 0 && v <= 255

function isRecordInput(v: unknown): v is RecordInput {
  return isObject(v) && ['left', 'right', 'stereo'].includes(v.channel as string) && (v.bits === 16 || v.bits === 32)
}

const EQ_NUMBERS = ['lowHz', 'lowGainDb', 'lowQ', 'midHz', 'midGainDb', 'midQ', 'highHz', 'highGainDb', 'highQ']

function isTrackEq(v: unknown): v is TrackEq {
  return (
    isObject(v) &&
    EQ_NUMBERS.every((k) => finite(v[k])) &&
    typeof v.lowBand === 'boolean' &&
    typeof v.highBand === 'boolean'
  )
}

/** A rack entry whose step passes the preset reader's checks. */
function isTrackFx(v: unknown): v is TrackFx {
  if (!isObject(v) || typeof v.name !== 'string' || !isObject(v.step)) return false
  try {
    checkPreset({ ...v.step, name: v.name })
    return true
  } catch {
    return false
  }
}

function isTrack(v: unknown): v is Track {
  return (
    isObject(v) &&
    typeof v.name === 'string' &&
    finite(v.volumeDb) &&
    finite(v.pan) &&
    typeof v.mute === 'boolean' &&
    typeof v.solo === 'boolean' &&
    typeof v.armed === 'boolean' &&
    (v.input === undefined || isRecordInput(v.input)) &&
    (v.eq === undefined || isTrackEq(v.eq)) &&
    (v.fx === undefined || (Array.isArray(v.fx) && v.fx.length <= MAX_TRACK_FX && v.fx.every(isTrackFx))) &&
    Array.isArray(v.blocks) &&
    v.blocks.every(isBlock)
  )
}

/** Whether a stored value is a session this version can load. */
function isStoredSession(v: unknown): v is StoredSession {
  if (!isObject(v) || v.version !== VERSION || !isCount(v.cursor) || !isCount(v.currentTrack)) return false
  const s = v.session
  if (!isObject(s) || !isCount(s.sampleRate) || ![8, 16, 32].includes(s.bits as number)) return false
  if (!Array.isArray(s.tracks) || s.tracks.length !== MAX_TRACKS || !s.tracks.every(isTrack)) return false
  if (s.masterDb !== undefined && !finite(s.masterDb)) return false
  if (s.tempo !== undefined && parseTempo(s.tempo) === null) return false
  if (s.groupHues !== undefined && !isGroupHues(s.groupHues)) return false
  if (s.metronome !== undefined && parseMetronome(s.metronome) === null) return false
  if (s.smpteStartMs !== undefined && !finite(s.smpteStartMs)) return false
  if (s.key !== undefined && !(Number.isInteger(s.key) && (s.key as number) >= 1 && (s.key as number) <= 12))
    return false
  if (s.notes !== undefined && (typeof s.notes !== 'string' || s.notes.length > MAX_NOTES)) return false
  if (s.name !== undefined && (typeof s.name !== 'string' || s.name.length > MAX_SESSION_NAME)) return false
  return (
    v.currentTrack < MAX_TRACKS &&
    Array.isArray(v.sources) &&
    v.sources.every((x) => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string')
  )
}

export class MultitrackStore {
  #b: MultitrackBackend
  /** The sources the backend holds, by id, as far as this store has saved or loaded them. */
  #saved = new Map<string, Held>()
  #limits: ChunkLimits

  constructor(backend: MultitrackBackend, limits: ChunkLimits = CHUNK_LIMITS) {
    this.#b = backend
    this.#limits = limits
  }

  /**
   * Saves the session, writing only the sources not saved yet, or whose id now holds other audio, and deleting those
   * no block reads any more. Edits made while a source is written are saved too, as far as the sources they need.
   */
  async save(m: Multitrack): Promise<void> {
    const usedNow = () => new Set(m.session.tracks.flatMap((t) => t.blocks.map((b) => b.source)))
    let used: Set<string>
    let sources: MultitrackState['sources']
    for (;;) {
      used = usedNow()
      sources = m.sources().filter((s) => used.has(s.id))
      const unsaved = sources.find((s) => {
        const held = this.#saved.get(s.id)
        return held?.data !== s.data || held.name !== s.name
      })
      if (!unsaved) break
      await this.#putSource(unsaved)
    }
    // No await between the check above and the put, so the record never names a source that isn't saved.
    const stored: StoredSession = {
      version: VERSION,
      session: m.session,
      sources: sources.map((s) => ({ id: s.id, name: s.name })),
      cursor: m.cursor,
      currentTrack: m.currentTrack,
    }
    await this.#b.sessions.put(KEY, stored)
    for (const id of this.#saved.keys()) {
      if (used.has(id)) continue
      await this.#b.sources.delete(id)
      this.#saved.delete(id)
    }
  }

  async #putSource({ id, name, data }: MultitrackState['sources'][number]): Promise<void> {
    const way = saveWay(data, this.#limits)
    let generation = 0
    if (way === 'record') await this.#b.sources.put(id, { name, data })
    else {
      // The stored record may be another store's, from before this one loaded or saved the id.
      const old = this.#saved.get(id)?.generation ?? generationOf(await this.#b.sources.get(id))
      generation = old + 1
      const { chunkFrames } = this.#limits
      const record = { name, chunks: chunkRef(data, generation, chunkFrames) }
      if (way === 'one-write') await this.#b.sources.put(id, record, cutChunks(data, chunkFrames))
      else {
        try {
          // An interrupted save may have left chunks.
          await this.#b.sources.clearChunks(id, old)
          await putChunks(this.#b.sources, id, generation, data, chunkFrames)
          await this.#b.sources.put(id, record)
        } catch (e) {
          await discardChunks(this.#b.sources, id, old)
          throw e
        }
      }
    }
    this.#saved.set(id, { name, data, generation })
  }

  /**
   * Loads the saved session into `m`. A block whose source is missing is dropped. Returns false, leaving `m` alone,
   * when nothing is saved or the record isn't a session.
   */
  async load(m: Multitrack): Promise<boolean> {
    const stored = await this.#b.sessions.get(KEY)
    if (!isStoredSession(stored)) return false
    const sources: MultitrackState['sources'] = []
    for (const { id } of stored.sources) {
      const s = await this.#b.sources.get(id)
      if (!s) continue
      const data = 'chunks' in s ? await readChunks(this.#b.sources, id, s.chunks) : s.data
      if (!data) continue
      // The record's name goes with its audio. A save cut off before the session record leaves that one behind.
      sources.push({ id, name: s.name, data })
      this.#saved.set(id, { name: s.name, data, generation: generationOf(s) })
    }
    const have = new Set(sources.map((s) => s.id))
    for (const t of stored.session.tracks) {
      t.blocks = t.blocks.filter((b) => have.has(b.source))
      // Blocks saved before Lock for Play Only load with it off.
      for (const b of t.blocks) b.playOnly = b.playOnly === true
      // Sessions saved before tracks had an input record in stereo at 32 bits.
      t.input = isRecordInput(t.input) ? { channel: t.input.channel, bits: t.input.bits } : { ...DEFAULT_RECORD_INPUT }
    }
    m.restore({ session: stored.session, sources, cursor: stored.cursor, currentTrack: stored.currentTrack })
    return true
  }
}
