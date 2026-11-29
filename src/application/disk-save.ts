// Open and Save on files on disk. Remembers which file each open file came from, for this page load only.

import type { DiskFile, DiskFiles } from './ports.ts'
import { exportFileName } from './session.ts'
import type { Session } from './session.ts'

/** How a save command picks its target. */
export type SaveMode = 'save' | 'save-as' | 'save-copy'

export type OpenResult = { kind: 'cancelled' } | { kind: 'opened'; name: string }

export type SaveOutcome =
  | { kind: 'cancelled' }
  | { kind: 'written'; name: string }
  | { kind: 'downloaded'; name: string }

type SessionPort = Pick<Session, 'importFile' | 'savedAudio' | 'openId'>

/** Whether a file name is a WAV, the only kind Save writes back to. */
export function isWavName(name: string): boolean {
  return /\.wav$/i.test(name)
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

  /** Picks an audio file, imports it, and remembers the file it came from when it's a WAV that saves back as it was. */
  async open(): Promise<OpenResult> {
    const pick = await this.#disk.pick(this.#maxBytes)
    if (!pick) return { kind: 'cancelled' }
    const { bytes } = pick
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const name = await this.#session.importFile(pick.name, buffer)
    const id = this.#session.openId
    if (id && pick.file && pick.exact && isWavName(pick.file.name)) this.#sources.set(id, pick.file)
    return { kind: 'opened', name }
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
    if (result.kind === 'download') return { kind: 'downloaded', name: result.name }
    if (mode !== 'save-copy' && isWavName(result.file.name)) this.#sources.set(id, result.file)
    return { kind: 'written', name: result.file.name }
  }
}
