// The Multitrack View's block edits, session files, mixdowns and recordings. Each one changes the session, then
// redraws and schedules the autosave. main.ts builds it with the session, the views and the file adapters.

import type { ConformRunner, MixRunner } from '../../application/ports.ts'
import type { SessionDisk } from '../../application/session-files.ts'
import type { Multitrack } from '../../application/multitrack.ts'
import type { RecordResult, Session } from '../../application/session.ts'
import { notOpenedMessage } from '../../application/take-recovery.ts'
import type { Audio, Channels } from '../../domain/audio.ts'
import { tracksInMix } from '../../domain/multitrack.ts'
import type { CrossfadeKind } from '../../domain/multitrack-crossfade.ts'
import { errorText } from '../../domain/error-text.ts'
import type { openProcessing } from '../processing/processing-dialog.ts'
import { pyramidFor } from '../edit-view/peak-pyramid.ts'
import type { Transport } from '../edit-view/transport.ts'
import type { LoopDuplicateOptions } from './loop-duplicate-dialog.ts'
import { trackList } from './track-fx.ts'

export interface MultitrackActionsDeps {
  multitrack: Pick<
    Multitrack,
    | 'crossfade'
    | 'loopDuplicate'
    | 'selected'
    | 'session'
    | 'undo'
    | 'close'
    | 'mixDown'
    | 'bounce'
    | 'hasBlocks'
    | 'staleFx'
    | 'emptyTrack'
    | 'insert'
    | 'hasRoomFor'
    | 'record'
    | 'currentTrack'
    | 'cursor'
    | 'position'
  >
  session: Pick<Session, 'create' | 'finishRecording' | 'openFile' | 'openId' | 'files' | 'busy' | 'hold'>
  sessionDisk: Pick<SessionDisk, 'open' | 'save'>
  /** The audio of the open file in the Edit View. */
  editAudio: () => Audio
  /** Whether a take records or waits for the mic, when no mix may start. */
  transport: Pick<Transport, 'recording' | 'arming'>
  volumeEnvelopesShown: () => boolean
  /** Shows the volume envelopes and keeps their buttons and the saved layout in step. */
  showVolumeEnvelopes: () => void
  stopPlayback: () => void
  /** Waits for the background mix of every track whose effects rack is out of date. */
  renderTrackFx: () => Promise<void>
  /** Mixes the session down, for the three mix commands. */
  runMix: MixRunner
  /** Resamples a file to the session's rate, for Insert in Multitrack. */
  runConform: ConformRunner
  /** The busy cursor wrapper from `createBusy`. */
  busy: <T>(work: () => Promise<T>) => Promise<T>
  openProcessing: typeof openProcessing
  /** Redraws the session. */
  render: () => void
  updateButtons: () => void
  updateTrackControls: () => void
  scheduleSave: () => void
  fileOpened: () => void
  showMultitrack: (on: boolean) => void
  downloadMixdown: (audio: Audio) => void
  openLoopDuplicateDialog: (o: LoopDuplicateOptions) => void
  setStatus: (text: string) => void
  /** Asks whether to close the session and remove the named files from this browser. */
  confirmCloseWaves: (names: string[]) => boolean | Promise<boolean>
  /** Removes a file from the Files tab and this browser, without opening another. */
  removeFile: (id: string) => Promise<void>
  /** Opens a file from the Files tab in the Edit View, as a click on its row does. */
  openFileById: (id: string) => Promise<void>
}

export interface MultitrackActions {
  /** Runs a block edit and, when it changed the session, redraws and saves it. */
  editBlocks: (edit: () => boolean | void) => void
  crossfadeBlocks: (kind: CrossfadeKind) => void
  openLoopDuplicate: () => void
  undo: () => void
  /** Close Session: empties the session's tracks. The files in the Files tab stay. */
  close: () => void
  /** Close Session and Its Waveforms: closes the session, then removes the Files tab files its blocks read. */
  closeWithWaves: () => Promise<void>
  openSession: () => Promise<void>
  saveSession: () => Promise<void>
  /** Mix Down to File: the session, or its selected blocks, mixed into a new file that opens in the Edit View. */
  mixDownToFile: (o: { selectedOnly?: boolean; mono?: boolean }) => Promise<void>
  /** Mix Down to Empty Track: the mix goes into a new block on the first empty track. */
  bounceToEmptyTrack: (o: { selectedOnly?: boolean; mono?: boolean }) => Promise<void>
  /** Save Mixdown As: downloads the whole session mixed to a stereo 32-bit float WAV. */
  saveMixdown: () => Promise<void>
  /** Saves a take recorded in the Multitrack View as a new file and places it at the cursor on every armed track. */
  recordedIntoTracks: (chunks: readonly Channels[]) => Promise<RecordResult>
  /** Inserts the file open in the Edit View, converted to the session's rate. True when a block was added. */
  insertOpenFile: () => Promise<boolean>
  /** A file dropped from the Files tab: opens it, then inserts it on `track` at `frame`. */
  insertFileAt: (id: string, track: number, frame: number) => Promise<void>
}

const NO_ROOM = 'No track has room for this file.'

/** What to add to a mix's status when tracks with an effects rack were mixed without it. */
function dryNote(tracks: readonly number[]): string {
  if (tracks.length === 0) return ''
  const verb = tracks.length === 1 ? 'was' : 'were'
  return ` The effects rack was not applied, so ${trackList(tracks)} ${verb} mixed dry.`
}

export function createMultitrackActions(deps: MultitrackActionsDeps): MultitrackActions {
  const { multitrack, session, setStatus } = deps

  function editBlocks(edit: () => boolean | void) {
    if (edit() === false) return
    deps.render()
    deps.updateButtons()
    deps.scheduleSave()
  }

  /** Crossfade, then shows the volume envelopes if they're hidden, as Cool Edit does, so the new points can be seen. */
  function crossfadeBlocks(kind: CrossfadeKind) {
    editBlocks(() => {
      const done = multitrack.crossfade(kind)
      if (done && !deps.volumeEnvelopesShown()) deps.showVolumeEnvelopes()
      return done
    })
  }

  function openLoopDuplicate() {
    const first = multitrack.selected[0]
    if (!first) return
    deps.openLoopDuplicateDialog({
      sampleRate: multitrack.session.sampleRate,
      blockFrames: first.length,
      apply: (times, spacing) => editBlocks(() => multitrack.loopDuplicate(times, spacing)),
    })
  }

  function undo() {
    if (!multitrack.undo()) return
    deps.render()
    deps.updateButtons()
    deps.scheduleSave()
  }

  function close() {
    deps.stopPlayback()
    multitrack.close()
    deps.updateTrackControls()
    deps.render()
    deps.updateButtons()
    deps.scheduleSave()
  }

  async function closeWithWaves() {
    // A file inserted more than once has later blocks keyed `<id>#2`, `<id>#3`, and so on.
    const used = new Set(multitrack.session.tracks.flatMap((t) => t.blocks.map((b) => b.source.replace(/#\d+$/, ''))))
    const files = session.files.filter((f) => used.has(f.id))
    if (files.length > 0 && !(await deps.confirmCloseWaves(files.map((f) => f.name)))) return
    close()
    if (files.length === 0) return
    const failed: string[] = []
    for (const f of files) {
      try {
        await deps.removeFile(f.id)
      } catch (e) {
        failed.push(`${f.name}: ${errorText(e)}`)
      }
    }
    try {
      const next = session.files[0]
      if (!session.openFile?.id && next) await deps.openFileById(next.id)
    } finally {
      deps.render()
      deps.updateButtons()
      if (failed.length > 0) setStatus(`Couldn't remove ${failed.join('; ')}`)
    }
  }

  async function openSession() {
    deps.stopPlayback()
    const result = await deps.sessionDisk.open()
    if (result.kind === 'cancelled') return
    deps.updateTrackControls()
    deps.render()
    deps.updateButtons()
    deps.scheduleSave()
    const notes = [
      result.missing.length > 0 ? `Missing: ${result.missing.join(', ')}` : `Opened ${result.name}`,
      result.unlinked ? `Not added to the Files tab, so storage may be full: ${result.unlinked.join(', ')}` : '',
    ]
    setStatus(notes.filter(Boolean).join('. '))
  }

  async function saveSession() {
    const result = await deps.sessionDisk.save()
    if (result.kind === 'cancelled') return
    deps.scheduleSave()
    deps.updateButtons()
    if (result.kind === 'written') setStatus(`Saved “${result.name}” and ${result.waves} waves to ${result.folder}.`)
    else if (result.kind === 'downloaded') setStatus(`Downloaded “${result.name}” and ${result.waves} waves.`)
  }

  const mixDownFailed = (e: unknown) => setStatus(`Mix down failed: ${errorText(e)}`)

  let mixes = 0

  /** Holds the session for a long command. Null, with the reason shown where there is one, when it can't start. */
  function holdSession(): (() => void) | null {
    if (deps.transport.recording || deps.transport.arming) {
      setStatus('Stop recording first.')
      return null
    }
    const release = session.hold()
    if (release) deps.updateButtons()
    return release
  }

  /**
   * Runs one mix command at a time, with the session busy and the processing dialog up: it waits for the background
   * mix, runs `mix`, and hands the result to `use` once the dialog is down, with a note on any track mixed dry. Cancel
   * skips `use`.
   */
  async function withMix<T>(
    mix: (signal: AbortSignal, onProgress: (fraction: number) => void, run: MixRunner) => Promise<T>,
    use: (result: T, note: string) => void | Promise<void>,
  ) {
    const release = holdSession()
    if (!release) return
    const run = ++mixes
    deps.stopPlayback()
    setStatus('Mix down…')
    const abort = new AbortController()
    let rendering: Promise<void> | undefined
    const dialog = deps.openProcessing('Mix Down', () => {
      abort.abort()
      dialog.close()
      setStatus('Mix down cancelled.')
      // A render still going writes its own status, so this one is set again after it, unless it failed.
      void rendering?.then(() => {
        if (run === mixes && multitrack.staleFx().length === 0) setStatus('Mix down cancelled.')
        return undefined
      })
    })
    try {
      let dry: number[] = []
      const runner: MixRunner = (request, signal, onProgress) => {
        // A rack is left out when its render failed or never ran, and by a mix of selected blocks.
        const { tracks } = request.session
        dry = tracksInMix(request).filter((i) => tracks[i].fx?.length && !request.wet?.has(tracks[i]))
        return deps.runMix(request, signal, onProgress)
      }
      const result = await deps.busy(async () => {
        abort.signal.throwIfAborted()
        // The background mix goes on after a Cancel; only the wait for it ends.
        const cancelled = new Promise<never>((_, reject) =>
          abort.signal.addEventListener('abort', () => reject(abort.signal.reason)),
        )
        rendering = deps.renderTrackFx()
        await Promise.race([rendering, cancelled])
        rendering = undefined
        abort.signal.throwIfAborted()
        setStatus('Mix down…')
        return mix(abort.signal, dialog.progress, runner)
      })
      dialog.close()
      if (!abort.signal.aborted) await use(result, dryNote(dry))
    } catch (e) {
      if (!abort.signal.aborted) mixDownFailed(e)
    } finally {
      dialog.close()
      release()
      deps.updateButtons()
    }
  }

  const mixDownDone = (since: number, note: string) =>
    setStatus(`Mix down done in ${Math.round(performance.now() - since)} ms.${note}`)

  async function mixDownToFile(o: { selectedOnly?: boolean; mono?: boolean }) {
    if (!multitrack.hasBlocks(o.selectedOnly)) return
    await withMix(
      (signal, onProgress, run) => multitrack.mixDown(o, run, signal, onProgress),
      async (audio, note) => {
        if (!audio) return
        const f = await session.create('Mixdown', audio)
        if (session.openId !== f.id) return setStatus(`Added “${f.name}” to the Files tab.${note}`)
        deps.fileOpened()
        deps.showMultitrack(false)
        setStatus(`Created “${f.name}”.${note}`)
      },
    )
  }

  async function bounceToEmptyTrack(o: { selectedOnly?: boolean; mono?: boolean }) {
    if (session.busy) return
    const refusal = () => (multitrack.emptyTrack() < 0 ? 'No empty track to mix down to.' : 'Nothing to mix down.')
    if (multitrack.emptyTrack() < 0 || !multitrack.hasBlocks(o.selectedOnly)) return setStatus(refusal())
    const since = performance.now()
    await withMix(
      (signal, onProgress, run) => multitrack.bounce(o, run, signal, onProgress),
      (done, note) =>
        editBlocks(() => {
          if (done) {
            deps.updateTrackControls()
            mixDownDone(since, note)
          } else setStatus(refusal())
          return done
        }),
    )
  }

  async function saveMixdown() {
    if (!multitrack.hasBlocks()) return
    const since = performance.now()
    await withMix(
      (signal, onProgress, run) => multitrack.mixDown({}, run, signal, onProgress),
      (audio, note) => {
        if (!audio) return
        deps.downloadMixdown(audio)
        mixDownDone(since, note)
      },
    )
  }

  async function recordedIntoTracks(chunks: readonly Channels[]): Promise<RecordResult> {
    const result = await session.finishRecording(chunks, 'tracks')
    if (result.kind !== 'created' && result.kind !== 'stored') return result
    const { id, name, audio } = result
    if (session.openId === id) deps.fileOpened()
    const why = result.kind === 'stored' ? ` ${notOpenedMessage(result.reason)}` : ''
    if (multitrack.record(id, name, audio).length === 0) {
      setStatus(`Saved “${name}”. No track is armed.${why}`)
      return result
    }
    deps.scheduleSave()
    deps.render()
    deps.updateTrackControls()
    deps.updateButtons()
    setStatus(`Recorded “${name}” into the armed tracks.${why}`)
    return result
  }

  /** Adds the block, from `converted` when the audio was resampled for it, and shows the Multitrack View. */
  function placeInserted(
    id: string,
    name: string,
    audio: Audio,
    converted?: Channels,
    at?: Multitrack['position'],
  ): boolean {
    if (!multitrack.insert(id, name, audio, converted, at)) {
      setStatus(NO_ROOM)
      return false
    }
    deps.scheduleSave()
    deps.showMultitrack(true)
    return true
  }

  /** Converts `audio` to the session's rate with the processing dialog up, then inserts it unless cancelled. */
  async function convertAndInsert(id: string, name: string, audio: Audio): Promise<boolean> {
    const release = holdSession()
    if (!release) return false
    deps.stopPlayback()
    // The keyboard reaches the Sel boxes during the conversion, so the block's place is fixed here.
    const at = multitrack.position
    // Closing or opening a session keeps the session object and gives it new tracks.
    const { tracks, sampleRate } = multitrack.session
    const abort = new AbortController()
    const dialog = deps.openProcessing('Insert in Multitrack', () => {
      abort.abort()
      dialog.close()
      setStatus('Insert cancelled.')
    })
    let converted: Channels
    try {
      converted = await deps.busy(async () => {
        const channels = await deps.runConform(audio, sampleRate, abort.signal, dialog.progress)
        // The block's first draw needs each channel's peaks. A task apiece keeps the page answering on a long file.
        for (const channel of channels) {
          await new Promise((resolve) => setTimeout(resolve))
          pyramidFor(channel)
        }
        return channels
      })
    } catch (e) {
      if (!abort.signal.aborted) setStatus(`Insert failed: ${errorText(e)}`)
      return false
    } finally {
      dialog.close()
      release()
      deps.updateButtons()
    }
    if (abort.signal.aborted || multitrack.session.tracks !== tracks) return false
    return placeInserted(id, name, audio, converted, at)
  }

  /** Inserts the open file. `stopSameRate` stops playback when no conversion is needed, as a converting one always does. */
  async function insertEditFile(stopSameRate: boolean): Promise<boolean> {
    const f = session.openFile
    if (!f) return false
    const audio = deps.editAudio()
    if (audio.format.sampleRate === multitrack.session.sampleRate) {
      if (stopSameRate) deps.stopPlayback()
      return placeInserted(f.id, f.name, audio)
    }
    if (!multitrack.hasRoomFor(audio)) {
      setStatus(NO_ROOM)
      return false
    }
    return convertAndInsert(f.id, f.name, audio)
  }

  async function insertFileAt(id: string, track: number, frame: number) {
    if (session.busy) return
    // Opening the file that is already open would reload it and clear its undo.
    if (session.openFile?.id !== id) await deps.openFileById(id)
    // A mix may have started while the file opened.
    if (session.busy || session.openFile?.id !== id) return
    const was = { track: multitrack.currentTrack, cursor: multitrack.cursor }
    const { tracks } = multitrack.session
    multitrack.currentTrack = track
    multitrack.cursor = frame
    // A session closed or opened meanwhile keeps its own cursor and track.
    if ((await insertEditFile(false)) || multitrack.session.tracks !== tracks) return
    multitrack.currentTrack = was.track
    multitrack.cursor = was.cursor
    deps.render()
  }

  return {
    editBlocks,
    crossfadeBlocks,
    openLoopDuplicate,
    undo,
    close,
    closeWithWaves,
    openSession,
    saveSession,
    mixDownToFile,
    bounceToEmptyTrack,
    saveMixdown,
    recordedIntoTracks,
    insertOpenFile: () => insertEditFile(true),
    insertFileAt,
  }
}
