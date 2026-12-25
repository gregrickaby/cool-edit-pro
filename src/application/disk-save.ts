// Open and Save on files on disk. Remembers which file each open file came from, for this page load only.

import type { DiskFile, DiskFiles, DiskSaveResult } from './ports.ts'
import { safeFileName } from '../domain/file-name.ts'
import { exportFileName } from './session.ts'
import type { Session } from './session.ts'

/** How a save command picks its target. */
export type SaveMode = 'save' | 'save-as' | 'save-copy'

/** `added` is a file that was imported and listed but not opened. */
export type OpenResult = { kind: 'cancelled' } | { kind: 'opened' | 'added'; name: string }

export type SaveOutcome =
  | { kind: 'cancelled' }
  | { kind: 'written'; name: string }
  | { kind: 'downloaded'; name: string }

export type SaveManyOutcome =
  | { kind: 'cancelled' }
  | {
      kind: 'saved'
      /** Files written to a disk file of their own. */
      written: number
      downloaded: number
      /** The folder the user picked, and how many files went there. */
      folder: { name: string; count: number } | null
    }

type SessionPort = Pick<Session, 'importFile' | 'savedAudio' | 'selectionAudio'> & {
  readonly files: readonly { id: string; name: string }[]
}

/** Whether a file name is a WAV, the only kind Save writes back to. */
export function isWavName(name: string): boolean {
  return /\.wav$/i.test(name)
}

function savedOutcome(result: DiskSaveResult): SaveOutcome {
  return result.kind === 'download'
    ? { kind: 'downloaded', name: result.name }
    : { kind: 'written', name: result.file.name }
}

export class DiskSaver {
  #disk: DiskFiles
  #session: SessionPort
  #sources = new Map<string, DiskFile>()
  #maxBytes: number

  constructor(disk: DiskFiles, session: SessionPort, maxBytes: number) {
    this.#disk = disk
    this.#session = session
    this.#maxBytes = maxBytes
  }

  /** The file on disk a file saves back to, or undefined. */
  sourceOf(id: string): DiskFile | undefined {
    return this.#sources.get(id)
  }

  /** Forgets the disk file of a deleted or closed file. */
  forget(id: string): void {
    this.#sources.delete(id)
  }

  /**
   * Picks an audio file, imports it, and remembers the file it came from when it's a WAV that saves back as it was,
   * also for a file added without opening. An import that throws remembers nothing, even if it stored the file.
   */
  async open(): Promise<OpenResult> {
    const pick = await this.#disk.pick(this.#maxBytes)
    if (!pick) return { kind: 'cancelled' }
    const { bytes } = pick
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const { name, id, opened } = await this.#session.importFile(pick.name, buffer)
    if (pick.file && pick.exact && isWavName(pick.file.name)) this.#sources.set(id, pick.file)
    return { kind: opened ? 'opened' : 'added', name }
  }

  /**
   * Save writes back to the file the open file came from, and asks where when there is none. Save As always asks and
   * remembers the answer. Save Copy As asks and remembers nothing.
   */
  async save(id: string, mode: SaveMode): Promise<SaveOutcome> {
    const saved = await this.#session.savedAudio(id)
    if (!saved) return { kind: 'cancelled' }
    const target = mode === 'save' ? this.#sources.get(id) : undefined
    if (target) {
      await this.#disk.write(target, saved.audio)
      return { kind: 'written', name: target.name }
    }
    const result = await this.#disk.saveAs(exportFileName(saved.name, false), saved.audio)
    if (!result) return { kind: 'cancelled' }
    if (mode !== 'save-copy' && result.kind === 'disk' && isWavName(result.file.name))
      this.#sources.set(id, result.file)
    return savedOutcome(result)
  }

  /**
   * Saves a copy of the open file's selected range to a new file, suggesting the file's name with ` selection` before
   * `.wav`. Leaves the open file, its history and its save target alone.
   */
  async saveSelection(): Promise<SaveOutcome> {
    const selection = this.#session.selectionAudio()
    if (!selection) return { kind: 'cancelled' }
    const base = isWavName(selection.name) ? selection.name.slice(0, -4) : selection.name
    const result = await this.#disk.saveAs(`${safeFileName(base)} selection.wav`, selection.audio)
    return result ? savedOutcome(result) : { kind: 'cancelled' }
  }

  /**
   * Saves several files the way Save would, for a bulk close. Files with no remembered disk file go first, while the
   * click that asked is still fresh: one asks like Save, more than one share a folder the user picks, where the
   * browser can. Stops at the first cancel. Rejects when a file is gone.
   */
  async saveMany(ids: readonly string[]): Promise<SaveManyOutcome> {
    const named = ids.map((id) => {
      const meta = this.#session.files.find((f) => f.id === id)
      if (!meta) throw new Error('A file to save is gone.')
      return meta
    })
    const asking = named.filter((f) => !this.#sources.has(f.id))
    const out = {
      kind: 'saved' as const,
      written: 0,
      downloaded: 0,
      folder: null as { name: string; count: number } | null,
    }
    if (asking.length > 1 && this.#disk.canSaveToFolder) {
      const folder = await this.#disk.saveToFolder(
        asking.map((f) => ({ name: f.name, load: async () => (await this.#session.savedAudio(f.id))?.audio ?? null })),
      )
      if (folder === null) return { kind: 'cancelled' }
      out.folder = { name: folder, count: asking.length }
    } else
      for (const f of asking) {
        const r = await this.save(f.id, 'save')
        if (r.kind === 'cancelled') return r
        if (r.kind === 'written') out.written++
        else out.downloaded++
      }
    for (const f of named)
      if (this.#sources.has(f.id) && !asking.includes(f)) {
        const r = await this.save(f.id, 'save')
        if (r.kind === 'cancelled') return r
        out.written++
      }
    return out
  }
}
