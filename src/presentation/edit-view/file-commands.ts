// The File menu's commands on the open file: open from the Files tab, Delete, Close, Open from disk, the saves and
// Export Raw. main.ts builds it with the session, the disk saver and the close prompt.

import type { DiskSaver, SaveManyOutcome, SaveMode, SaveOutcome } from '../../application/disk-save.ts'
import { UnsavedFileError, type Session } from '../../application/session.ts'
import { errorText } from '../../domain/error-text.ts'
import type { CloseChoice } from './close-prompt.ts'

export interface FileCommandsDeps {
  session: Pick<
    Session,
    'openFile' | 'openId' | 'open' | 'deleteOpen' | 'exportFile' | 'files' | 'removeFile' | 'recordingTake'
  >
  diskSaver: Pick<DiskSaver, 'open' | 'save' | 'saveMany' | 'forget' | 'saveSelection'>
  stopPlayback: () => void
  /** Resets the wave view and the Files tab after the open file changed. */
  fileOpened: () => void
  render: () => void
  setStatus: (text: string) => void
  confirm: (text: string) => boolean
  askBeforeClose: (names: string | readonly string[]) => Promise<CloseChoice>
}

export interface FileCommands {
  /** Opens a stored file. When the open file can't be saved first, rejects with an error that names both. */
  open: (id: string) => Promise<void>
  /** Deletes the open file after asking. */
  deleteOpen: () => Promise<void>
  /** Closes the open file, asking whether to save it first. */
  closeOpen: () => Promise<void>
  /** Closes the files selected in the Files tab, asking once whether to save them all. A cancelled or failed save closes none. Removing stops at the first file that an
   * insert take or a failed remove blocks, and the files before it stay closed. */
  closeFiles: (ids: readonly string[]) => Promise<void>
  /** File > Open: reads a file from disk. */
  openFromDisk: () => Promise<void>
  /** Runs a save command on the open file and reports it. Resolves what happened. */
  save: (mode: SaveMode) => Promise<SaveOutcome['kind']>
  /** Saves the open file's selection to a new file on disk and reports it. Resolves what happened. */
  saveSelection: () => Promise<SaveOutcome['kind']>
  /** Downloads the open file, as raw samples when `raw` is set. */
  exportOpen: (raw: boolean) => Promise<void>
}

export function createFileCommands(deps: FileCommandsDeps): FileCommands {
  const { session, diskSaver, setStatus } = deps

  async function open(id: string) {
    deps.stopPlayback()
    try {
      if (await session.open(id)) deps.fileOpened()
    } catch (e) {
      const next = session.files.find((f) => f.id === id)?.name
      if (!(e instanceof UnsavedFileError) || next === undefined) throw e
      throw new Error(`Couldn’t open “${next}”: ${e.message}`, { cause: e })
    }
    deps.render()
  }

  async function deleteOpen() {
    const f = session.openFile
    if (!f) return
    if (!deps.confirm(`Delete “${f.name}”? This can't be undone.`)) return
    deps.stopPlayback()
    const id = f.id
    try {
      if (await session.deleteOpen()) deps.fileOpened()
      diskSaver.forget(id)
    } finally {
      deps.render()
    }
  }

  async function save(mode: SaveMode): Promise<SaveOutcome['kind']> {
    const id = session.openId
    return id ? saveFile(id, mode) : 'cancelled'
  }

  async function saveFile(id: string, mode: SaveMode): Promise<SaveOutcome['kind']> {
    return reportSave(() => diskSaver.save(id, mode))
  }

  async function saveSelection(): Promise<SaveOutcome['kind']> {
    return reportSave(() => diskSaver.saveSelection())
  }

  async function reportSave(run: () => Promise<SaveOutcome>): Promise<SaveOutcome['kind']> {
    try {
      const result = await run()
      if (result.kind === 'written') setStatus(`Saved “${result.name}” to disk.`)
      else if (result.kind === 'downloaded') setStatus(`Downloaded “${result.name}”.`)
      return result.kind
    } catch (e) {
      setStatus(`Save failed: ${errorText(e)}`)
      return 'cancelled'
    }
  }

  /** Saves the files for a bulk close and reports it. Resolves whether they all saved. */
  async function saveForClose(ids: readonly string[]): Promise<boolean> {
    let result: SaveManyOutcome
    try {
      result = await diskSaver.saveMany(ids)
    } catch (e) {
      setStatus(`Save failed: ${errorText(e).replace(/\.$/, '')}. Nothing was closed.`)
      return false
    }
    if (result.kind === 'cancelled') {
      setStatus('Nothing was closed.')
      return false
    }
    const parts = []
    if (result.folder) parts.push(`saved ${result.folder.count} to “${result.folder.name}”`)
    if (result.written) parts.push(`saved ${result.written} to disk`)
    if (result.downloaded) parts.push(`downloaded ${result.downloaded}`)
    const text = parts.join(', ')
    setStatus(`${text.charAt(0).toUpperCase()}${text.slice(1)}.`)
    return true
  }

  async function closeOpen() {
    const f = session.openFile
    if (!f) return
    const choice = await deps.askBeforeClose(f.name)
    if (choice === 'cancel' || refusedByTake()) return
    deps.stopPlayback()
    if (choice === 'save' && ((await saveFile(f.id, 'save')) === 'cancelled' || refusedByTake())) return
    try {
      await session.removeFile(f.id)
      diskSaver.forget(f.id)
      const next = session.openId === null ? session.files[0] : undefined
      if (next && (await session.open(next.id))) deps.fileOpened()
    } finally {
      deps.render()
    }
  }

  /** Whether an insert take keeps files from closing, which it reports. */
  function refusedByTake(): boolean {
    if (!session.recordingTake) return false
    setStatus('Stop recording before closing files.')
    return true
  }

  async function closeFiles(ids: readonly string[]) {
    if (!ids.length) return closeOpen()
    const closing = session.files.filter((f) => ids.includes(f.id))
    if (!closing.length) return
    if (closing.length === 1 && closing[0].id === session.openId) return closeOpen()
    if (refusedByTake()) return
    const choice = await deps.askBeforeClose(closing.map((f) => f.name))
    if (choice === 'cancel' || refusedByTake()) return
    deps.stopPlayback()
    if (choice === 'save' && (!(await saveForClose(closing.map((f) => f.id))) || refusedByTake())) return
    const closingIds = new Set(closing.map((f) => f.id))
    const wasOpen = session.openId !== null && closingIds.has(session.openId)
    try {
      for (const f of closing) {
        if (refusedByTake()) return
        await session.removeFile(f.id)
        diskSaver.forget(f.id)
      }
      const next = wasOpen ? session.files.find((f) => !closingIds.has(f.id)) : undefined
      if (next && (await session.open(next.id))) deps.fileOpened()
    } finally {
      deps.render()
    }
  }

  async function openFromDisk() {
    deps.stopPlayback()
    const result = await diskSaver.open()
    if (result.kind === 'cancelled') return
    if (result.kind === 'opened') {
      deps.fileOpened()
      setStatus(`Opened “${result.name}”.`)
    } else setStatus(`Added “${result.name}” to the Files tab.`)
    deps.render()
  }

  async function exportOpen(raw: boolean) {
    if (!session.openId) return
    await session.exportFile(session.openId, raw).catch((e: unknown) => setStatus(`Export failed: ${errorText(e)}`))
  }

  return { open, deleteOpen, closeOpen, closeFiles, openFromDisk, save, saveSelection, exportOpen }
}
