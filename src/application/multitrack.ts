// The open multitrack session in memory: its tracks and blocks, the sources they read at the session's rate, the
// current track, the cursor and the selected blocks.

import type { AbortSignalLike, MixRunner } from './ports.ts'
import type { Audio, Bits, Channels } from '../domain/audio.ts'
import { freeWavName, safeFileName } from '../domain/file-name.ts'
import { readSes, sesToSession, sessionToSes, writeSes } from '../domain/ses.ts'
import {
  MAX_TRACKS,
  MAX_TRACK_FX,
  MAX_TRACK_NAME,
  applyGroupPlan,
  blockEdges,
  conformSource,
  conformedLength,
  createBlock,
  emptyTrack,
  createSession,
  freeTrack,
  mixSession,
  moveBlock,
  planGroup,
  renderTrackDry,
  sessionFrames,
  snapFrame,
  reframeBlock,
  splitBlock,
  canJoinBlocks,
  joinBlocks,
  takeForInput,
  withGroupMates,
  type BlockRef,
  type EnvelopePoint,
  type MultitrackSession,
  type RecordInput,
  type Track,
  type TrackFx,
  type WaveBlock,
} from '../domain/multitrack.ts'
import { crossfadeEnvelopes, type CrossfadeKind } from '../domain/multitrack-crossfade.ts'
import type { EffectStep } from '../domain/settings.ts'
import {
  DEFAULT_METRONOME,
  clampMetronome,
  renderMetronome,
  sameMetronome,
  type Metronome,
} from '../domain/metronome.ts'
import { NEW_SESSION_TEMPO, clampTempo, type Tempo } from '../domain/tempo.ts'
import { defaultTrackEq, holdTrackEq, type TrackEq } from '../domain/track-eq.ts'

/** Which of a block's envelopes an edit changes. */
export type EnvelopeKind = 'volume' | 'pan'

interface EnvelopeUndo {
  block: WaveBlock
  kind: EnvelopeKind
  points: EnvelopePoint[]
}

/** What a block edit changed, so Undo takes back only that and leaves later moves and property changes alone. */
interface BlocksUndo {
  /** The blocks the edit made. */
  added: Set<WaveBlock>
  /** The blocks the edit took off, with the track and place each was in, in list order. */
  removed: { track: number; index: number; block: WaveBlock }[]
  /** The Mute, Lock in Time, Lock for Play Only and group values the edit changed, as they were. */
  flags: { block: WaveBlock; mute: boolean; locked: boolean; playOnly: boolean; group: number | undefined }[]
  /** The sources the edit made, which Undo drops with their blocks. */
  sources?: string[]
}

const hold = (min: number, max: number) => (x: number) => Math.min(max, Math.max(min, x))
const ok = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x)

const envelopeKey = (kind: EnvelopeKind) => (kind === 'volume' ? 'volumeEnvelope' : 'panEnvelope')

/** The track fields Track Info sets. */
export type TrackProps = Partial<Pick<Track, 'name' | 'volumeDb' | 'pan' | 'mute' | 'solo' | 'armed'>>

/** The block fields Wave Block Properties sets. */
export type BlockProps = Partial<Pick<WaveBlock, 'volumeDb' | 'pan' | 'hue' | 'mute' | 'locked' | 'playOnly' | 'start'>>

/** A source file the session's blocks read, at the session's rate. */
export interface MultitrackSource {
  id: string
  name: string
  data: Channels
}

/** What a saved session holds. */
export interface MultitrackState {
  session: MultitrackSession
  sources: MultitrackSource[]
  cursor: number
  currentTrack: number
}

/** Which snap targets a drag finds: other blocks' edges, and the time ruler's major (coarse) or minor (fine) ticks. */
export interface Snapping {
  blocks: boolean
  rulerCoarse: boolean
  rulerFine: boolean
}

/** The ruler ticks near a frame, as the view draws them. */
export type RulerTargets = (frame: number) => readonly number[]

/** The longest Notes text a session keeps. */
export const MAX_NOTES = 10000
/** The longest session name kept, a common file system limit on a file name. */
export const MAX_SESSION_NAME = 255

export class Multitrack {
  readonly session: MultitrackSession
  /** The track the controls and inserts act on, 0-based. */
  currentTrack = 0
  /** The session frame inserts go to. */
  cursor = 0
  /** The time selection, start before end, or null. Play plays it, and a recording punches in over it. */
  range: { start: number; end: number } | null = null
  selected: WaveBlock[] = []
  /** What drags snap to. Not saved with the session. */
  readonly snapping: Snapping = { blocks: true, rulerCoarse: false, rulerFine: false }
  readonly #sources = new Map<string, { name: string; data: Channels }>()
  readonly #undo: (EnvelopeUndo | BlocksUndo)[] = []
  #pending: EnvelopeUndo | null = null
  /** Each track's rack output, with the key of what it was rendered from. */
  readonly #wet = new Map<Track, { key: string; data: Channels }>()

  constructor(sampleRate = 48000, bits: Bits = 32) {
    this.session = createSession(sampleRate, bits, MAX_TRACKS)
  }

  /** A source's channels at the session's rate, or undefined when it was never inserted. */
  sourceChannels(id: string): Channels | undefined {
    return this.#sources.get(id)?.data
  }

  /** The session mixed to stereo over `frames` frames from `start`, with the tracks and blocks as they are now. */
  mix(start: number, frames: number): [Float32Array, Float32Array] {
    const sources = new Map<string, Channels>()
    for (const [id, s] of this.#sources) sources.set(id, s.data)
    const out = mixSession(this.session, sources, start, frames, this.#wetTracks())
    // The click track plays with the live mix only: a mixdown or a bounce leaves it out.
    const m = this.session.metronome
    if (m?.enabled) {
      const clicks = renderMetronome(m, this.tempo, this.session.sampleRate, start, frames)
      for (const channel of out) for (let i = 0; i < clicks.length; i++) channel[i] += clicks[i]
    }
    return out
  }

  /** The source channels by id, as the mixer reads them. */
  #sourceMap(): Map<string, Channels> {
    const sources = new Map<string, Channels>()
    for (const [id, s] of this.#sources) sources.set(id, s.data)
    return sources
  }

  /** What a track's rack output depends on: its blocks, EQ and effects. */
  #fxKey(t: Track): string {
    return JSON.stringify([t.blocks, t.eq ?? null, t.fx ?? null])
  }

  /** The rack output of each track whose render is still current. */
  #wetTracks(): Map<Track, Channels> {
    const wet = new Map<Track, Channels>()
    for (const t of this.session.tracks) {
      const w = this.#wet.get(t)
      if (t.fx?.length && w && w.key === this.#fxKey(t)) wet.set(t, w.data)
    }
    return wet
  }

  /** Sets a track's effects rack, up to 16 effects. A track that isn't there is ignored. */
  setTrackFx(index: number, fx: readonly TrackFx[]): void {
    const t = this.session.tracks[index]
    if (!t) return
    if (fx.length) t.fx = fx.slice(0, MAX_TRACK_FX).map((f) => ({ name: f.name, step: f.step }))
    else delete t.fx
  }

  /** The tracks with a rack and blocks whose rack output isn't rendered, or was rendered before a change. */
  staleFx(): number[] {
    return this.session.tracks.flatMap((t, i) =>
      t.fx?.length && t.blocks.length && this.#wet.get(t)?.key !== this.#fxKey(t) ? [i] : [],
    )
  }

  /**
   * Renders a track through its rack with `run` and keeps the output for the mix. The output is dropped, and false
   * returned, when the track changed while `run` worked.
   */
  async renderFx(
    index: number,
    run: (data: Channels, sampleRate: number, steps: EffectStep[]) => Promise<Channels>,
  ): Promise<boolean> {
    const t = this.session.tracks[index]
    if (!t?.fx?.length) return false
    const key = this.#fxKey(t)
    const dry = renderTrackDry(t, this.session.sampleRate, this.#sourceMap())
    const data = await run(
      dry,
      this.session.sampleRate,
      t.fx.map((f) => f.step),
    )
    if (this.session.tracks[index] !== t || this.#fxKey(t) !== key) return false
    this.#wet.set(t, { key, data })
    return true
  }

  /**
   * Mix Down: the whole session as a 32-bit float file at its rate, stereo or, with `mono`, the mean of left and
   * right. With `selectedOnly`, only the selected blocks play, at their places in the session. Null when there is
   * nothing to mix. With `start` and `frames` it mixes just that range. `run` does the mixing, and `signal` and
   * `onProgress` go to it.
   */
  async mixDown(
    o: { selectedOnly?: boolean; mono?: boolean; start?: number; frames?: number },
    run: MixRunner,
    signal?: AbortSignalLike,
    onProgress?: (fraction: number) => void,
  ): Promise<Audio | null> {
    const session = o.selectedOnly
      ? {
          ...this.session,
          tracks: this.session.tracks.map((t) => ({
            ...t,
            blocks: t.blocks.filter((b) => this.selected.includes(b)),
          })),
        }
      : this.session
    const start = o.start ?? 0
    const frames = o.frames ?? sessionFrames(session) - start
    if (sessionFrames(session) === 0 || frames <= 0) return null
    const wet = o.selectedOnly ? undefined : this.#wetTracks()
    return run({ session, sources: this.#sourceMap(), start, frames, wet, mono: o.mono }, signal, onProgress)
  }

  /** True when a mixdown has a block to play: any block, or with `selectedOnly` a selected one. */
  hasBlocks(selectedOnly = false): boolean {
    return this.session.tracks.some((t) => t.blocks.some((b) => !selectedOnly || this.selected.includes(b)))
  }

  /** The track Mix Down to Empty Track fills: the first with no blocks from the current one on, wrapping, or -1. */
  emptyTrack(): number {
    return emptyTrack(this.session, this.currentTrack)
  }

  /**
   * Mix Down to Empty Track (Bounce), after Cool Edit's: mixes the session, or the selected blocks with
   * `selectedOnly`, stereo or the mean of left and right with `mono`, into a new source and one block on the empty
   * track, which becomes current with the block selected. The mix is the time range when there is one, else from the
   * first mixed block's start to the last one's end, and the block starts at the mix's first frame. The source tracks
   * keep playing. One undo step, which drops the source too. False with nothing to mix or no empty track, and when
   * the session was closed or replaced, or the track got a block, while `run` mixed.
   */
  async bounce(
    o: { selectedOnly?: boolean; mono?: boolean },
    run: MixRunner,
    signal?: AbortSignalLike,
    onProgress?: (fraction: number) => void,
  ): Promise<boolean> {
    const target = this.emptyTrack()
    const blocks = o.selectedOnly ? this.selected : this.session.tracks.flatMap((t) => t.blocks)
    if (target < 0 || blocks.length === 0) return false
    const start = this.range?.start ?? Math.min(...blocks.map((b) => b.start))
    const end = this.range?.end ?? Math.max(...blocks.map((b) => b.start + b.length))
    const track = this.session.tracks[target]
    const mix = await this.mixDown({ ...o, start, frames: end - start }, run, signal, onProgress)
    // Closing or opening a session keeps the session object and gives it new tracks.
    if (!mix || this.session.tracks[target] !== track || track.blocks.length > 0) return false
    let key = 'mixdown'
    for (let n = 2; this.#sources.has(key); n++) key = `mixdown#${n}`
    this.#sources.set(key, { name: 'Mix Down', data: mix.data })
    const b = createBlock(key, start, end - start)
    this.#blockEdit(() => track.blocks.push(b), [key])
    this.currentTrack = target
    this.selected = [b]
    return true
  }

  /** The file name a source was inserted under, which its blocks show. */
  sourceName(id: string): string {
    return this.#sources.get(id)?.name ?? ''
  }

  /** The track a block of `length` frames at `at` goes on, or -1 for an empty one or when none has room. */
  #trackFor(length: number, at: { track: number; cursor: number } = this.position): number {
    return length === 0 ? -1 : freeTrack(this.session, at.track, at.cursor, length)
  }

  /** The current track and cursor, to `insert` at later. */
  get position(): { track: number; cursor: number } {
    return { track: this.currentTrack, cursor: this.cursor }
  }

  /** Whether `insert` has a track for `audio` at `at`, told before it's converted to the session's rate. */
  hasRoomFor(audio: Audio, at = this.position): boolean {
    const frames = audio.data[0]?.length ?? 0
    return this.#trackFor(conformedLength(frames, audio.format.sampleRate, this.session.sampleRate), at) >= 0
  }

  /**
   * Places a copy of the whole of `audio` at the cursor, on the current track or the next one down with room, makes that track
   * current and selects the new block. Each insert keeps its own copy, so a file inserted again after an edit leaves
   * the earlier blocks as they were. Returns null for empty audio or when no track has room. `converted` is `audio`
   * already at the session's rate, which the store takes over without copying. `at` places the block at that track and
   * frame in place of the current ones.
   */
  insert(id: string, name: string, audio: Audio, converted?: Channels, at = this.position): BlockRef | null {
    const conformed = converted ?? conformSource(audio, this.session.sampleRate)
    const data = conformed === audio.data ? conformed.map((c) => c.slice()) : conformed
    const length = data[0]?.length ?? 0
    const track = this.#trackFor(length, at)
    if (track < 0) return null
    let key = id
    for (let n = 2; this.#sources.has(key); n++) key = `${id}#${n}`
    this.#sources.set(key, { name, data })
    const b = createBlock(key, at.cursor, length)
    const blocks = this.session.tracks[track].blocks
    blocks.push(b)
    this.currentTrack = track
    this.selected = [b]
    return { track, index: blocks.length - 1 }
  }

  /** Sets what `track` records, or with `sameForAll` what every track records. */
  setRecordInput(track: number, input: RecordInput, sameForAll = false): void {
    const tracks = sameForAll ? this.session.tracks : [this.session.tracks[track]]
    for (const t of tracks) if (t) t.input = { ...input }
  }

  /** Selects the frames between `a` and `b` in either order, or clears the selection when they are the same. */
  setRange(a: number, b: number): void {
    this.range = a === b ? null : { start: Math.min(a, b), end: Math.max(a, b) }
  }

  /**
   * Places a recorded take at the cursor on every armed track, over any blocks there, as one source the blocks share.
   * With a time range it punches in: the take goes at the range's start, cut to the range's length.
   * Makes the first armed track current and selects the new blocks. One undo step, which drops the take's sources too.
   * Returns [] for an empty take or no armed track.
   */
  record(id: string, name: string, audio: Audio): BlockRef[] {
    const armed = this.session.tracks.flatMap((t, i) => (t.armed ? [i] : []))
    const conformed = conformSource(audio, this.session.sampleRate)
    const cut = this.range ? this.range.end - this.range.start : Infinity
    const data = conformed.map((c) => c.slice(0, cut))
    const length = data[0]?.length ?? 0
    if (length === 0 || armed.length === 0) return []
    const start = this.range?.start ?? this.cursor
    // Tracks that record the same input share one source.
    const keys = new Map<string, string>()
    const sourceFor = (input: RecordInput) => {
      const want = `${input.channel}/${input.bits}`
      const known = keys.get(want)
      if (known) return known
      let key = id
      for (let n = 2; this.#sources.has(key); n++) key = `${id}#${n}`
      this.#sources.set(key, { name, data: takeForInput(data, input) })
      keys.set(want, key)
      return key
    }
    const sources = armed.map((track) => sourceFor(this.session.tracks[track].input))
    const refs: BlockRef[] = []
    this.#blockEdit(() => {
      armed.forEach((track, i) => {
        const { blocks } = this.session.tracks[track]
        blocks.push(createBlock(sources[i], start, length))
        refs.push({ track, index: blocks.length - 1 })
      })
    }, [...keys.values()])
    this.currentTrack = armed[0]
    this.selected = refs.map((r) => this.session.tracks[r.track].blocks[r.index])
    return refs
  }

  /** The index of the last-drawn block on `track` that covers `frame`, or -1. */
  blockAt(track: number, frame: number): number {
    const blocks = this.session.tracks[track]?.blocks ?? []
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (frame >= blocks[i].start && frame < blocks[i].start + blocks[i].length) return i
    }
    return -1
  }

  /**
   * Selects the block at `ref` alone and makes its track current; with `add`, toggles it in the selection. Null
   * clears it. A block in a group takes the whole group with it, in or out of the selection.
   */
  select(ref: BlockRef | null, add = false): void {
    if (!ref) {
      this.selected = []
      return
    }
    const b = this.session.tracks[ref.track].blocks[ref.index]
    this.currentTrack = ref.track
    const unit = withGroupMates(this.session, [b])
    if (!add) this.selected = unit
    else if (this.selected.includes(b)) this.selected = this.selected.filter((s) => !unit.includes(s))
    else this.selected = [...this.selected, ...unit.filter((u) => !this.selected.includes(u))]
  }

  /** Selects `blocks` with the groups they are in; with `add`, keeps what is selected. */
  selectBlocks(blocks: readonly WaveBlock[], add = false): void {
    const next = withGroupMates(this.session, blocks)
    this.selected = add ? [...this.selected.filter((b) => !next.includes(b)), ...next] : next
  }

  /** Turns one snap target on or off. Coarse and fine ruler snapping exclude each other, so turning one on turns the other off. */
  toggleSnap(key: 'blocks' | 'ruler-coarse' | 'ruler-fine'): void {
    const s = this.snapping
    if (key === 'blocks') s.blocks = !s.blocks
    else if (key === 'ruler-coarse') [s.rulerCoarse, s.rulerFine] = [!s.rulerCoarse, false]
    else [s.rulerCoarse, s.rulerFine] = [false, !s.rulerFine]
  }

  /** Sets every snap target at once, as when restoring saved choices. Coarse wins over fine, since they exclude each other. */
  setSnapping(next: Snapping): void {
    const s = this.snapping
    s.blocks = next.blocks
    s.rulerCoarse = next.rulerCoarse
    s.rulerFine = next.rulerCoarse ? false : next.rulerFine
  }

  /** Turns ruler snapping off when it's on, else on as coarse. */
  toggleRulerSnap(): void {
    const s = this.snapping
    const on = !(s.rulerCoarse || s.rulerFine)
    s.rulerCoarse = on
    s.rulerFine = false
  }

  /** The ruler snapping mode that's on, or null. */
  get rulerSnap(): 'coarse' | 'fine' | null {
    return this.snapping.rulerCoarse ? 'coarse' : this.snapping.rulerFine ? 'fine' : null
  }

  /** The frames a snap can land on: the ruler ticks near each of `frames` when ruler snapping is on, then `edges` when Snap to Blocks is. A block edge wins a tie with a tick. */
  #snapTargets(edges: readonly number[], ruler: RulerTargets | undefined, ...frames: number[]): number[] {
    const out: number[] = []
    if (ruler && this.rulerSnap) for (const f of frames) out.push(...ruler(f))
    if (this.snapping.blocks) out.push(...edges)
    return out
  }

  /** Where a click or drag in the tracks lands at `frame`: snapped to block edges and ruler ticks within `tolerance` frames. */
  snapCursor(frame: number, tolerance: number, ruler?: RulerTargets): number {
    const targets = this.#snapTargets(blockEdges(this.session), ruler, frame)
    return Math.max(0, snapFrame(frame, targets, tolerance))
  }

  /**
   * Moves the block at `ref` to `toTrack` (held to the session's tracks) at `toStart`, with its start or end snapped to
   * another block's edge or a ruler tick within `tolerance` frames, as the snapping says, and makes that track current.
   * The block's group moves with it by the same frames and tracks, held to frame 0 and the first and last track, and
   * the group's own edges aren't snap targets. Returns where the block now is.
   */
  move(ref: BlockRef, toTrack: number, toStart: number, tolerance: number, ruler?: RulerTargets): BlockRef {
    const b = this.session.tracks[ref.track].blocks[ref.index]
    const mates = withGroupMates(this.session, [b]).filter((m) => m !== b)
    const start = Math.round(toStart)
    const targets = this.#snapTargets(blockEdges(this.session, ref, new Set(mates)), ruler, start, start + b.length)
    const near = (frame: number) => targets.reduce((d, e) => Math.min(d, Math.abs(e - frame)), Infinity)
    const startOff = near(start)
    const endOff = near(start + b.length)
    let snapped = start
    if (startOff <= tolerance && startOff <= endOff) snapped = snapFrame(start, targets, tolerance)
    else if (endOff <= tolerance) snapped = snapFrame(start + b.length, targets, tolerance) - b.length
    const group = [b, ...mates]
    const rows = group.map((m) => this.#locate(m).track)
    const last = this.session.tracks.length - 1
    const shift = Math.min(last - Math.max(...rows), Math.max(-Math.min(...rows), toTrack - ref.track))
    const slide = b.locked ? 0 : snapped - b.start
    const delta = Math.max(slide, -Math.min(...group.filter((m) => !m.locked).map((m) => m.start)))
    this.currentTrack = ref.track + shift
    for (const m of [...mates, b]) {
      const at = this.#locate(m)
      const moved = moveBlock(this.session, at.track, at.index, at.track + shift, m.start + delta)
      if (m === b) return moved
    }
    throw new Error('The block is not in the session')
  }

  /** Where `block` is in the session. */
  #locate(block: WaveBlock): BlockRef {
    for (let track = 0; track < this.session.tracks.length; track++) {
      const index = this.session.tracks[track].blocks.indexOf(block)
      if (index >= 0) return { track, index }
    }
    throw new Error('The block is not in the session')
  }

  /**
   * Sets a track's properties from the Track Info dialog: the name cut to 31 characters, volume held to -200..20 dB and pan to -100..100. Values that
   * aren't finite are ignored, as is a track that isn't there.
   */
  setTrackProps(index: number, p: TrackProps): void {
    const t = this.session.tracks[index]
    if (!t) return
    if (p.name !== undefined) t.name = p.name.slice(0, MAX_TRACK_NAME)
    if (p.mute !== undefined) t.mute = p.mute
    if (p.solo !== undefined) t.solo = p.solo
    if (p.armed !== undefined) t.armed = p.armed
    if (ok(p.volumeDb)) t.volumeDb = Math.min(20, Math.max(-200, p.volumeDb))
    if (ok(p.pan)) t.pan = Math.min(100, Math.max(-100, p.pan))
  }

  /** Solo Current Track Only: solos track `index` and clears every other track's solo. */
  soloOnly(index: number): void {
    if (!this.session.tracks[index]) return
    this.session.tracks.forEach((t, i) => (t.solo = i === index))
  }

  /** True when track `index` is the only soloed track. */
  onlySoloed(index: number): boolean {
    return this.session.tracks.every((t, i) => t.solo === (i === index))
  }

  /** Sets the master volume, held to -200..20 dB. A value that isn't finite is ignored. */
  setMasterDb(db: number): void {
    if (ok(db)) this.session.masterDb = hold(-200, 20)(db)
  }

  /** The session's tempo: its own, or a new session's when none was set. */
  get tempo(): Tempo {
    return this.session.tempo ?? NEW_SESSION_TEMPO
  }

  /** Sets the session's tempo, held to Edit Tempo's limits. Not undoable, as a master volume change isn't. */
  setTempo(tempo: Tempo): void {
    this.session.tempo = clampTempo(tempo)
  }

  /** The session's metronome: its own, or a new session's when none was set. */
  get metronome(): Metronome {
    return this.session.metronome ?? DEFAULT_METRONOME
  }

  /** Sets the metronome, with every field held to its limits. Not undoable, as a tempo change isn't. */
  setMetronome(metronome: Metronome): void {
    const m = clampMetronome(metronome)
    if (sameMetronome(m, DEFAULT_METRONOME)) delete this.session.metronome
    else this.session.metronome = m
  }

  /** The General tab's SMPTE Start Time Offset in ms. */
  get smpteStartMs(): number {
    return this.session.smpteStartMs ?? 0
  }

  /** Sets the SMPTE Start Time Offset. A value that isn't finite is ignored. */
  setSmpteStartMs(ms: number): void {
    if (!Number.isFinite(ms)) return
    if (ms === 0) delete this.session.smpteStartMs
    else this.session.smpteStartMs = ms
  }

  /** The session key, 1 (C) to 12 (B), or 0 for none. */
  get key(): number {
    return this.session.key ?? 0
  }

  /** Sets the session key: 0 for none, else 1 to 12. Anything else is ignored. */
  setKey(key: number): void {
    if (!Number.isInteger(key) || key < 0 || key > 12) return
    if (key === 0) delete this.session.key
    else this.session.key = key
  }

  /** The Notes tab's text. */
  get notes(): string {
    return this.session.notes ?? ''
  }

  /** Sets the notes, cut to `MAX_NOTES` characters. */
  setNotes(text: string): void {
    const t = String(text).slice(0, MAX_NOTES)
    if (t === '') delete this.session.notes
    else this.session.notes = t
  }

  /** The `.ses` file name the session was last opened from or saved as, or undefined while untitled. */
  get sessionName(): string | undefined {
    return this.session.name
  }

  /** Sets the session's file name, its stem cut so it fits `MAX_SESSION_NAME` with its `.ses`. Empty makes it untitled. */
  setSessionName(name: string): void {
    const full = String(name)
    const n = full.length > MAX_SESSION_NAME ? full.slice(0, MAX_SESSION_NAME - 4) + full.slice(-4) : full
    if (n === '') delete this.session.name
    else this.session.name = n
  }

  /** The Mixing tab's Pre-Mixing bit depth, 16 or 32. Cool Edit saves its pre-mix files at this depth. */
  setPreMixBits(bits: 16 | 32): void {
    if (bits === 16 || bits === 32) this.session.bits = bits
  }

  /** A track's equalizer: its own, or the flat default when it has none. */
  trackEq(index: number): TrackEq {
    return this.session.tracks[index]?.eq ?? defaultTrackEq()
  }

  /**
   * Merges `p` into a track's equalizer: gains held to -32..32 dB, frequencies to 20 Hz..0.49 times the rate and Q
   * to 0.01..100. Values that aren't finite are ignored, as is a track that isn't there.
   */
  setTrackEq(index: number, p: Partial<TrackEq>): void {
    const t = this.session.tracks[index]
    if (!t) return
    const eq = { ...this.trackEq(index) }
    const numbers = [
      'lowGainDb',
      'midGainDb',
      'highGainDb',
      'lowHz',
      'midHz',
      'highHz',
      'lowQ',
      'midQ',
      'highQ',
    ] as const
    for (const key of numbers) {
      const v = p[key]
      if (ok(v)) eq[key] = v
    }
    if (p.lowBand !== undefined) eq.lowBand = p.lowBand
    if (p.highBand !== undefined) eq.highBand = p.highBand
    t.eq = holdTrackEq(eq, this.session.sampleRate)
  }

  /**
   * Sets a block's properties from the Wave Block Properties dialog: volume held to -200..20 dB, pan to -100..100, hue to 0..255, and the
   * start to frame 0 or later, unless the block is locked in time. Values that aren't finite are ignored.
   */
  setBlockProps(block: WaveBlock, p: BlockProps): void {
    if (p.locked !== undefined) block.locked = p.locked
    if (p.mute !== undefined) block.mute = p.mute
    if (p.playOnly !== undefined) block.playOnly = p.playOnly
    if (ok(p.volumeDb)) block.volumeDb = Math.min(20, Math.max(-200, p.volumeDb))
    if (ok(p.pan)) block.pan = Math.min(100, Math.max(-100, p.pan))
    if (ok(p.hue)) block.hue = Math.min(255, Math.max(0, Math.round(p.hue)))
    if (ok(p.start) && !block.locked) block.start = Math.max(0, Math.round(p.start))
  }

  /**
   * Starts one undoable envelope edit, such as a drag: the block's points now are what undo puts back. Ends the edit
   * before it.
   */
  beginEnvelopeEdit(block: WaveBlock, kind: EnvelopeKind): void {
    this.endEnvelopeEdit()
    this.#pending = { block, kind, points: block[envelopeKey(kind)] }
  }

  /** Sets a block's envelope, as part of the edit `beginEnvelopeEdit` started. */
  setEnvelope(block: WaveBlock, kind: EnvelopeKind, points: EnvelopePoint[]): void {
    block[envelopeKey(kind)] = points
  }

  /** Ends the current envelope edit, keeping it as an undo step when it changed the points. */
  endEnvelopeEdit(): void {
    const p = this.#pending
    this.#pending = null
    if (p && p.block[envelopeKey(p.kind)] !== p.points) this.#undo.push(p)
  }

  get canUndo(): boolean {
    return (
      this.#undo.length > 0 ||
      (this.#pending !== null && this.#pending.block[envelopeKey(this.#pending.kind)] !== this.#pending.points)
    )
  }

  /** The sources the session's blocks read, with the names they were inserted under. */
  sources(): MultitrackSource[] {
    return [...this.#sources].map(([id, s]) => ({ id, name: s.name, data: s.data }))
  }

  /**
   * Puts in a saved session's tracks, blocks and sources in place of the open one's, with its cursor and current
   * track. Clears the selection and undo.
   */
  restore(state: MultitrackState): void {
    this.session.sampleRate = state.session.sampleRate
    this.session.bits = state.session.bits
    this.session.tracks = state.session.tracks
    delete this.session.masterDb
    if (state.session.masterDb !== undefined) this.session.masterDb = state.session.masterDb
    delete this.session.tempo
    if (state.session.tempo) this.session.tempo = { ...state.session.tempo }
    delete this.session.groupHues
    if (state.session.groupHues) this.session.groupHues = { ...state.session.groupHues }
    delete this.session.metronome
    if (state.session.metronome) this.session.metronome = { ...state.session.metronome }
    delete this.session.smpteStartMs
    if (state.session.smpteStartMs !== undefined) this.session.smpteStartMs = state.session.smpteStartMs
    delete this.session.key
    if (state.session.key !== undefined) this.session.key = state.session.key
    delete this.session.notes
    if (state.session.notes !== undefined) this.session.notes = state.session.notes
    delete this.session.name
    if (state.session.name !== undefined) this.session.name = state.session.name
    this.#sources.clear()
    for (const s of state.sources) this.#sources.set(s.id, { name: s.name, data: s.data })
    this.cursor = state.cursor
    this.currentTrack = state.currentTrack
    this.#reset()
  }

  /**
   * Open Session: puts in the tracks and blocks of a `.ses` file, with the waves it names matched by file name, case
   * aside, and resampled to its rate. A wave not among `waves` becomes a source with no channels, named with
   * "(missing)", so its blocks keep their place and play silence. Returns the missing waves' names. Throws when the
   * file isn't a session.
   */
  openSession(
    ses: Uint8Array,
    waves: readonly { name: string; audio: Audio; id?: string }[],
    newId: () => string,
  ): string[] {
    const file = readSes(ses)
    const byName = new Map(waves.map((w) => [w.name.toLowerCase(), w]))
    const taken = new Set<string>()
    const ids = file.waves.map((w) => {
      const id = byName.get(w.name.toLowerCase())?.id
      const key = id && !taken.has(id) ? id : newId()
      taken.add(key)
      return key
    })
    const session = sesToSession(file, (i) => ids[i])
    const padded = createSession(session.sampleRate, session.bits, MAX_TRACKS).tracks
    session.tracks.forEach((t, i) => (padded[i] = t))
    const sources: MultitrackSource[] = []
    const missing: string[] = []
    file.waves.forEach((w, i) => {
      const audio = byName.get(w.name.toLowerCase())?.audio
      if (!audio) missing.push(w.name)
      const data = audio ? conformSource(audio, session.sampleRate).map((c) => c.slice()) : []
      sources.push({ id: ids[i], name: audio ? w.name : `${w.name} (missing)`, data })
    })
    this.restore({ session: { ...session, tracks: padded }, sources, cursor: 0, currentTrack: 0 })
    return missing
  }

  /**
   * Save Session As: the session as a `.ses` file, and each wave its blocks read as a file to save beside it, named
   * after its source with `.wav` added and a number where two names would match. Missing waves aren't saved, but the
   * session still names them. `alreadyTaken` lists names to avoid, such as files that stay in the folder.
   */
  saveSession(alreadyTaken: Iterable<string> = []): { ses: Uint8Array; waves: { name: string; audio: Audio }[] } {
    const waves: { name: string; audio: Audio }[] = []
    const taken = new Set<string>([...alreadyTaken].map((n) => n.toLowerCase()))
    const file = sessionToSes(this.session, (id) => {
      const s = this.#sources.get(id)
      const base = safeFileName((s?.name ?? id).replace(/ \(missing\)$/, '').replace(/\.wav$/i, ''))
      const name = freeWavName(base, taken)
      taken.add(name.toLowerCase())
      const data = s?.data ?? []
      const frames = data[0]?.length ?? this.#extent(id)
      if (data.length > 0) {
        const format = { sampleRate: this.session.sampleRate, bits: 32 as const, channels: data.length as 1 | 2 }
        waves.push({ name, audio: { format, data } })
      }
      return { path: name, frames }
    })
    return { ses: writeSes(file), waves }
  }

  /** The frames of a source the session's blocks reach. */
  #extent(id: string): number {
    let end = 0
    for (const t of this.session.tracks)
      for (const b of t.blocks) if (b.source === id) end = Math.max(end, b.offset + b.length)
    return end
  }

  /** Close Session: empty tracks at the same rate, no sources, the cursor at 0, and no selection or undo. */
  close(): void {
    this.session.tracks = createSession(this.session.sampleRate, this.session.bits, MAX_TRACKS).tracks
    delete this.session.masterDb
    delete this.session.tempo
    delete this.session.metronome
    delete this.session.smpteStartMs
    delete this.session.key
    delete this.session.notes
    delete this.session.name
    delete this.session.groupHues
    this.#sources.clear()
    this.cursor = 0
    this.currentTrack = 0
    this.#reset()
  }

  #reset() {
    this.#wet.clear()
    this.selected = []
    this.range = null
    this.#undo.length = 0
    this.#pending = null
  }

  /** Puts back what the last envelope or block edit changed. Returns false when there is nothing to undo. */
  undo(): boolean {
    this.endEnvelopeEdit()
    const u = this.#undo.pop()
    if (!u) return false
    if ('added' in u) {
      for (const t of this.session.tracks) t.blocks = t.blocks.filter((b) => !u.added.has(b))
      for (const r of u.removed) this.session.tracks[r.track].blocks.splice(r.index, 0, r.block)
      for (const f of u.flags) {
        f.block.mute = f.mute
        f.block.locked = f.locked
        f.block.playOnly = f.playOnly
        if (f.group === undefined) delete f.block.group
        else f.block.group = f.group
      }
      for (const id of u.sources ?? []) this.#sources.delete(id)
      this.selected = []
    } else u.block[envelopeKey(u.kind)] = u.points
    return true
  }

  /** Runs a block edit as one undo step, which holds the blocks it added and removed and the flags it changed. */
  #blockEdit(edit: () => void, sources: string[] = []): void {
    this.endEnvelopeEdit()
    const before = this.session.tracks.map((t) => [...t.blocks])
    const flags = before.flat().map((block) => ({
      block,
      mute: block.mute,
      locked: block.locked,
      playOnly: block.playOnly,
      group: block.group,
    }))
    edit()
    const was = new Set(before.flat())
    const now = new Set(this.session.tracks.flatMap((t) => t.blocks))
    this.#undo.push({
      added: new Set([...now].filter((b) => !was.has(b))),
      removed: before.flatMap((blocks, track) =>
        blocks.flatMap((block, index) => (now.has(block) ? [] : [{ track, index, block }])),
      ),
      flags: flags.filter(
        (f) =>
          f.block.mute !== f.mute ||
          f.block.locked !== f.locked ||
          f.block.playOnly !== f.playOnly ||
          f.block.group !== f.group,
      ),
      sources,
    })
  }

  /** Replaces each selected block with what `edit` gives for it, in place, and selects the results. */
  #replaceSelected(edit: (b: WaveBlock) => WaveBlock[]): void {
    const next: WaveBlock[] = []
    for (const t of this.session.tracks) {
      t.blocks = t.blocks.flatMap((b) => {
        if (!this.selected.includes(b)) return [b]
        const out = edit(b)
        next.push(...out)
        return out
      })
    }
    this.selected = next
  }

  /** Mute Blocks: mutes the selected blocks, or unmutes them when all are muted. False with none selected. */
  muteBlocks(): boolean {
    return this.#flag('mute')
  }

  /** Lock in Time: locks the selected blocks, or unlocks them when all are locked. False with none selected. */
  lockBlocks(): boolean {
    return this.#flag('locked')
  }

  /** Lock for Play Only: sets the flag on the selected blocks, or clears it when all have it. False with none selected. */
  lockPlayOnly(): boolean {
    return this.#flag('playOnly')
  }

  #flag(key: 'mute' | 'locked' | 'playOnly'): boolean {
    if (this.selected.length === 0) return false
    this.#blockEdit(() => {
      const on = !this.selected.every((b) => b[key])
      for (const b of this.selected) b[key] = on
    })
    return true
  }

  /**
   * Group Blocks, as in Cool Edit: with two or more blocks selected, puts them in a new group, which
   * dissolves any group they were in, or with blocks that all share one group, ungroups them. A group selects and
   * moves as one. One undo step. False with fewer than two blocks selected, or when all 63 groups are in use.
   */
  groupBlocks(): boolean {
    const plan = planGroup(this.session, this.selected)
    if (!plan) return false
    this.#blockEdit(() => applyGroupPlan(this.session, this.selected, plan))
    return true
  }

  /** Remove Blocks: takes the selected blocks off their tracks. False with none selected. */
  removeBlocks(): boolean {
    if (this.selected.length === 0) return false
    this.#blockEdit(() => this.#replaceSelected(() => []))
    return true
  }

  /** The parts of `b` cut at each of the session frames `at` that falls inside it. */
  #cut(b: WaveBlock, at: readonly number[]): WaveBlock[] {
    let parts = [b]
    for (const frame of at) {
      parts = parts.flatMap((p) => splitBlock(p, frame - p.start) ?? [p])
    }
    return parts
  }

  /**
   * Split: cuts the selected blocks at the cursor, or with a time range at its start and end, and selects the
   * parts. False when no selected block holds a cut.
   */
  splitBlocks(): boolean {
    const at = this.range ? [this.range.start, this.range.end] : [this.cursor]
    const inside = (b: WaveBlock) => at.some((f) => f > b.start && f < b.start + b.length)
    if (!this.selected.some(inside)) return false
    this.#blockEdit(() => this.#replaceSelected((b) => this.#cut(b, at)))
    return true
  }

  /**
   * Merge/Rejoin Split: joins the one selected block with the blocks on its track that end where it starts or start
   * where it ends, when they read the same source at the same alignment, as Cool Edit does. Sources here are private
   * copies, so Cool Edit's 30 ms crossfade of identical audio is the identity. False unless exactly one block is
   * selected and a neighbour joins.
   */
  mergeSplit(): boolean {
    const [b] = this.selected
    if (this.selected.length !== 1) return false
    const blocks = this.session.tracks.find((t) => t.blocks.includes(b))?.blocks
    if (!blocks) return false
    const left = blocks.find((o) => o !== b && canJoinBlocks(o, b))
    const right = blocks.find((o) => o !== b && canJoinBlocks(b, o))
    if (!left && !right) return false
    this.#blockEdit(() => {
      let merged = b
      if (left) merged = joinBlocks(left, merged)!
      if (right) merged = joinBlocks(merged, right)!
      const track = this.session.tracks.find((t) => t.blocks.includes(b))!
      const at = track.blocks.indexOf(left ?? b)
      track.blocks = track.blocks.filter((o) => o !== b && o !== left && o !== right)
      track.blocks.splice(at, 0, merged)
      this.selected = [merged]
    })
    return true
  }

  /**
   * Trim keeps only the part of each selected block inside the time range, and Cut takes that part out. Selected
   * blocks the range doesn't touch stay whole. False without a range, or when it touches no selected block.
   */
  trimBlocks(): boolean {
    return this.#cutRange(true)
  }

  cutBlocks(): boolean {
    return this.#cutRange(false)
  }

  #cutRange(keepInside: boolean): boolean {
    const r = this.range
    if (!r) return false
    const touches = (b: WaveBlock) => b.start < r.end && b.start + b.length > r.start
    if (!this.selected.some(touches)) return false
    this.#blockEdit(() =>
      this.#replaceSelected((b) =>
        touches(b)
          ? this.#cut(b, [r.start, r.end]).filter((p) => (p.start >= r.start && p.start < r.end) === keepInside)
          : [b],
      ),
    )
    return true
  }

  /**
   * Align Left or Right: moves each selected block but the last one picked so its start, or its end, meets that
   * block's, no earlier than frame 0. Blocks locked in time stay. False with fewer than two selected, or when none
   * moves.
   */
  alignBlocks(side: 'left' | 'right'): boolean {
    const last = this.selected.at(-1)
    if (!last || this.selected.length < 2) return false
    return this.#reshape((b) => {
      if (b === last || b.locked) return null
      const start = Math.max(0, side === 'left' ? last.start : last.start + last.length - b.length)
      return start === b.start ? null : { ...b, start }
    })
  }

  /** Full: gives each selected block all of its source again, starting no earlier than frame 0. False when none grows. */
  fullBlocks(): boolean {
    return this.#reshape((b) => this.#reframe(b, -Infinity, Infinity))
  }

  /**
   * Adjust Boundaries: sets each selected block's edges to the time range, as far as its source reaches. False
   * without a range, or when no block changes.
   */
  adjustBoundaries(): boolean {
    const r = this.range
    return r !== null && this.#reshape((b) => this.#reframe(b, r.start, r.end))
  }

  /** `b` reading as much of its source as lies between session frames `from` and `to`, or null for no change. */
  #reframe(b: WaveBlock, from: number, to: number): WaveBlock | null {
    const sourceStart = b.start - b.offset
    const sourceLength = this.#sources.get(b.source)?.data[0]?.length ?? 0
    const start = Math.max(0, from, sourceStart)
    const end = Math.min(to, sourceStart + sourceLength)
    if (end <= start || (start === b.start && end === b.start + b.length)) return null
    return reframeBlock(b, start, start - sourceStart, end - start)
  }

  /**
   * Replaces each selected block with what `edit` gives for it, as one undo step, keeping the selection's order.
   * Null leaves the block. False when it leaves every block.
   */
  #reshape(edit: (b: WaveBlock) => WaveBlock | null): boolean {
    const next = new Map<WaveBlock, WaveBlock>()
    for (const b of this.selected) {
      const out = edit(b)
      if (out) next.set(b, out)
    }
    if (next.size === 0) return false
    this.#blockEdit(() => {
      for (const t of this.session.tracks) t.blocks = t.blocks.map((b) => next.get(b) ?? b)
      this.selected = this.selected.map((b) => next.get(b) ?? b)
    })
    return true
  }

  /**
   * Crossfade: writes volume envelope points on the selected blocks over the time range, which fade a block out
   * where it ends inside the range and in where it starts inside it. Ordinary envelope points, so they edit like any
   * other. One undo step. False without a range, or when it touches no selected block.
   */
  crossfade(kind: CrossfadeKind): boolean {
    const r = this.range
    if (!r) return false
    const blocks = this.selected.flatMap((block) => {
      const track = this.session.tracks.findIndex((t) => t.blocks.includes(block))
      return track < 0 ? [] : [{ track, block }]
    })
    const envelopes = crossfadeEnvelopes(blocks, r.start, r.end, kind, this.session.sampleRate)
    return this.#reshape((b) => {
      const volumeEnvelope = envelopes.get(b)
      return volumeEnvelope ? { ...b, volumeEnvelope } : null
    })
  }

  /**
   * Loop Duplicate: puts `times` copies (1 to 1000) of each selected block after it on its track, each `spacing`
   * frames after the last one's start, or end to end without a spacing. The copies read the same source. False
   * with no block selected or a count or spacing that isn't a whole number in range.
   */
  loopDuplicate(times: number, spacing?: number): boolean {
    if (this.selected.length === 0 || !Number.isInteger(times) || times < 1 || times > 1000) return false
    if (spacing !== undefined && (!Number.isInteger(spacing) || spacing < 1)) return false
    this.#blockEdit(() => {
      for (const t of this.session.tracks) {
        for (const b of t.blocks.filter((x) => this.selected.includes(x))) {
          for (let k = 1; k <= times; k++) {
            t.blocks.push({
              ...b,
              start: b.start + k * (spacing ?? b.length),
              volumeEnvelope: b.volumeEnvelope.map((p) => ({ frame: p.frame, y: p.y })),
              panEnvelope: b.panEnvelope.map((p) => ({ frame: p.frame, y: p.y })),
            })
          }
        }
      }
    })
    return true
  }

  /** Select All Blocks, or with `track` every block on that track, which becomes current. */
  selectAll(track?: number): void {
    if (track === undefined) this.selected = this.session.tracks.flatMap((t) => t.blocks)
    else if (this.session.tracks[track]) {
      this.selected = withGroupMates(this.session, this.session.tracks[track].blocks)
      this.currentTrack = track
    }
  }
}
