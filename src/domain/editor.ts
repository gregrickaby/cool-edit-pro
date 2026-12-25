import {
  byteLength,
  frameCount,
  laneIndices,
  matchChannels,
  type Audio,
  type Channels,
  type EditChannel,
  type SampleFormat,
} from './audio.ts'
import { UndoStack } from './history.ts'
import { smoothJoin, smoothJoinRange } from './smooth-delete.ts'
import {
  clampRange,
  copyRange,
  keepRange,
  removeRange,
  replaceInLanes,
  replaceRange,
  silenceLanes,
  type Range,
} from './edits.ts'

interface View {
  cursor: number
  selection: Range | null
}

/** The frames one change touched: `removed` frames from `start` were swapped for `inserted` new ones. */
export interface Change {
  start: number
  removed: number
  inserted: number
}

// One undo step: the samples it swapped, per channel, plus the format and view on each side.
// `before` and `after` are updated on undo and redo, so view changes made between steps survive as they did with snapshots.
interface Patch {
  start: number
  removed: Channels
  inserted: Channels
  formatBefore: SampleFormat
  formatAfter: SampleFormat
  before: View
  after: View
}

const view = (cursor: number, selection: Range | null): View => ({ cursor, selection })

/** A change that keeps the length: the frames from `start` to `end`. */
const inPlace = ({ start, end }: Range): Change => ({ start, removed: end - start, inserted: end - start })

const bits = (c: Float32Array) => new Uint32Array(c.buffer, c.byteOffset, c.length)

/**
 * The smallest frame range where `a` and `b` differ, compared bit for bit inside `within`, outside which they match.
 * Without `within`, the whole buffers are compared. The whole buffers are returned when the channel counts differ.
 */
function diffRange(a: Channels, b: Channels, within?: Change): Change {
  const la = frameCount(a)
  const lb = frameCount(b)
  if (a.length !== b.length) return { start: 0, removed: la, inserted: lb }
  const { start: from, removed, inserted } = within ?? { start: 0, removed: la, inserted: lb }
  const ua = a.map(bits)
  const ub = b.map(bits)
  const min = Math.min(removed, inserted)
  let head = 0
  while (head < min && ua.every((c, i) => c[from + head] === ub[i][from + head])) head++
  let tail = 0
  while (tail < min - head && ua.every((c, i) => c[from + removed - 1 - tail] === ub[i][from + inserted - 1 - tail]))
    tail++
  return { start: from + head, removed: removed - head - tail, inserted: inserted - head - tail }
}

// Swaps `removed` frames from `start` for `inserted`. A channel count change swaps the whole buffer.
function splice(data: Channels, start: number, removed: number, inserted: Channels): Float32Array[] {
  if (data.length !== inserted.length) return inserted.map((c) => c.slice())
  return replaceRange(data, start, start + removed, inserted)
}

const patchBytes = (p: Patch) => byteLength(p.removed) + byteLength(p.inserted)

// Editing state for one audio buffer: cursor, selection, clipboard and undo.
export class Editor {
  clipboard: Float32Array[] | null = null
  onChange: (() => void) | null = null
  /**
   * Called when an edit, undo, redo or drawn frame changes the audio, before `onChange`, with the arrays on each side
   * and the frames that changed. A drawn frame changes its arrays in place, so both sides are the same.
   */
  onAudio: (before: readonly Float32Array[], after: readonly Float32Array[], change: Change) => void = () => {}
  /** The frames the last edit, undo or redo touched, set before `onChange` fires. Null after `load`. */
  lastChange: Change | null = null
  // Only the patches' samples count toward maxBytes.
  #history: UndoStack<Patch>
  #data: Channels
  #format: SampleFormat
  #cursor = 0
  #selection: Range | null = null
  #defaultRange: (() => Range) | null = null
  // Which channel(s) edits touch. Not undoable: it's how the user is looking at the file, not the audio.
  #channel: EditChannel = 'both'
  // A Draw stroke under way: the channels before it, where it started, and the next frame it writes.
  #draw: { base: Channels; start: number; pos: number } | null = null
  #smoothDelete = false

  // 1 GiB of undo by default, counting only the samples each step swapped.
  constructor(audio: Audio, opts: { maxHistoryBytes?: number } = {}) {
    this.#data = audio.data
    this.#format = audio.format
    this.#history = new UndoStack<Patch>({
      limit: 50,
      maxBytes: opts.maxHistoryBytes ?? 2 ** 30,
      sizeOf: patchBytes,
    })
  }

  /** Bytes of samples the undo steps hold. */
  get historyBytes(): number {
    return this.#history.bytes
  }

  get data(): Channels {
    return this.#data
  }

  get format(): SampleFormat {
    return this.#format
  }

  /** Samples per channel. */
  get length(): number {
    return frameCount(this.#data)
  }

  /** The channel(s) edits touch. Always 'both' for mono. */
  get channel(): EditChannel {
    return this.format.channels === 2 ? this.#channel : 'both'
  }

  setChannel(channel: EditChannel): void {
    this.#channel = channel
  }

  get #lanes(): number[] {
    return laneIndices(this.#channel, this.format.channels)
  }

  /** The channels that editing and effects act on: both, or the one Edit Left or Right picked. */
  get lanes(): readonly number[] {
    return this.#lanes
  }

  get audio(): Audio {
    return { format: this.#format, data: this.#data }
  }

  get cursor(): number {
    return this.#cursor
  }

  get selection(): Range | null {
    return this.#selection
  }

  get canUndo(): boolean {
    return this.#history.canUndo
  }

  get canRedo(): boolean {
    return this.#history.canRedo
  }

  load(audio: Audio): void {
    this.#draw = null
    this.#channel = 'both'
    this.#data = audio.data
    this.#format = audio.format
    this.#cursor = 0
    this.#selection = null
    this.lastChange = null
    this.#history.reset()
  }

  /** Swaps in new audio, possibly in another format, as one undoable step. The cursor and selection keep their place. */
  replaceAudio(audio: Audio): void {
    const { cursor, selection, format } = this
    const length = frameCount(audio.data)
    // A rate change keeps positions at the same time, not the same sample index.
    const ratio = audio.format.sampleRate / format.sampleRate
    const clamp = (n: number) => Math.min(Math.round(n * ratio), length)
    this.#commit(
      audio.format,
      audio.data,
      clamp(cursor),
      selection && clamp(selection.start) < clamp(selection.end)
        ? { start: clamp(selection.start), end: clamp(selection.end) }
        : null,
    )
  }

  /** Relabels the audio with a new sample rate as one undoable step, without resampling. False when it's the same. */
  setSampleRate(sampleRate: number): boolean {
    if (sampleRate === this.#format.sampleRate) return false
    const nothing = { start: 0, removed: 0, inserted: 0 }
    this.#commit({ ...this.#format, sampleRate }, this.#data, this.#cursor, this.#selection, nothing)
    return true
  }

  setCursor(sample: number): void {
    this.#cursor = clampRange(sample, sample, this.length).start
    this.#selection = null
  }

  select(a: number, b: number): void {
    const r = clampRange(a, b, this.length)
    if (r.start === r.end) return this.setCursor(r.start)
    this.#selection = r
    this.#cursor = r.start
  }

  selectAll(): void {
    this.select(0, this.length)
  }

  /**
   * Sets what effects run on when nothing is selected, as Cool Edit's Default Selection Range does: the range fn gives
   * (the view), or with null the whole buffer.
   */
  setDefaultRange(fn: (() => Range) | null): void {
    this.#defaultRange = fn
  }

  // The selection, or the default range, or the whole buffer.
  target(): Range {
    if (this.selection) return this.selection
    const whole = { start: 0, end: this.length }
    if (!this.#defaultRange) return whole
    const { start, end } = this.#defaultRange()
    const r = clampRange(start, end, this.length)
    return r.start < r.end ? r : whole
  }

  /** Copies the selected frames of the edited channels, or null with no selection. */
  selectedSamples(): Float32Array[] | null {
    const sel = this.selection
    if (!sel) return null
    return copyRange(this.#laneData(), sel.start, sel.end)
  }

  copy(): boolean {
    const clip = this.selectedSamples()
    if (!clip) return false
    this.clipboard = clip
    return true
  }

  cut(): boolean {
    if (!this.copy()) return false
    return this.delete()
  }

  delete(): boolean {
    const sel = this.selection
    if (!sel) return false
    if (this.channel !== 'both') this.#edit(this.#silenced(sel), sel.start, null, inPlace(sel))
    else {
      let data: Channels = removeRange(this.data, sel.start, sel.end)
      let join = { start: sel.start, end: sel.start }
      if (this.#smoothDelete) {
        join = smoothJoinRange(frameCount(data), sel.start)
        data = smoothJoin(data, sel.start)
      }
      const inserted = join.end - join.start
      const removed = inserted + sel.end - sel.start
      this.#edit(data, sel.start, null, { start: join.start, removed, inserted })
    }
    return true
  }

  /** Pastes at the cursor or over the selection. With `select`, the pasted audio ends up selected. */
  paste(opts: { select?: boolean } = {}): boolean {
    if (!this.clipboard || frameCount(this.clipboard) === 0) return false
    const clip = matchChannels(this.clipboard, this.#lanes.length as 1 | 2)
    const { start, end } = this.selection ?? { start: this.cursor, end: this.cursor }
    const after = start + frameCount(clip)
    const data = replaceInLanes(this.data, this.#lanes, start, end, clip)
    const change = { start, removed: end - start, inserted: frameCount(clip) }
    if (opts.select) this.#edit(data, start, { start, end: after }, change)
    else this.#edit(data, after, null, change)
    return true
  }

  silence(): boolean {
    const sel = this.selection
    if (!sel) return false
    this.#edit(this.#silenced(sel), sel.start, { ...sel }, inPlace(sel))
    return true
  }

  trim(): boolean {
    const sel = this.selection
    if (!sel) return false
    this.#edit(keepRange(this.data, sel.start, sel.end), 0, null)
    return true
  }

  // Inserts at the cursor, or replaces the selection. The new audio ends up selected.
  insert(clipIn: Channels): void {
    const { start, end } = this.selection ?? { start: this.cursor, end: this.cursor }
    this.insertAt(clipIn, start, end, this.#lanes)
  }

  /** Replaces frames `start` to `end` of `lanes` with the clip, as one undo step, and selects the new audio. */
  insertAt(clipIn: Channels, start: number, end: number, lanes: readonly number[]): void {
    const clip = matchChannels(clipIn, lanes.length as 1 | 2)
    const frames = frameCount(clip)
    this.#edit(
      replaceInLanes(this.data, lanes, start, end, clip),
      start,
      frames ? { start, end: start + frames } : null,
      { start, removed: end - start, inserted: frames },
    )
  }

  /**
   * Replaces the target range of the edited channels with fn's output, as one undo step, and selects the output, as
   * Cool Edit selects the default range when nothing is selected. False on an empty file.
   */
  transform(fn: (clip: Float32Array[]) => Float32Array[]): boolean {
    if (!this.length) return false
    const { data, cursor } = this
    const { start, end } = this.target()
    const out = fn(copyRange(this.#laneData(data), start, end))
    const sel = { start, end: start + frameCount(out) }
    const change = { start, removed: end - start, inserted: frameCount(out) }
    this.#commit(this.format, replaceInLanes(data, this.#lanes, start, end, out), cursor, sel, change)
    return true
  }

  /**
   * Replaces every frame of the edited channels with fn's output, which keeps their length, as one undo step. The
   * cursor and selection stay. False on an empty file.
   */
  rewrite(fn: (lanes: Float32Array[]) => Float32Array[]): boolean {
    if (!this.length) return false
    const { data, cursor, selection } = this
    const out = fn(copyRange(this.#laneData(data), 0, this.length))
    this.#commit(this.format, replaceInLanes(data, this.#lanes, 0, this.length, out), cursor, selection)
    return true
  }

  /**
   * Replaces the target range with fn's output and selects it, even when nothing was selected, as Cool Edit does. With `after`, fn also gets up to
   * that many frames after the target, and its output replaces them too; the selection leaves them out.
   */
  async process(fn: (clip: Float32Array[]) => Promise<Float32Array[]>, after = 0): Promise<void> {
    const { data, format, cursor } = this
    const { start, end: targetEnd } = this.target()
    const end = Math.min(this.length, targetEnd + Math.max(0, after))
    const lanes = this.#lanes
    const out = await fn(copyRange(this.#laneData(data), start, end))
    const sel = { start, end: Math.max(start, start + frameCount(out) - (end - targetEnd)) }
    // Audio swapped in while fn ran can differ anywhere, so it's compared whole.
    const change = this.#data === data ? { start, removed: end - start, inserted: frameCount(out) } : undefined
    this.#commit(format, replaceInLanes(data, lanes, start, end, out), cursor, sel, change)
  }

  /**
   * Puts fn's output at the cursor, or in place of the selection, as a generator does. fn gets the selection of the
   * edited channels, or zero frames at the cursor. The output is selected; undo restores the old frames and length.
   */
  async generate(fn: (clip: Float32Array[]) => Promise<Float32Array[]>): Promise<void> {
    const { data, format } = this
    const { start, end } = this.selection ?? { start: this.cursor, end: this.cursor }
    const lanes = this.#lanes
    const out = await fn(copyRange(this.#laneData(data), start, end))
    const frames = frameCount(out)
    const sel = frames ? { start, end: start + frames } : null
    const change = this.#data === data ? { start, removed: end - start, inserted: frames } : undefined
    this.#commit(format, replaceInLanes(data, lanes, start, end, out), start, sel, change)
  }

  /**
   * Starts a Draw stroke from the phase plot at the cursor. It writes both channels of a stereo file, whatever the
   * edit channel, as Cool Edit does. False on a mono or empty file, or with a stroke already under way.
   */
  beginDraw(): boolean {
    if (this.#draw || this.#data.length !== 2 || !this.length) return false
    const base = this.#data
    this.#data = base.map((c) => c.slice())
    this.#draw = { base, start: this.#cursor, pos: this.#cursor }
    return true
  }

  /** Writes one (left, right) frame of the stroke and moves on. False with no stroke, or at the file end. */
  drawFrame(left: number, right: number): boolean {
    const d = this.#draw
    if (!d || d.pos >= this.length) return false
    const [l, r] = this.#data
    if (!l || !r) return false
    l[d.pos] = left
    r[d.pos] = right
    this.lastChange = { start: d.pos, removed: 1, inserted: 1 }
    d.pos++
    this.onAudio(this.#data, this.#data, this.lastChange)
    this.onChange?.()
    return true
  }

  /** Ends the stroke as one undo step and selects the frames it wrote. Returns how many; 0 leaves no undo step. */
  endDraw(): number {
    const d = this.#draw
    if (!d) return 0
    this.#draw = null
    const drawn = this.#data
    this.#data = d.base
    const frames = d.pos - d.start
    // Fresh arrays, so views cached against the stroke's arrays read the new samples.
    if (frames)
      this.#commit(
        this.format,
        drawn.map((c) => c.slice()),
        this.#cursor,
        { start: d.start, end: d.pos },
        inPlace({ start: d.start, end: d.pos }),
      )
    return frames
  }

  /** With `on`, cut and delete across both channels fill the join as one click, as Cool Edit's Smooth Delete does. */
  setSmoothDelete(on: boolean): void {
    this.#smoothDelete = on
  }

  /** Sets the most undo steps kept. 0 turns undo off. */
  setUndoLimit(steps: number): void {
    this.#history.setLimit(steps)
  }

  undo(): boolean {
    this.endDraw()
    const p = this.#history.undo()
    if (!p) return false
    p.after = view(this.#cursor, this.#selection)
    this.#apply(p.start, p.inserted, p.removed, p.formatBefore, p.before)
    return true
  }

  redo(): boolean {
    this.endDraw()
    const p = this.#history.redo()
    if (!p) return false
    p.before = view(this.#cursor, this.#selection)
    this.#apply(p.start, p.removed, p.inserted, p.formatAfter, p.after)
    return true
  }

  #laneData(data: Channels = this.data): Channels {
    return this.#lanes.map((i) => data[i])
  }

  #silenced(r: Range): Float32Array[] {
    return silenceLanes(this.data, this.#lanes, r.start, r.end)
  }

  #apply(start: number, out: Channels, into: Channels, format: SampleFormat, v: View): void {
    const old = this.#data
    this.#data = splice(old, start, frameCount(out), into)
    this.#format = format
    this.#cursor = v.cursor
    this.#selection = v.selection
    this.lastChange = { start, removed: frameCount(out), inserted: frameCount(into) }
    this.onAudio(old, this.#data, this.lastChange)
    this.onChange?.()
  }

  #edit(data: Channels, cursor: number, selection: Range | null, within?: Change): void {
    this.#commit(this.format, data, cursor, selection, within)
  }

  // `within` holds every frame that differs from the current audio. Without it the whole buffers are compared.
  #commit(format: SampleFormat, data: Channels, cursor: number, selection: Range | null, within?: Change): void {
    // Another edit during a stroke ends it first, so the stroke's own undo step comes before this one.
    if (this.#draw) this.endDraw()
    const old = this.#data
    const d = diffRange(old, data, within)
    const { start } = d
    this.#history.push({
      start,
      removed: old.map((c) => c.slice(start, start + d.removed)),
      inserted: data.map((c) => c.slice(start, start + d.inserted)),
      formatBefore: this.#format,
      formatAfter: format,
      before: view(this.#cursor, this.#selection),
      after: view(cursor, selection),
    })
    this.#data = data
    this.#format = format
    this.#cursor = cursor
    this.#selection = selection
    this.lastChange = d
    if (data !== old) this.onAudio(old, data, d)
    this.onChange?.()
  }
}
