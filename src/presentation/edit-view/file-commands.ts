// The File menu's commands on the open file: open from the Files tab, Delete, Close, Open from disk, the saves and
// Export Raw. main.ts builds it with the session, the disk saver and the close prompt.

import type { DiskSaver, SaveMode, SaveOutcome } from '../../application/disk-save.ts'
import type { Session } from '../../application/session.ts'
import { errorText } from '../../domain/error-text.ts'
import type { CloseChoice } from './close-prompt.ts'

export interface FileCommandsDeps {
  session: Pick<Session, 'openFile' | 'openId' | 'open' | 'deleteOpen' | 'exportFile'>
  diskSaver: Pick<DiskSaver, 'open' | 'save' | 'forget'>
  stopPlayback: () => void
  /** Resets the wave view and the Files tab after the open file changed. */
  fileOpened: () => void
  render: () => void
  setStatus: (text: string) => void
  confirm: (text: string) => boolean
  askBeforeClose: (name: string) => Promise<CloseChoice>
}

export interface FileCommands {
  /** Opens a stored file. */
  open: (id: string) => Promise<void>
  /** Deletes the open file after asking. */
  deleteOpen: () => Promise<void>
  /** Closes the open file, asking whether to save it first. */
  closeOpen: () => Promise<void>
  /** File > Open: reads a file from disk. */
  openFromDisk: () => Promise<void>
  /** Runs a save command on the open file and reports it. Resolves what happened. */
  save: (mode: SaveMode) => Promise<SaveOutcome['kind']>
  /** Downloads the open file, as raw samples when `raw` is set. */
  exportOpen: (raw: boolean) => void
}

export function createFileCommands(deps: FileCommandsDeps): FileCommands {
  const { session, diskSaver, setStatus } = deps

  async function open(id: string) {
    deps.stopPlayback()
    if (await session.open(id)) deps.fileOpened()
    deps.render()
  }

  async function deleteOpen() {
    const f = session.openFile
    if (!f) return
    if (!deps.confirm(`Delete “${f.name}”? This can't be undone.`)) return
    deps.stopPlayback()
    const id = f.id
    if (await session.deleteOpen()) deps.fileOpened()
    diskSaver.forget(id)
    deps.render()
  }

  async function save(mode: SaveMode): Promise<SaveOutcome['kind']> {
    const id = session.openId
    if (!id) return 'cancelled'
    try {
      const result = await diskSaver.save(id, mode)
      if (result.kind === 'written') setStatus(`Saved “${result.name}” to disk.`)
      else if (result.kind === 'downloaded') setStatus(`Downloaded “${result.name}”.`)
      return result.kind
    } catch (e) {
      setStatus(`Save failed: ${errorText(e)}`)
      return 'cancelled'
    }
  }

  async function closeOpen() {
    const f = session.openFile
    if (!f) return
    const choice = await deps.askBeforeClose(f.name)
    if (choice === 'cancel') return
    deps.stopPlayback()
    if (choice === 'save' && (await save('save')) === 'cancelled') return
    if (await session.deleteOpen()) deps.fileOpened()
    diskSaver.forget(f.id)
    deps.render()
  }

  async function openFromDisk() {
    deps.stopPlayback()
    const result = await diskSaver.open()
    if (result.kind === 'cancelled') return
    deps.fileOpened()
    setStatus(`Opened “${result.name}”.`)
    deps.render()
  }

  function exportOpen(raw: boolean) {
    if (session.openId)
      session.exportFile(session.openId, raw).catch((e: unknown) => setStatus(`Export failed: ${errorText(e)}`))
  }

  return { open, deleteOpen, closeOpen, openFromDisk, save, exportOpen }
}
