// The open file and the use cases that act on it: create, open, import, export,
// delete, rename, record and run an effect. Edits autosave to the open file.

import { silentAudio, type Audio, type Channels, type SampleFormat } from '../domain/audio.ts'
import { convertAudio, type ConvertOptions } from '../domain/convert.ts'
import { safeFileName } from '../domain/file-name.ts'
import { concat, type LiveLayout } from '../domain/edits.ts'
import { Editor } from '../domain/editor.ts'
import { chainHeadFrames, chainTailFrames } from '../domain/dsp.ts'
import { CROSSFADED_EFFECTS, crossfadeEdges, crossfadeFrames } from '../domain/edge-crossfade.ts'
import { matchInputs, multiInputCount, multiOutputCount, processMulti, type MultiStep } from '../domain/multi.ts'
import { isGeneratorChain, type EffectStep } from '../domain/settings.ts'
import { DEFAULT_TEMPO, clampTempo, type Tempo } from '../domain/tempo.ts'
import type { ActionState } from './actions.ts'
import {
  abortable,
  isAbortError,
  type AbortSignalLike,
  type AudioFiles,
  type ChainRunner,
  type MultiRunner,
  type Timers,
} from './ports.ts'
import { autosaver, type FileMeta, type Store } from './store.ts'

export interface SessionDeps {
  store: Store
  files: AudioFiles
  runChain: ChainRunner
  /** Runs multitrack effects. Without it they run on the page, in `processMulti`. */
  runMulti?: MultiRunner
  timers: Timers
  /** Milliseconds, used to time effects. */
  clock: () => number
  /** Format of new files, recordings and imports. */
  defaultFormat: SampleFormat
  autosaveDelayMs?: number
  /** Told when an autosave of the open file fails, and when one works. */
  onAutosave?: { failed?: (e: unknown) => void; saved?: () => void }
}

export type RecordMode = 'new' | 'insert'

/** Where a take goes: the user's record mode, or `tracks`, a Multitrack take, always a new file in the default format. */
export type TakeMode = RecordMode | 'tracks'

export type RecordResult =
  | { kind: 'empty' }
  | { kind: 'inserted'; lengthSamples: number; id: string; sampleRate: number }
  | { kind: 'filled'; name: string; lengthSamples: number; id: string; sampleRate: number }
  | { kind: 'created'; name: string; id: string; audio: Audio }
  /** The take is saved and listed, but the open file couldn't be saved, so the take didn't open. `reason` is the `UnsavedFileError` message. */
  | { kind: 'stored'; name: string; id: string; audio: Audio; reason: string }

/** The format to record at: into an open file it matches the file, as in Cool Edit. A new take uses the default. */
export function recordFormatFor(
  mode: RecordMode,
  openFormat: SampleFormat | null,
  defaultFormat: SampleFormat,
): SampleFormat {
  return mode === 'insert' && openFormat ? openFormat : defaultFormat
}

/** The first free "Take N" name. */
export function nextTakeName(files: readonly Pick<FileMeta, 'name'>[]): string {
  let n = files.length + 1
  while (files.some((f) => f.name === `Take ${n}`)) n++
  return `Take ${n}`
}

/** The first free "Untitled N" name. */
export function nextUntitledName(files: readonly Pick<FileMeta, 'name'>[]): string {
  let n = 1
  while (files.some((f) => f.name === `Untitled ${n}`)) n++
  return `Untitled ${n}`
}

/** A WAV file name safe on every common file system. */
export function exportFileName(name: string, raw: boolean): string {
  return `${safeFileName(name)}${raw ? '-raw' : ''}.wav`
}

/** A file a multitrack effect can read. */
export interface WaveSource {
  id: string
  name: string
  format: SampleFormat
}

/** `c` cut or padded with silence to `frames`. */
function fit(c: Float32Array, frames: number): Float32Array {
  const out = new Float32Array(frames)
  out.set(c.subarray(0, frames))
  return out
}

/** Where a take goes, fixed when Record is pressed: into an open file's range and channels, or a new file. */
type TakeTarget =
  | { kind: 'insert'; fileId: string; at: number; replaced: number; lanes: readonly number[]; format: SampleFormat }
  | { kind: 'new'; format: SampleFormat }

/**
 * The open file's pending edit couldn't be saved, so no other file was opened. A new file already stored by then, such
 * as a finished take, stays listed and `finishRecording` returns it as `stored`. `cause` says why.
 */
export class UnsavedFileError extends Error {
  constructor(name: string, cause: unknown) {
    super(`“${name}” isn’t saved.`, { cause })
  }
}

export class Session {
  readonly editor: Editor
  files: FileMeta[] = []
  openId: string | null = null
  busy = false
  /** Called after the file list is reloaded. */
  onFilesChanged: (() => void) | null = null
  #d: SessionDeps
  #previewAbort: ReturnType<typeof abortable> | null = null
  #work: Promise<void> = Promise.resolve()
  // Counts the editor loads, so an effect that finishes after another file opened drops its result.
  #loads = 0
  #saver: ReturnType<typeof autosaver<{ id: string; audio: Audio }>>
  // Where the take being recorded goes, fixed when Record is pressed.
  #take: TakeTarget | null = null

  constructor(deps: SessionDeps) {
    this.#d = { ...deps }
    this.editor = new Editor(silentAudio(deps.defaultFormat, 0))
    this.#saver = autosaver(
      async (v) => {
        const wrote = await deps.store.save(v)
        await this.refresh()
        return wrote
      },
      deps.autosaveDelayMs ?? 800,
      deps.timers,
      deps.onAutosave,
    )
    this.editor.onChange = () => {
      if (this.openId) this.#saver.schedule({ id: this.openId, audio: this.editor.audio })
    }
  }

  /** The format a recording starts at now. */
  recordFormat(mode: TakeMode): SampleFormat {
    return recordFormatFor(this.#recordMode(mode), this.openId ? this.editor.format : null, this.#d.defaultFormat)
  }

  /** An open empty file, such as one from File > New, takes the recording, as in Cool Edit. */
  #recordMode(mode: TakeMode): RecordMode {
    if (mode === 'tracks') return 'new'
    return this.openId && this.editor.length === 0 ? 'insert' : mode
  }

  get openFile(): FileMeta | undefined {
    return this.files.find((f) => f.id === this.openId)
  }

  get savePending(): boolean {
    return this.#saver.pending
  }

  /** Saves the pending edit now. */
  flush(): Promise<void> {
    return this.#saver.flush()
  }

  async refresh(): Promise<void> {
    this.files = await this.#d.store.list()
    this.onFilesChanged?.()
  }

  /** Sets `busy` and returns the function that clears it. Opening or deleting a file waits until it is called. */
  #begin(): () => void {
    this.busy = true
    let end: (() => void) | undefined
    this.#work = new Promise((r) => (end = r))
    return () => {
      this.busy = false
      end?.()
    }
  }

  /**
   * Marks the session busy for work it doesn't run itself, such as a mixdown or a converting insert, and returns
   * the function that ends it. Files still open and save meanwhile. Null while it is already busy.
   */
  hold(): (() => void) | null {
    if (this.busy) return null
    this.busy = true
    return () => void (this.busy = false)
  }

  #load(audio: Audio): void {
    this.#loads++
    this.editor.load(audio)
  }

  /** Saves the open file's pending edit before another file takes its place. Throws `UnsavedFileError`. */
  async #saveOpen(): Promise<void> {
    await this.#work
    try {
      await this.flush()
    } catch (e) {
      const name = this.openFile?.name
      if (name === undefined) throw e
      throw new UnsavedFileError(name, e)
    }
  }

  /**
   * Opens a saved file, after any effect still running. Returns false if it no longer exists, or while an insert take
   * is fixed on the open one. An edit made to the open file while `id` is read is saved, and `id` read again, before it
   * loads. Throws `UnsavedFileError` when a save fails.
   */
  async open(id: string): Promise<boolean> {
    if (this.recordingTake) return false
    let rec
    // The saver holds one edit, so a late one is saved before `id` loads, where the next edit would replace it.
    do {
      await this.#saveOpen()
      rec = await this.#d.store.get(id)
    } while (this.#saver.pending)
    // A take can start during the awaits above.
    if (!rec || this.recordingTake) return false
    this.openId = id
    this.#load(rec.audio)
    if (!this.files.some((f) => f.id === id)) await this.refresh()
    return true
  }

  /**
   * Saves new audio as a file and opens it. Throws before storing anything from the Record press of an insert take
   * until it ends, or when the open file can't be saved. After the new file is stored, it stays listed but not open if an insert take has started,
   * or if an edit made meanwhile to the open file can't be saved, which also throws.
   */
  async create(name: string, audio: Audio): Promise<FileMeta> {
    this.#refuseDuringTake()
    await this.#saveOpen()
    // Again, since a take can start during the save.
    this.#refuseDuringTake()
    return this.#store(name, audio)
  }

  #refuseDuringTake(): void {
    if (this.recordingTake) throw new Error('Stop recording first.')
  }

  /** Stores audio as a new file and opens it. */
  async #store(name: string, audio: Audio): Promise<FileMeta> {
    const rec = await this.#d.store.create(name, audio)
    await this.#openStored(rec.id)
    return rec
  }

  /** Opens a file just stored, or only lists it when it can't open. */
  async #openStored(id: string): Promise<void> {
    try {
      if (!(await this.open(id))) await this.refresh()
    } catch (e) {
      // A failed list read must not take the place of the error from `open`.
      await this.refresh().catch(() => undefined)
      throw e
    }
  }

  /** Saves audio as a new file and lists it, leaving the open file open. Returns the new file's id. */
  async addFile(name: string, audio: Audio): Promise<string> {
    const rec = await this.#d.store.create(name, audio)
    await this.refresh()
    return rec.id
  }

  /** Saves audio as a new file under the next free take name, without opening it. Returns the name. */
  async addTake(audio: Audio): Promise<string> {
    const name = nextTakeName(this.files)
    await this.addFile(name, audio)
    return name
  }

  /** Creates an empty file in `format` and opens it. */
  async newFile(format: SampleFormat): Promise<FileMeta> {
    return this.create(nextUntitledName(this.files), silentAudio(format, 0))
  }

  /** Sets the format of new files, recordings and imports. */
  setDefaultFormat(format: SampleFormat): void {
    this.#d.defaultFormat = format
  }

  /** The format New Waveform starts with. */
  get defaultFormat(): SampleFormat {
    return this.#d.defaultFormat
  }

  /** Decodes a picked audio file and opens it. Returns the new file's name and id, and whether it opened. */
  async importFile(fileName: string, bytes: ArrayBuffer): Promise<{ name: string; id: string; opened: boolean }> {
    const audio = await this.#d.files.decode(bytes, this.#d.defaultFormat.sampleRate)
    const name = fileName.replace(/\.[^.]+$/, '')
    const { id } = await this.create(name, audio)
    return { name, id, opened: this.openId === id }
  }

  /**
   * Flushes the open file's pending edit before `id` is read. When that save fails, as with full storage, returns the
   * open file's name and a copy of the editor's audio to use in place of the stored ones. A copy, since a Draw stroke
   * writes the editor's arrays in place. Null when the stored file is up to date.
   */
  async #unsaved(id: string): Promise<{ name: string; audio: Audio } | null> {
    if (id !== this.openId) return null
    try {
      await this.flush()
      return null
    } catch (e) {
      const name = this.openFile?.name
      if (id !== this.openId || name === undefined) throw e
      const { format, data } = this.editor.audio
      return { name, audio: { format, data: data.map((c) => c.slice()) } }
    }
  }

  /** Downloads a file as WAV: the edited audio, or the raw recording. */
  async exportFile(id: string, raw: boolean): Promise<void> {
    const unsaved = await this.#unsaved(id)
    if (unsaved && !raw) return this.#d.files.download(exportFileName(unsaved.name, raw), unsaved.audio)
    const rec = await this.#d.store.get(id)
    if (!rec) return
    this.#d.files.download(exportFileName(rec.name, raw), raw ? rec.raw : rec.audio)
  }

  /**
   * The saved name and edited audio of a file, after flushing the open one's pending edit. When that fails, the open
   * file's audio comes from the editor. Null when it's gone.
   */
  async savedAudio(id: string): Promise<{ name: string; audio: Audio } | null> {
    const unsaved = await this.#unsaved(id)
    if (unsaved) return unsaved
    const rec = await this.#d.store.get(id)
    return rec ? { name: rec.name, audio: rec.audio } : null
  }

  /**
   * The open file's name and a copy of its selected frames in its own format, mono when one edited channel is selected.
   * Null when no file is open or nothing is selected.
   */
  selectionAudio(): { name: string; audio: Audio } | null {
    const name = this.openFile?.name
    if (name === undefined) return null
    const data = this.editor.selectedSamples()
    if (!data) return null
    const { format } = this.editor.audio
    return { name, audio: { format: data.length === 1 ? { ...format, channels: 1 } : format, data } }
  }

  /** Deletes the open file and drops its unsaved edit, then opens the first file left. Returns whether one opened. The caller confirms first. */
  async deleteOpen(): Promise<boolean> {
    if (this.recordingTake) return false
    await this.#work
    const id = this.openId
    if (!id) return false
    await this.removeFile(id)
    const next = this.files[0]
    return next ? this.open(next.id) : false
  }

  /**
   * Deletes a file without opening another. When it is the open one, nothing is open after, also when the store can't
   * remove it, which rejects.
   */
  async removeFile(id: string): Promise<void> {
    if (this.recordingTake) return
    await this.#work
    let dropped: Promise<void> | undefined
    if (id === this.openId) {
      dropped = this.#saver.cancel()
      // Closed at once, so no edit made while the file is removed saves it again.
      this.openId = null
      this.#load(silentAudio(this.#d.defaultFormat, 0))
    }
    try {
      // Not after the running save: removing the file stops a long one.
      await Promise.all([dropped, this.#d.store.remove(id)])
    } catch (e) {
      // The list redraws with the file no longer open. A failed list read must not take the place of this error.
      await this.refresh().catch(() => undefined)
      throw e
    }
    await this.refresh()
  }

  async rename(id: string, name: string): Promise<void> {
    await this.#d.store.rename(id, name)
    await this.refresh()
  }

  /** The open file's tempo, or the default with no file open. */
  get tempo(): Tempo {
    return this.openFile?.tempo ?? DEFAULT_TEMPO
  }

  /** Sets the open file's tempo, held to Edit Tempo's limits, and saves it with the file. */
  async setTempo(tempo: Tempo): Promise<void> {
    const id = this.openId
    if (!id) return
    const held = clampTempo(tempo)
    const meta = this.openFile
    if (meta) meta.tempo = held
    await this.#d.store.setTempo(id, held)
    await this.refresh()
  }

  /**
   * Fixes where a take goes, when Record is pressed: into the open file at the cursor or selection and channels as
   * they are now, or as a new take. Until `finishRecording` or `endTake`, an insert take blocks edits, Undo and file changes.
   */
  startTake(mode: TakeMode): void {
    this.#take = this.#target(mode)
  }

  /** Drops the take fixed by `startTake`, for one that never started or ended without `finishRecording`. */
  endTake(): void {
    this.#take = null
  }

  /** Whether an insert take is fixed on the open file, from the Record press until the take is kept or dropped. */
  get recordingTake(): boolean {
    return this.#take?.kind === 'insert'
  }

  #target(mode: TakeMode): TakeTarget {
    const format = this.recordFormat(mode)
    if (this.#recordMode(mode) !== 'insert' || !this.openId) return { kind: 'new', format }
    const { editor } = this
    const sel = editor.selection
    return {
      kind: 'insert',
      fileId: this.openId,
      at: sel?.start ?? editor.cursor,
      replaced: sel ? sel.end - sel.start : 0,
      lanes: [...editor.lanes],
      format,
    }
  }

  /** The format of the take fixed by `startTake`, or null with no take. */
  get takeFormat(): SampleFormat | null {
    return this.#take?.format ?? null
  }

  /** Where a recording will land, for drawing it live: in the open file, or as a new take. The started take's, if any. */
  liveLayout(mode: TakeMode): LiveLayout {
    const take = this.#take ?? this.#target(mode)
    if (take.kind === 'insert') {
      return { file: this.editor.data, at: take.at, replaced: take.replaced, lanes: take.lanes }
    }
    const { channels } = take.format
    return { file: [], at: 0, replaced: 0, lanes: Array.from({ length: channels }, (_, c) => c) }
  }

  /**
   * Inserts recorded blocks (one array per channel each) into the open file, or saves them as a new take, where
   * `startTake` fixed it, or where `mode` puts it now when no take was started. A new take's result has the stored
   * file's id and the take's audio, whichever file is open by then. When the open file's edit can't be saved, the take
   * is stored and listed and the result is `stored` with the reason it didn't open.
   */
  async finishRecording(chunks: readonly Channels[], mode: TakeMode): Promise<RecordResult> {
    const take = this.#take ?? this.#target(mode)
    this.#take = null
    const data = concat(chunks)
    const lengthSamples = data[0]?.length ?? 0
    if (lengthSamples === 0) return { kind: 'empty' }
    if (take.kind === 'insert' && take.fileId === this.openId) {
      const wasEmpty = this.editor.length === 0
      this.editor.insertAt(data, take.at, take.at + take.replaced, take.lanes)
      const into = { lengthSamples, id: take.fileId, sampleRate: this.editor.format.sampleRate }
      if (wasEmpty) return { kind: 'filled', name: this.openFile?.name ?? '', ...into }
      return { kind: 'inserted', ...into }
    }
    const name = nextTakeName(this.files)
    // Stored before the open file is saved: a take is kept even when that save fails.
    const audio = { format: take.format, data }
    const rec = await this.#d.store.create(name, audio)
    try {
      await this.#openStored(rec.id)
    } catch (e) {
      if (e instanceof UnsavedFileError) return { kind: 'stored', name, id: rec.id, audio, reason: e.message }
      throw e
    }
    return { kind: 'created', name, id: rec.id, audio }
  }

  /**
   * Runs `finish`, which puts a recorded take into a file, and resolves once that file is stored. A new take, `created`
   * or `stored`, is stored already. A take put into a file flushes the open one, and rejects when that save fails.
   * Rejects when the file holding the take, named by the result's `id`, was deleted elsewhere. An `empty` result
   * checks no file.
   */
  async storeTake(finish: () => Promise<RecordResult>): Promise<RecordResult> {
    const result = await finish()
    if (result.kind === 'empty') return result
    // A take put into an open file is only autosaved later.
    if (result.kind === 'inserted' || result.kind === 'filled') await this.flush()
    if (await this.#d.store.has(result.id)) return result
    if (result.id === this.openId) {
      throw new Error(
        'The file this take went into was deleted. To keep the take, before you reload: Edit > Select Entire Wave, Edit > Copy, File > New at the same sample rate, Edit > Paste.',
      )
    }
    const take = 'name' in result ? `The take “${result.name}”` : 'The file this take went into'
    throw new Error(`${take} was deleted before it finished saving.`)
  }

  /**
   * Runs effect steps, each with its own settings, on the selection or the whole file. A chain that starts with a
   * generator puts its output at the cursor or in place of the selection instead, and runs on an empty open file.
   * Returns the time taken in ms, or null if it couldn't start or was cancelled through `signal`. A cancelled run
   * leaves the audio and undo history as they were. `onProgress` gets the fraction done, 0..1. `busy` is set before the first await.
   * `viewEnd` is the frame after the last one on screen: a lone Echo step with Continue Beyond Selection also runs
   * over the frames from the selection's end up to it, as Cool Edit does, without changing the length. It can be a
   * fraction, which is rounded up to a whole frame.
   * `crossfadeMs` crossfades the output's edges into the audio around it when every step is one Cool Edit crossfades
   * and the length stays the same. An edge at the file's start or end isn't faded.
   */
  async runEffect(
    steps: readonly EffectStep[],
    opts: {
      signal?: AbortSignalLike
      onProgress?: (fraction: number) => void
      viewEnd?: number
      crossfadeMs?: number
    } = {},
  ): Promise<number | null> {
    const generate = isGeneratorChain(steps)
    if (this.busy || this.recordingTake || (generate ? !this.openId : !this.editor.length)) return null
    const { signal, onProgress } = opts
    if (signal?.aborted) return null
    const end = this.#begin()
    let stale = false
    try {
      const start = this.#d.clock()
      const { runChain } = this.#d
      const { sampleRate } = this.editor.format
      const { chain, after } = this.#continueEcho(
        this.#withEdges(
          this.#withStart(steps, this.editor.target().start),
          this.editor.target().start,
          this.editor.target().end,
        ),
        opts.viewEnd,
      )
      const run = (fn: (clip: Float32Array[]) => Promise<Float32Array[]>) =>
        generate ? this.editor.generate(fn) : this.editor.process(fn, after)
      const { start: from, end: to } = this.editor.target()
      const fade =
        generate ||
        opts.crossfadeMs === undefined ||
        !steps.length ||
        !steps.every((s) => CROSSFADED_EFFECTS.has(s.effect))
          ? 0
          : crossfadeFrames(opts.crossfadeMs, sampleRate, to - from)
      const atStart = from > 0
      const atEnd = to < this.editor.length
      const loads = this.#loads
      await run(async (clip) => {
        const out = await runChain(clip, sampleRate, chain, signal, onProgress)
        if (signal?.aborted) throw cancelled()
        if (this.#loads !== loads) {
          stale = true
          throw cancelled()
        }
        if (!fade || out.some((c, i) => c.length !== clip[i].length)) return out
        return out.map((c, i) => crossfadeEdges(clip[i], c, fade, atStart, atEnd))
      })
      return this.#d.clock() - start
    } catch (e) {
      if (isAbortError(e) && (signal?.aborted || stale)) return null
      throw e
    } finally {
      end()
    }
  }

  #continueEcho(steps: readonly EffectStep[], viewEnd = 0): { chain: readonly EffectStep[]; after: number } {
    const [step] = steps
    const sel = this.editor.selection
    if (steps.length !== 1 || step.effect !== 'echo' || !step.params.continueBeyondSelection || !sel)
      return { chain: steps, after: 0 }
    const after = Math.max(0, Math.min(this.editor.length, Math.ceil(viewEnd)) - sel.end)
    return { chain: [{ ...step, selectionFrames: sel.end - sel.start }], after }
  }

  /**
   * Gives each FFT Filter, Dynamics and Dynamic Delay step the edited channels' frames from `end`, as many as the chain
   * reads past the selection, and each Dynamic Delay step the frames before `start` it reads, so they see the file
   * around the selection, as in Cool Edit.
   */
  #withEdges(steps: readonly EffectStep[], start: number, end: number): readonly EffectStep[] {
    const frames = chainTailFrames(steps, this.editor.format.sampleRate)
    if (!frames) return steps
    const { data, lanes } = this.editor
    const tail = lanes.map((i) => data[i].slice(end, end + frames))
    const before = chainHeadFrames(steps)
    const head = lanes.map((i) => data[i].slice(Math.max(0, start - before), start))
    return steps.map((s) => {
      if (s.effect === 'dynamic-delay') return { ...s, head, tail }
      return s.effect === 'fft-filter' || s.effect === 'dynamics' ? { ...s, tail } : s
    })
  }

  /** Gives each Stretch step the first frame of what it runs on, which Pitch Shift's rounding reads. */
  #withStart(steps: readonly EffectStep[], startFrame: number): readonly EffectStep[] {
    return steps.map((s) => (s.effect === 'stretch' ? { ...s, startFrame } : s))
  }

  /**
   * Runs effect steps on a copy of the selection, or the whole file, cut to its first `maxSeconds`, for Preview. Every
   * channel comes back, with the ones not being edited left dry. The file, undo, and `busy` are left alone. Returns
   * null when there's no audio, or when a newer preview started before this one finished (that aborts this one).
   */
  async preview(steps: readonly EffectStep[], maxSeconds: number): Promise<Channels | null> {
    const { editor } = this
    if (!editor.length) return null
    const { sampleRate } = editor.format
    const { start, end } = editor.target()
    const stop = Math.min(end, start + Math.max(1, Math.round(maxSeconds * sampleRate)))
    const all: Float32Array[] = editor.data.map((c) => c.slice(start, stop))
    const { lanes } = editor
    this.#previewAbort?.abort()
    const abort = abortable()
    this.#previewAbort = abort
    let out: Float32Array[] | null = null
    try {
      out = steps.length
        ? await this.#d.runChain(
            lanes.map((i) => all[i]),
            sampleRate,
            this.#withEdges(this.#withStart(steps, start), start, stop),
            abort.signal,
          )
        : null
    } catch (e) {
      if (isAbortError(e)) return null
      throw e
    } finally {
      if (this.#previewAbort === abort) this.#previewAbort = null
    }
    if (abort.signal.aborted) return null
    if (out) lanes.forEach((ch, k) => (all[ch] = out[k]))
    const frames = Math.max(...all.map((c) => c.length))
    return all.map((c) => (c.length === frames ? c : fit(c, frames)))
  }

  /** A copy of every channel over the selection, or the whole file when nothing is selected. Empty with no audio. */
  targetAudio(): Channels {
    const { start, end } = this.editor.target()
    return this.editor.data.map((c) => c.slice(start, end))
  }

  /** Stops the preview still rendering, if any. It resolves to null. */
  cancelPreview(): void {
    this.#previewAbort?.abort()
    this.#previewAbort = null
  }

  /** Every file, for the wave lists of the multitrack effects. The open file shows its current format. */
  waveSources(): WaveSource[] {
    return this.files.map(({ id, name, format }) => ({
      id,
      name,
      format: id === this.openId ? this.editor.format : format,
    }))
  }

  /**
   * Runs a multitrack effect on whole files, the open one with its unsaved edits, and saves each output wave as a new
   * file named from `outputNames`, in the first source's rate and resolution. The sources are matched by
   * `matchInputs`: the first source's length, stereo when any source is stereo. The open file stays open. Returns the
   * time taken and the new files, or null when the sources or names don't fit the effect, a file is missing, the first
   * source is empty, an effect is running, or the run was cancelled. Throws when the sample rates differ.
   */
  async runMulti(
    step: MultiStep,
    sourceIds: readonly string[],
    outputNames: readonly string[],
    opts: { signal?: AbortSignalLike } = {},
  ): Promise<{ elapsedMs: number; files: FileMeta[] } | null> {
    const { signal } = opts
    if (this.busy || signal?.aborted || sourceIds.length !== multiInputCount(step)) return null
    const end = this.#begin()
    try {
      const start = this.#d.clock()
      const sources = await this.#loadSources(sourceIds)
      if (!sources) return null
      const [first] = sources
      const { sampleRate, bits } = first.format
      if (outputNames.length !== multiOutputCount(step, sampleRate)) return null
      const waves = await this.#runMulti(step, sources, Infinity, signal)
      if (signal?.aborted) return null
      const format: SampleFormat = { sampleRate, bits, channels: waves[0]?.length === 2 ? 2 : 1 }
      const files: FileMeta[] = []
      for (const [k, data] of waves.entries()) files.push(await this.#d.store.create(outputNames[k], { format, data }))
      await this.refresh()
      return { elapsedMs: this.#d.clock() - start, files }
    } catch (e) {
      if (isAbortError(e) && signal?.aborted) return null
      throw e
    } finally {
      end()
    }
  }

  /**
   * Runs a multitrack effect on the first `maxSeconds` of the sources, for Preview, and returns every output wave.
   * Files and `busy` are left alone. Returns null when `runMulti` would, or when a newer preview started first.
   */
  async previewMulti(step: MultiStep, sourceIds: readonly string[], maxSeconds: number): Promise<Channels[] | null> {
    if (sourceIds.length !== multiInputCount(step)) return null
    this.#previewAbort?.abort()
    const abort = abortable()
    this.#previewAbort = abort
    try {
      const sources = await this.#loadSources(sourceIds)
      if (!sources || abort.signal.aborted) return null
      const frames = Math.max(1, Math.round(maxSeconds * sources[0].format.sampleRate))
      const waves = await this.#runMulti(step, sources, frames, abort.signal)
      return abort.signal.aborted ? null : waves
    } catch (e) {
      if (isAbortError(e)) return null
      throw e
    } finally {
      if (this.#previewAbort === abort) this.#previewAbort = null
    }
  }

  /**
   * The source at `index`, dry, matched to the others as `previewMulti` matches them, over the first `maxSeconds`:
   * what Bypass plays. Null when a file is missing or the first source is empty.
   */
  async previewSource(sourceIds: readonly string[], index: number, maxSeconds: number): Promise<Channels | null> {
    const sources = await this.#loadSources(sourceIds)
    if (!sources || index < 0 || index >= sources.length) return null
    const frames = Math.max(1, Math.round(maxSeconds * sources[0].format.sampleRate))
    const cut = sources.map((a) => ({
      sampleRate: a.format.sampleRate,
      data: a.data.map((c) => (c.length > frames ? c.subarray(0, frames) : c)),
    }))
    return matchInputs(cut)[index]
  }

  /** The audio of each id, the open file from the editor and the others from the store. Null when one is missing or
   * the first is empty. */
  async #loadSources(ids: readonly string[]): Promise<Audio[] | null> {
    const loaded = new Map<string, Audio | undefined>()
    for (const id of ids) {
      if (loaded.has(id)) continue
      loaded.set(id, id === this.openId ? this.editor.audio : (await this.#d.store.get(id))?.audio)
    }
    const sources = ids.map((id) => loaded.get(id))
    if (sources.some((a) => !a) || !sources[0]?.data[0]?.length) return null
    return sources as Audio[]
  }

  async #runMulti(
    step: MultiStep,
    sources: readonly Audio[],
    maxFrames: number,
    signal?: AbortSignalLike,
  ): Promise<Float32Array[][]> {
    const cut = sources.map((a) => ({
      sampleRate: a.format.sampleRate,
      data: a.data.map((c) => (c.length > maxFrames ? c.subarray(0, maxFrames) : c)),
    }))
    const inputs = matchInputs(cut)
    const { sampleRate } = cut[0]
    if (signal?.aborted) throw cancelled()
    const run = this.#d.runMulti ?? (async (i, sr, s) => processMulti(i, sr, s))
    const waves = await run(inputs, sampleRate, step, signal)
    if (signal?.aborted) throw cancelled()
    return waves
  }

  /**
   * Converts the whole open file's rate, channels and resolution as one undo step, then autosaves it like an edit.
   * Returns false when no file is open or an effect is running.
   */
  convertSampleType(opts: ConvertOptions): boolean {
    if (this.busy || this.recordingTake || !this.openId) return false
    this.editor.replaceAudio(convertAudio(this.editor.audio, opts))
    return true
  }

  /**
   * Edit > Adjust Sample Rate: changes the open file's rate without resampling, so it plays faster or slower, as one
   * undo step, then autosaves it like an edit. Returns false when no file is open, an effect is running, or the rate
   * is the same.
   */
  adjustSampleRate(sampleRate: number): boolean {
    if (this.busy || this.recordingTake || !this.openId) return false
    return this.editor.setSampleRate(sampleRate)
  }

  /** Starts a Draw stroke from the phase plot on the open stereo file. False when none is open or an effect runs. */
  beginDraw(): boolean {
    if (this.busy || this.recordingTake || !this.openId) return false
    return this.editor.beginDraw()
  }

  /** Writes one (left, right) frame of the stroke. False at the file end. */
  drawFrame(left: number, right: number): boolean {
    return this.editor.drawFrame(left, right)
  }

  /** Ends the stroke as one undo step, selects what it wrote, and returns the frame count. */
  endDraw(): number {
    return this.editor.endDraw()
  }

  actionState(): ActionState {
    const e = this.editor
    return {
      busy: this.busy,
      recording: this.recordingTake,
      hasAudio: e.length > 0,
      hasSelection: !!e.selection,
      fileOpen: !!this.openId,
      hasClipboard: !!e.clipboard?.length,
      canUndo: e.canUndo,
      canRedo: e.canRedo,
      stereo: e.format.channels === 2,
    }
  }
}

function cancelled(): Error {
  const e = new Error('The effect was cancelled.')
  e.name = 'AbortError'
  return e
}
