// The multitrack session and its mixer: tracks of wave blocks, each read from a source file, scaled by Cool Edit's pan
// law and envelopes, and summed to stereo.

import type { Audio, Bits, Channels } from './audio.ts'
import { splineAt, splineSegments } from './bspline.ts'
import type { Metronome } from './metronome.ts'
import { DEFAULT_QUALITY, resample } from './resample.ts'
import type { EffectStep } from './settings.ts'
import type { Tempo } from './tempo.ts'
import { createTrackEqState, designTrackEq, isFlatTrackEq, processTrackEq, type TrackEq } from './track-eq.ts'

export const MAX_TRACKS = 128

/** One envelope point. `frame` counts from the block's start; `y` runs 0..1. */
export interface EnvelopePoint {
  frame: number
  y: number
}

/** A stretch of a source file placed on a track. */
export interface WaveBlock {
  /** The id of the source file. */
  source: string
  /** The session frame the block starts at. */
  start: number
  /** The first frame read from the source. */
  offset: number
  length: number
  mute: boolean
  locked: boolean
  /** Lock for Play Only: Cool Edit's flag 8 on the block. */
  playOnly: boolean
  volumeDb: number
  /** -100 (left) to 100 (right). */
  pan: number
  /** y is a gain: 1 for no change. Empty means flat at 1. */
  volumeEnvelope: EnvelopePoint[]
  /** y is 0.5 at center, 1 at left and 0 at right. Empty means flat at 0.5. */
  panEnvelope: EnvelopePoint[]
  /** Use Splines: the volume envelope as Cool Edit's B-spline instead of straight lines. */
  volumeSplines: boolean
  /** Use Splines for the pan envelope. */
  panSplines: boolean
  /** Block Color's hue, 0..255. */
  hue: number
  /** The group the block belongs to, 1 to `MAX_GROUPS`. Absent for a block in no group. */
  group?: number
}

/** What a track records from the input: one of its channels or both, at 16 or 32 bits. */
export interface RecordInput {
  channel: 'left' | 'right' | 'stereo'
  bits: 16 | 32
}

/** A new track's input. */
export const DEFAULT_RECORD_INPUT: Readonly<RecordInput> = { channel: 'stereo', bits: 32 }

/** The most effects a track's rack holds. */
export const MAX_TRACK_FX = 16

/** One effect in a track's rack: a named effect step, as a preset holds it. */
export interface TrackFx {
  name: string
  step: EffectStep
}

/** The longest track name, in characters: what a `.ses` file holds. */
export const MAX_TRACK_NAME = 31

export interface Track {
  name: string
  volumeDb: number
  /** -100 (left) to 100 (right). */
  pan: number
  mute: boolean
  solo: boolean
  armed: boolean
  input: RecordInput
  /** The track's equalizer. None is flat. */
  eq?: TrackEq
  /** The track's effects rack: effects run in order on the track, after its EQ and before its volume and pan. */
  fx?: TrackFx[]
  blocks: WaveBlock[]
}

export interface MultitrackSession {
  sampleRate: number
  bits: Bits
  tracks: Track[]
  /** The Mixers window's master volume in dB. None is 0. */
  masterDb?: number
  /** Edit Tempo's tempo for the session. None is `NEW_SESSION_TEMPO`. */
  tempo?: Tempo
  /** The Metronome tab's settings. None is `DEFAULT_METRONOME`. */
  metronome?: Metronome
  /** The General tab's SMPTE Start Time Offset in ms. None is 0. Kept with the session here, not in a `.ses` file. */
  smpteStartMs?: number
  /** The General tab's Key for Voiced Loops: 1 C, 2 C#, up to 12 B. None is no key. Kept with the session here. */
  key?: number
  /** The Notes tab's text. None is empty. Kept with the session here, not in a `.ses` file. */
  notes?: string
  /** The `.ses` file name the session was last opened from or saved as, such as `Song.ses`. None is untitled. */
  name?: string
  /** Group Color's hue for a group, 0..255, where it isn't the group's default (`defaultGroupHue`). */
  groupHues?: Record<number, number>
}

/** A new session of `trackCount` empty tracks named Track 1, Track 2 and so on. */
export function createSession(sampleRate: number, bits: Bits, trackCount: number): MultitrackSession {
  if (!Number.isInteger(trackCount) || trackCount < 0 || trackCount > MAX_TRACKS) {
    throw new RangeError(`A session holds 0 to ${MAX_TRACKS} tracks`)
  }
  const tracks = Array.from({ length: trackCount }, (_, i) => ({
    name: `Track ${i + 1}`,
    volumeDb: 0,
    pan: 0,
    mute: false,
    solo: false,
    armed: false,
    input: { ...DEFAULT_RECORD_INPUT },
    blocks: [],
  }))
  return { sampleRate, bits, tracks }
}

/** A new block's hue in Cool Edit. */
export const DEFAULT_BLOCK_HUE = 140

/** A block of the first `length` frames of `source`, at session frame `start`. */
export function createBlock(source: string, start: number, length: number): WaveBlock {
  return {
    source,
    start,
    offset: 0,
    length,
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
  }
}

/** The most groups a session holds: Cool Edit's group numbers run 1 to 63. */
export const MAX_GROUPS = 63

/** The hue of a new group: Cool Edit's first ten groups have set hues, and the rest step 23 around 0..238. */
const FIRST_GROUP_HUES = [186, 30, 146, 46, 202, 166, 62, 130, 96, 218]

export function defaultGroupHue(group: number): number {
  return group >= 1 && group <= FIRST_GROUP_HUES.length ? FIRST_GROUP_HUES[group - 1] : (23 * group) % 239
}

/** The hue grouped blocks are drawn in. */
export function groupHue(s: MultitrackSession, group: number): number {
  return s.groupHues?.[group] ?? defaultGroupHue(group)
}

/** The group every block of `blocks` is in, or 0 when they don't all share one or the first is in none. */
export function sharedGroup(blocks: readonly WaveBlock[]): number {
  const first = blocks[0]?.group ?? 0
  return first > 0 && blocks.every((b) => b.group === first) ? first : 0
}

/** `blocks` and every block of the groups they are in, the blocks first. */
export function withGroupMates(s: MultitrackSession, blocks: readonly WaveBlock[]): WaveBlock[] {
  const groups = new Set(blocks.flatMap((b) => (b.group ? [b.group] : [])))
  if (groups.size === 0) return [...blocks]
  const out = new Set(blocks)
  for (const t of s.tracks) for (const b of t.blocks) if (b.group && groups.has(b.group)) out.add(b)
  return [...out]
}

/** What Group Blocks does for the selected blocks: the groups it dissolves and the group it makes (0 for none). */
export interface GroupPlan {
  dissolve: ReadonlySet<number>
  assign: number
}

/**
 * Group Blocks as Cool Edit runs it: with two or more blocks selected that all share one group, it ungroups them;
 * otherwise it dissolves every group the blocks are in, whole, and puts them in a new group with the lowest free
 * number. Null with fewer than two blocks, or when all 63 groups are in use.
 */
export function planGroup(s: MultitrackSession, selected: readonly WaveBlock[]): GroupPlan | null {
  if (selected.length < 2) return null
  const shared = sharedGroup(selected)
  if (shared > 0) return { dissolve: new Set([shared]), assign: 0 }
  const dissolve = new Set(selected.flatMap((b) => (b.group ? [b.group] : [])))
  const used = new Set(
    s.tracks.flatMap((t) => t.blocks.flatMap((b) => (b.group && !dissolve.has(b.group) ? [b.group] : []))),
  )
  for (let id = 1; id <= MAX_GROUPS; id++) if (!used.has(id)) return { dissolve, assign: id }
  return null
}

/** Applies a plan from `planGroup` to the session's blocks, in place. */
export function applyGroupPlan(s: MultitrackSession, selected: readonly WaveBlock[], plan: GroupPlan): void {
  for (const t of s.tracks) for (const b of t.blocks) if (b.group && plan.dissolve.has(b.group)) delete b.group
  if (plan.assign > 0) for (const b of selected) b.group = plan.assign
}

export interface BlockRef {
  track: number
  index: number
}

/**
 * Moves the block at `track`, `index` to the end of `toTrack`'s blocks, starting at `toStart` (at least 0). A block
 * locked in time keeps its start. Returns where the block now is.
 */
export function moveBlock(
  s: MultitrackSession,
  track: number,
  index: number,
  toTrack: number,
  toStart: number,
): BlockRef {
  const [b] = s.tracks[track].blocks.splice(index, 1)
  if (!b.locked) b.start = Math.max(0, Math.round(toStart))
  const blocks = s.tracks[toTrack].blocks
  blocks.push(b)
  return { track: toTrack, index: blocks.length - 1 }
}

/** `frame` moved to the nearest target within `tolerance` frames, or unchanged when none is that close. */
export function snapFrame(frame: number, targets: readonly number[], tolerance: number): number {
  let best = frame
  let bestDistance = tolerance
  for (const t of targets) {
    const d = Math.abs(t - frame)
    if (d <= bestDistance) {
      best = t
      bestDistance = d
    }
  }
  return best
}

/** Every block's start and end frame, sorted, leaving out the block at `except` and the blocks in `skip`. */
export function blockEdges(s: MultitrackSession, except?: BlockRef, skip?: ReadonlySet<WaveBlock>): number[] {
  const out: number[] = []
  s.tracks.forEach((t, ti) =>
    t.blocks.forEach((b, bi) => {
      if (except && except.track === ti && except.index === bi) return
      if (skip?.has(b)) return
      out.push(b.start, b.start + b.length)
    }),
  )
  return out.toSorted((a, b) => a - b)
}

/** The first track from `from` on with no block over `start` to `start + length`, or -1 when none has room. */
export function freeTrack(s: MultitrackSession, from: number, start: number, length: number): number {
  for (let i = Math.max(0, from); i < s.tracks.length; i++) {
    if (s.tracks[i].blocks.every((b) => b.start + b.length <= start || b.start >= start + length)) return i
  }
  return -1
}

/** The first track with no blocks, looking from `from` on and wrapping to the top, or -1 when every track has one. */
export function emptyTrack(s: MultitrackSession, from: number): number {
  const n = s.tracks.length
  for (let k = 0; k < n; k++) {
    const i = (Math.max(0, from) + k) % n
    if (s.tracks[i].blocks.length === 0) return i
  }
  return -1
}

/** The frame after the last block's end, or 0 for an empty session. */
export function sessionFrames(s: MultitrackSession): number {
  let end = 0
  for (const t of s.tracks) for (const b of t.blocks) end = Math.max(end, b.start + b.length)
  return end
}

const PAN_CUT_DB = 61
const STRETCH_FROM_DB = 55
const STRETCH = 10

/**
 * Cool Edit's default pan law (PanningMode 0): the louder side stays at the volume, and the quieter side is cut by
 * 61 dB × (pan / 100)², with cuts past 55 dB stretched tenfold. Returns the left and right gains.
 */
export function panGains(pan: number, volumeDb: number): [number, number] {
  const gain = 10 ** (volumeDb / 20)
  let cutDb = PAN_CUT_DB * (pan / 100) ** 2
  if (cutDb > STRETCH_FROM_DB) cutDb = STRETCH_FROM_DB + (cutDb - STRETCH_FROM_DB) * STRETCH
  const quiet = gain * 10 ** (-cutDb / 20)
  return pan < 0 ? [gain, quiet] : pan > 0 ? [quiet, gain] : [gain, gain]
}

const PAN_TABLE_SIZE = 10000
let panTable: [Float32Array, Float32Array] | null = null

function panEnvelopeTable(): [Float32Array, Float32Array] {
  if (panTable) return panTable
  const l = new Float32Array(PAN_TABLE_SIZE + 1)
  const r = new Float32Array(PAN_TABLE_SIZE + 1)
  for (let i = 0; i < PAN_TABLE_SIZE; i++) {
    ;[l[i], r[i]] = panGains((0.5 - i * 0.0001) * 200, 0)
  }
  l[PAN_TABLE_SIZE] = l[PAN_TABLE_SIZE - 1]
  r[PAN_TABLE_SIZE] = r[PAN_TABLE_SIZE - 1]
  panTable = [l, r]
  return panTable
}

/** The gains of a changing pan envelope at `y`, read from Cool Edit's float32 table at y × 9999. */
export function panEnvelopeGains(y: number): [number, number] {
  const [l, r] = panEnvelopeTable()
  const v = Math.fround(Math.fround(y) * (PAN_TABLE_SIZE - 1))
  const i = Math.min(Math.max(Math.trunc(v), 0), PAN_TABLE_SIZE - 1)
  const frac = Math.fround(v - i)
  return [l[i] * (1 - frac) + frac * l[i + 1], r[i] * (1 - frac) + frac * r[i + 1]]
}

/** The index of the point that ends the segment holding block frame `t`, or `points.length` past the last point. */
function segmentEnd(points: readonly EnvelopePoint[], t: number): number {
  let k = 0
  while (k < points.length && points[k].frame <= t) k++
  return k
}

/**
 * The envelope's y at block frame `t`, in straight lines between the points. Before the first point and after the
 * last, y holds; no points gives `flat`. Cool Edit steps each run of frames toward the next point, which lands within
 * one frame's change of this line.
 */
export function envelopeY(points: readonly EnvelopePoint[], t: number, flat: number): number {
  if (points.length === 0) return flat
  const k = segmentEnd(points, t)
  if (k === 0) return points[0].y
  if (k === points.length) return points[k - 1].y
  const a = points[k - 1]
  const b = points[k]
  return a.y + ((t - a.frame) * (b.y - a.y)) / (b.frame - a.frame)
}

/**
 * The envelope as a function of block frame: straight lines, or with `splines` Cool Edit's uniform cubic B-spline
 * through the points (the FFT Filter's Spline Curves), held at the first and last point's y. Fewer than two points
 * draw as lines.
 */
export function envelopeCurve(points: readonly EnvelopePoint[], flat: number, splines: boolean): (t: number) => number {
  if (!splines || points.length < 2) return (t) => envelopeY(points, t, flat)
  const xy = points.map((p) => ({ x: p.frame, y: p.y }))
  const segments = splineSegments(xy)
  return (t) => splineAt(xy, segments, t)
}

function isFlat(points: readonly EnvelopePoint[], flat: number): boolean {
  return points.every((p) => p.y === flat)
}

/**
 * The pan envelope's gains at block frame `t`: the pan law on a flat stretch, else Cool Edit's table. A spline changes
 * everywhere between the first and last point.
 */
function panAt(
  points: readonly EnvelopePoint[],
  curve: (t: number) => number,
  splines: boolean,
  t: number,
): [number, number] {
  const y = curve(t)
  if (y === 0.5) return [1, 1]
  const k = segmentEnd(points, t)
  const inside = k > 0 && k < points.length
  const sloped = inside && (splines || points[k].y !== points[k - 1].y)
  return sloped ? panEnvelopeGains(y) : panGains((0.5 - y) * 200, 0)
}

/** The tracks that play: none muted, and only the soloed ones when any is soloed. */
function audibleTracks(s: MultitrackSession): Track[] {
  const solo = s.tracks.some((t) => t.solo)
  return s.tracks.filter((t) => !t.mute && (!solo || t.solo))
}

const EQ_WARM_UP_FRAMES = 2048

/** A mix reports its progress about this often, in frames of work. */
const PROGRESS_FRAMES = 65536

/**
 * Counts a mix's work in frames out of `total`, and reports the fraction done every `PROGRESS_FRAMES` and on `report`.
 * It never reports 1: the mix does that once it is finished.
 */
function progressMeter(total: number, onProgress: (fraction: number) => void) {
  let done = 0
  let reported = 0
  const report = () => {
    if (done <= reported) return
    reported = done
    if (done < total) onProgress(done / total)
  }
  return {
    /** The frames left before the next report. */
    room: () => PROGRESS_FRAMES - (done - reported),
    add(frames: number): void {
      done += frames
      if (done - reported >= PROGRESS_FRAMES) report()
    },
    report,
  }
}

type ProgressMeter = ReturnType<typeof progressMeter>

/** The session frames from `from` to `to` that a block plays within `start` to `end`, or null when it plays none. */
function blockSpan(b: WaveBlock, src: Channels | undefined, start: number, end: number) {
  if (b.mute || !src || src.length === 0) return null
  const from = Math.max(start, b.start)
  const to = Math.min(end, b.start + b.length, b.start + src[0].length - b.offset)
  return to > from ? { src, from, to } : null
}

/** The frames the EQ reads before `from`: up to 2048, as Cool Edit does when a mix starts inside a block. */
const eqLead = (b: WaveBlock, from: number) => Math.min(EQ_WARM_UP_FRAMES, from - b.start)

/** A track's share of a mix's work: the frames it mixes, and a second pass over them for its EQ. */
function trackWork(
  track: Track,
  sources: ReadonlyMap<string, Channels>,
  start: number,
  end: number,
  wet: Channels | undefined,
): number {
  if (wet && track.fx?.length) return Math.max(0, Math.min(end, wet[0].length) - Math.max(0, start))
  const eq = track.eq !== undefined && !isFlatTrackEq(track.eq)
  return track.blocks.reduce((sum, b) => {
    const span = blockSpan(b, sources.get(b.source), start, end)
    if (!span) return sum
    const frames = span.to - span.from + (eq ? eqLead(b, span.from) : 0)
    return sum + (eq ? 2 * frames : frames)
  }, 0)
}

/**
 * Mixes `frames` session frames from `start` to stereo. `sources` maps each block's source id to its channels at the
 * session's rate; a missing source and frames past a source's end read as silence. A track's EQ runs on
 * each block after its envelopes and before the block and track gains, from silence at the block's start. The master
 * volume scales the sum. A track with an effects rack plays its entry in `wet` (the track run through the rack, from
 * session frame 0) in place of its blocks, and dry when it has none. `onProgress` is told the fraction done, rising
 * to 1.
 */
export function mixSession(
  s: MultitrackSession,
  sources: ReadonlyMap<string, Channels>,
  start: number,
  frames: number,
  wet?: ReadonlyMap<Track, Channels>,
  onProgress?: (fraction: number) => void,
): [Float32Array, Float32Array] {
  const outL = new Float32Array(frames)
  const outR = new Float32Array(frames)
  const end = start + frames
  const tracks = audibleTracks(s)
  const meter =
    onProgress &&
    progressMeter(
      tracks.reduce((sum, t) => sum + trackWork(t, sources, start, end, wet?.get(t)), 0),
      onProgress,
    )
  for (const track of tracks) {
    const [trackL, trackR] = panGains(track.pan, track.volumeDb)
    const rendered = wet?.get(track)
    if (rendered && track.fx?.length) {
      const [left, right] = [rendered[0], rendered[1] ?? rendered[0]]
      const to = Math.min(end, left.length)
      let stop: number
      for (let at = Math.max(0, start); at < to; at = stop) {
        stop = meter ? Math.min(to, at + meter.room()) : to
        for (let f = at; f < stop; f++) {
          outL[f - start] += left[f] * trackL
          outR[f - start] += right[f] * trackR
        }
        meter?.add(stop - at)
      }
    } else {
      addBlocks(track, s.sampleRate, sources, start, end, outL, outR, trackL, trackR, meter)
    }
    meter?.report()
  }
  if (s.masterDb) {
    const master = 10 ** (s.masterDb / 20)
    for (let i = 0; i < frames; i++) {
      outL[i] *= master
      outR[i] *= master
    }
  }
  onProgress?.(1)
  return [outL, outR]
}

/**
 * A track before its effects rack and its own volume and pan: its blocks with their envelopes, gains and the track
 * EQ, from session frame 0 to its last block's end. A muted block is silent.
 */
export function renderTrackDry(
  track: Track,
  sampleRate: number,
  sources: ReadonlyMap<string, Channels>,
): [Float32Array, Float32Array] {
  const frames = track.blocks.reduce((end, b) => Math.max(end, b.start + b.length), 0)
  const outL = new Float32Array(frames)
  const outR = new Float32Array(frames)
  addBlocks(track, sampleRate, sources, 0, frames, outL, outR, 1, 1)
  return [outL, outR]
}

/** Adds a track's blocks over session frames `start` to `end` into `outL` and `outR`, scaled by the track gains. */
function addBlocks(
  track: Track,
  sampleRate: number,
  sources: ReadonlyMap<string, Channels>,
  start: number,
  end: number,
  outL: Float32Array,
  outR: Float32Array,
  trackL: number,
  trackR: number,
  meter?: ProgressMeter,
): void {
  const eq = track.eq && !isFlatTrackEq(track.eq) ? designTrackEq(track.eq, sampleRate) : null
  for (const b of track.blocks) {
    const span = blockSpan(b, sources.get(b.source), start, end)
    if (!span) continue
    const { src, from, to } = span
    const [blockL, blockR] = panGains(b.pan, b.volumeDb)
    const gainL = trackL * blockL
    const gainR = trackR * blockR
    const left = src[0]
    const right = src.length > 1 ? src[1] : src[0]
    const flatVolume = isFlat(b.volumeEnvelope, 1)
    const flatPan = isFlat(b.panEnvelope, 0.5)
    const volumeAt = envelopeCurve(b.volumeEnvelope, 1, b.volumeSplines)
    const panCurve = envelopeCurve(b.panEnvelope, 0.5, b.panSplines)
    const lead = eq ? eqLead(b, from) : 0
    const eqL = eq ? new Float32Array(to - from + lead) : null
    const eqR = eq ? new Float32Array(to - from + lead) : null
    let stop: number
    for (let at = from - lead; at < to; at = stop) {
      stop = meter ? Math.min(to, at + meter.room()) : to
      for (let f = at; f < stop; f++) {
        const t = f - b.start
        const i = b.offset + t
        let l = left[i]
        let r = right[i]
        if (!flatVolume) {
          const v = Math.fround(volumeAt(t))
          l = Math.fround(l * v)
          r = Math.fround(r * v)
        }
        if (!flatPan) {
          const [pl, pr] = panAt(b.panEnvelope, panCurve, b.panSplines, t)
          l = Math.fround(l * pl)
          r = Math.fround(r * pr)
        }
        if (eqL && eqR) {
          eqL[f - from + lead] = l
          eqR[f - from + lead] = r
          continue
        }
        outL[f - start] += l * gainL
        outR[f - start] += r * gainR
      }
      meter?.add(stop - at)
    }
    if (eq && eqL && eqR) {
      processTrackEq(eq, createTrackEqState(), eqL, eqR)
      for (let f = from; f < to; f++) {
        outL[f - start] += eqL[f - from + lead] * gainL
        outR[f - start] += eqR[f - from + lead] * gainR
      }
      meter?.add(to - from + lead)
    }
  }
}

const unit = (y: number) => Math.min(1, Math.max(0, y))

/** One envelope cut at block frame `at`: the part before it and the part from it on, each with a point at the cut. */
function splitEnvelope(
  points: EnvelopePoint[],
  at: number,
  flat: number,
  splines: boolean,
): [EnvelopePoint[], EnvelopePoint[]] {
  if (isFlat(points, flat)) return [[], []]
  const curve = envelopeCurve(points, flat, splines)
  const left = points.filter((p) => p.frame < at - 1).map((p) => ({ frame: p.frame, y: p.y }))
  const right = points.filter((p) => p.frame > at).map((p) => ({ frame: p.frame - at, y: p.y }))
  left.push({ frame: at - 1, y: unit(curve(at - 1)) })
  right.unshift({ frame: 0, y: unit(curve(at)) })
  return [left, right]
}

/**
 * A block split at block frame `at` into the part before it and the part from it on, which starts `at` frames later
 * in the session and the source. Each keeps the envelope's shape, with a new point at the cut. Null when `at` isn't
 * a whole frame inside the block.
 */
export function splitBlock(b: WaveBlock, at: number): [WaveBlock, WaveBlock] | null {
  if (!Number.isInteger(at) || at <= 0 || at >= b.length) return null
  const [volumeLeft, volumeRight] = splitEnvelope(b.volumeEnvelope, at, 1, b.volumeSplines)
  const [panLeft, panRight] = splitEnvelope(b.panEnvelope, at, 0.5, b.panSplines)
  return [
    { ...b, length: at, volumeEnvelope: volumeLeft, panEnvelope: panLeft },
    {
      ...b,
      start: b.start + at,
      offset: b.offset + at,
      length: b.length - at,
      volumeEnvelope: volumeRight,
      panEnvelope: panRight,
    },
  ]
}

/**
 * The block with new edges over its source: it starts at session frame `start` and reads `length` frames from
 * `offset`. Each envelope keeps its shape where it was in the source, with points at the new first and last frame.
 */
export function reframeBlock(b: WaveBlock, start: number, offset: number, length: number): WaveBlock {
  const shift = b.offset - offset
  const reframe = (points: EnvelopePoint[], flat: number, splines: boolean): EnvelopePoint[] => {
    if (isFlat(points, flat)) return []
    const curve = envelopeCurve(points, flat, splines)
    const inside = points
      .map((p) => ({ frame: p.frame + shift, y: p.y }))
      .filter((p) => p.frame > 0 && p.frame < length - 1)
    return [{ frame: 0, y: unit(curve(-shift)) }, ...inside, { frame: length - 1, y: unit(curve(length - 1 - shift)) }]
  }
  return {
    ...b,
    start,
    offset,
    length,
    volumeEnvelope: reframe(b.volumeEnvelope, 1, b.volumeSplines),
    panEnvelope: reframe(b.panEnvelope, 0.5, b.panSplines),
  }
}

/** An envelope's points with its level at its first and last frame, so a joined part holds its level to its edge. */
function edgedEnvelope(points: EnvelopePoint[], length: number, flat: number): EnvelopePoint[] {
  return [
    { frame: 0, y: envelopeY(points, 0, flat) },
    ...points.filter((p) => p.frame > 0 && p.frame < length - 1),
    { frame: length - 1, y: envelopeY(points, length - 1, flat) },
  ]
}

/**
 * Whether `right` continues `left`: it starts where `left` ends and reads the same source at the same alignment, as
 * a split leaves two parts.
 */
export function canJoinBlocks(left: WaveBlock, right: WaveBlock): boolean {
  return (
    left.source === right.source &&
    left.start + left.length === right.start &&
    left.start - left.offset === right.start - right.offset
  )
}

/**
 * The two parts of a split as one block, with the left part's properties. Each envelope keeps its shape: the left
 * points, then the right points moved on by the left length, each part's with a point at its first and last frame. Null when `canJoinBlocks` says they don't continue.
 */
export function joinBlocks(left: WaveBlock, right: WaveBlock): WaveBlock | null {
  if (!canJoinBlocks(left, right)) return null
  const join = (a: EnvelopePoint[], b: EnvelopePoint[], flat: number): EnvelopePoint[] => {
    if (isFlat(a, flat) && isFlat(b, flat)) return []
    return [
      ...edgedEnvelope(a, left.length, flat),
      ...edgedEnvelope(b, right.length, flat).map((p) => ({ frame: p.frame + left.length, y: p.y })),
    ]
  }
  return {
    ...left,
    length: left.length + right.length,
    volumeEnvelope: join(left.volumeEnvelope, right.volumeEnvelope, 1),
    panEnvelope: join(left.panEnvelope, right.panEnvelope, 0.5),
  }
}

/** Mix Down: renders the session, or `frames` from `start`, as a stereo 32-bit float file at the session's rate. */
export function mixDown(
  s: MultitrackSession,
  sources: ReadonlyMap<string, Channels>,
  start = 0,
  frames = sessionFrames(s) - start,
  wet?: ReadonlyMap<Track, Channels>,
  onProgress?: (fraction: number) => void,
): Audio {
  return {
    format: { sampleRate: s.sampleRate, bits: 32, channels: 2 },
    data: mixSession(s, sources, start, Math.max(0, frames), wet, onProgress),
  }
}

/** One mix as plain data, so it can run in a worker. */
export interface MixRequest {
  session: MultitrackSession
  sources: ReadonlyMap<string, Channels>
  start: number
  frames: number
  wet?: ReadonlyMap<Track, Channels>
  /** The mean of left and right as one channel. */
  mono?: boolean
}

/** `mixDown` of a request, mono when it asks for it. */
export function runMix(request: MixRequest, onProgress?: (fraction: number) => void): Audio {
  const { session, sources, start, frames, wet, mono } = request
  const mix = mixDown(session, sources, start, frames, wet, onProgress)
  if (!mono) return mix
  const [left, right] = mix.data
  return { format: { ...mix.format, channels: 1 }, data: [left.map((l, i) => (l + right[i]) / 2)] }
}

/** The indexes of the tracks heard in a request's mix: the audible ones with an unmuted block over its range. */
export function tracksInMix({ session, start, frames }: MixRequest): number[] {
  const end = start + Math.max(0, frames)
  return audibleTracks(session)
    .filter((t) => t.blocks.some((b) => !b.mute && b.start < end && b.start + b.length > start))
    .map((t) => session.tracks.indexOf(t))
}

/**
 * `request` with only the audio its range uses: the wet entry of each audible track with a rack, and the sources of
 * the unmuted blocks over the range on the other audible tracks. Each is kept whole.
 */
export function trimMixRequest(request: MixRequest): MixRequest {
  const { session, start } = request
  const end = start + Math.max(0, request.frames)
  const sources = new Map<string, Channels>()
  const wet = new Map<Track, Channels>()
  for (const track of audibleTracks(session)) {
    const rendered = track.fx?.length ? request.wet?.get(track) : undefined
    if (rendered) {
      wet.set(track, rendered)
      continue
    }
    for (const b of track.blocks) {
      const src = request.sources.get(b.source)
      if (src && !b.mute && b.start < end && b.start + b.length > start) sources.set(b.source, src)
    }
  }
  return { ...request, sources, wet }
}

/**
 * A source's channels at the session's rate, resampled when its rate differs. `onProgress` gets the fraction done
 * across all channels, never falling, and exactly 1 once, last.
 */
export function conformSource(audio: Audio, sampleRate: number, onProgress?: (fraction: number) => void): Channels {
  if (audio.format.sampleRate === sampleRate) {
    onProgress?.(1)
    return audio.data
  }
  const o = { fromHz: audio.format.sampleRate, toHz: sampleRate, quality: DEFAULT_QUALITY, prePost: true }
  const count = audio.data.length
  return audio.data.map((c, i) => resample(c, o, onProgress && ((f) => onProgress((i + f) / count))))
}

/** Frames at `sampleRate` that `frames` frames at `fromHz` fill: the resampler's output length. */
export function conformedLength(frames: number, fromHz: number, sampleRate: number): number {
  return fromHz === sampleRate ? frames : Math.floor((frames * sampleRate) / fromHz + 0.2)
}

/**
 * The part of a recorded take a track keeps: the left or right channel alone, or both, rounded to 16-bit steps for a
 * 16-bit input. A mono take is kept whole. Returns new arrays when it rounds, else the take's own.
 */
export function takeForInput(take: Channels, input: RecordInput): Channels {
  const picked = take.length < 2 || input.channel === 'stereo' ? take : [take[input.channel === 'left' ? 0 : 1]]
  if (input.bits === 32) return picked
  return picked.map((c) => c.map((x) => Math.min(32767, Math.max(-32768, Math.round(x * 32768))) / 32768))
}
