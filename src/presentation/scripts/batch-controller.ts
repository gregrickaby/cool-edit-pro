// Runs Batch Process: opens the dialog for a script, then plays the script on each picked file and saves the result.
// main.ts builds it with the open wave, the script host and the file adapters.

import { errorText } from '../../domain/error-text.ts'
import type { AudioCodec } from '../../application/audio-codec.ts'
import { runBatch } from '../../application/batch-run.ts'
import { createPendingWrites, type PendingWrites } from '../../application/pending-writes.ts'
import type { AbortSignalLike, SessionFiles } from '../../application/ports.ts'
import { ScriptPlayer } from '../../application/script-player.ts'
import { createScriptHost, unattended, type ScriptHostDeps } from '../../application/script-host.ts'
import type { Session } from '../../application/session.ts'
import type { Audio, SampleFormat } from '../../domain/audio.ts'
import { batchOutputName } from '../../domain/batch.ts'
import type { Script } from '../../domain/script.ts'
import { openBatch, type BatchFile, type BatchRequest } from './batch-dialog.ts'
import { batchStatus } from './batch-model.ts'
import type { ProcessingHandle } from '../processing/processing-dialog.ts'
import type { ScriptsSession } from './scripts-dialog.ts'
import { SCRIPT_EDIT_VIEW_ONLY } from './scripts-model.ts'

const BATCH_PLAY_OPTIONS = { pauseAtDialogs: false, alertWhenComplete: false, relativeToCursor: false }

export interface BatchControllerDeps {
  session: Pick<
    Session,
    'busy' | 'openId' | 'files' | 'defaultFormat' | 'editor' | 'importFile' | 'removeFile' | 'open'
  >
  scriptsSession: ScriptsSession
  sessionFiles: Pick<SessionFiles, 'folders' | 'openFolder' | 'list' | 'write' | 'download'>
  scriptHostDeps: ScriptHostDeps
  multitrackShown: () => boolean
  waveMaxBytes: number
  pickFiles: (accept: string, maxBytes: number) => Promise<BatchFile[]>
  supportedCodecs: () => Promise<readonly AudioCodec[]>
  encode: (audio: Audio, codec: AudioCodec, signal?: AbortSignalLike) => Promise<Uint8Array>
  encodeWav: (audio: Audio) => Uint8Array
  decodeFormat: (bytes: Uint8Array, rate: number) => Promise<SampleFormat>
  stopPlayback: () => void
  /** Shows the progress window; `cancel` runs when the user cancels it. */
  openProcessing: (title: string, cancel: () => void) => ProcessingHandle
  /** Redraws the open wave and the Files tab after a file opened or closed. */
  fileOpened: () => void
  render: () => void
  refreshScripts: () => void
  setStatus: (text: string) => void
  /** Counts each output while it is encoded and written. */
  writes?: PendingWrites
}

export interface BatchController {
  /** Opens the Batch Process dialog for a script. */
  openDialog: (script: Script) => void
  /** Runs a request from the dialog. */
  start: (request: BatchRequest) => Promise<void>
  /** Stops the batch that is running, if one is. */
  abort: () => void
}

export function createBatchController(deps: BatchControllerDeps): BatchController {
  const { session, scriptsSession, sessionFiles, setStatus, writes = createPendingWrites() } = deps
  let batchAbort: AbortController | null = null

  function openDialog(script: Script) {
    if (deps.multitrackShown()) return setStatus(SCRIPT_EDIT_VIEW_ONLY)
    openBatch({
      script,
      folders: sessionFiles.folders,
      pickFiles: deps.pickFiles,
      maxBytes: deps.waveMaxBytes,
      openFolder: () => sessionFiles.openFolder(null, true),
      supported: deps.supportedCodecs,
      decodeFormat: (bytes) => deps.decodeFormat(bytes, session.defaultFormat.sampleRate),
      begin: (request) => void start(request),
      status: setStatus,
    })
  }

  async function start(req: BatchRequest) {
    if (deps.multitrackShown()) return setStatus(SCRIPT_EDIT_VIEW_ONLY)
    if (session.busy || scriptsSession.playing || batchAbort) return setStatus('Wait for the running effect or script.')
    deps.stopPlayback()
    scriptsSession.playing = true
    deps.refreshScripts()
    const before = session.openId
    const abort = new AbortController()
    batchAbort = abort
    const dialog = deps.openProcessing(`Batch: ${req.script.title}`, () => abort.abort())
    let player: ScriptPlayer | null = null
    let tempId: string | null = null
    let existing: Promise<Set<string>> | null = null
    let reason = ''
    // Alerts would stop the batch until someone clicks them, so a failing script's message becomes its reason.
    const host = createScriptHost({
      ...unattended(deps.scriptHostDeps),
      alert: (message) => {
        reason = message
      },
    })
    const { codec } = req.format
    const encode = (audio: Audio, signal: AbortSignalLike) =>
      codec ? deps.encode(audio, codec, signal) : Promise.resolve(deps.encodeWav(audio))
    const sources = req.files.map((f) => ({ ...f, output: batchOutputName(f.name, req.template) }))
    try {
      const summary = await runBatch(
        sources,
        {
          open: async (source) => {
            const bytes = await source.read()
            const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
            const buffer = whole
              ? bytes.buffer
              : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
            const { id, opened } = await session.importFile(source.name, buffer as ArrayBuffer)
            if (!opened) throw new Error('The file was added to the Files tab but couldn’t open.')
            tempId = id
            deps.fileOpened()
            deps.render()
          },
          play: async () => {
            reason = ''
            player = new ScriptPlayer(host, BATCH_PLAY_OPTIONS)
            const result = await player.play(req.script)
            return reason ? { ...result, reason } : result
          },
          stop: () => player?.stop(),
          exists: async (name) => {
            if (!req.folder || req.overwrite) return false
            const folder = req.folder
            existing ??= sessionFiles.list(folder).then((names) => new Set(names.map((n) => n.toLowerCase())))
            return (await existing).has(name.toLowerCase())
          },
          save: async (name, signal) => {
            if (session.openId !== tempId) throw new Error('Another file was opened during the batch.')
            await writes.track(async () => {
              const bytes = await encode(session.editor.audio, signal)
              if (req.folder) await sessionFiles.write(req.folder, name, bytes)
              else sessionFiles.download(name, bytes)
            })
          },
          close: async () => {
            const id = tempId
            tempId = null
            if (id) await session.removeFile(id)
          },
          progress: (index, total, name) => {
            dialog.progress(index / total)
            setStatus(`Batch: file ${index + 1} of ${total}, ${name}…`)
          },
        },
        abort.signal,
      )
      setStatus(batchStatus(summary, abort.signal.aborted))
    } catch (e) {
      setStatus(`Batch failed: ${errorText(e)}`)
    } finally {
      dialog.close()
      batchAbort = null
      scriptsSession.playing = false
      try {
        const reopened = before !== null && (await session.open(before))
        if (!reopened && session.files[0]) await session.open(session.files[0].id)
      } catch (e) {
        setStatus(`Couldn't reopen the file: ${errorText(e)}`)
      }
      deps.fileOpened()
      deps.render()
      deps.refreshScripts()
    }
  }

  return { openDialog, start, abort: () => batchAbort?.abort() }
}
