// Open Session and Save Session As on files and folders on disk. Remembers the session's name for this page load.

import type { Audio } from '../domain/audio.ts'
import { readSes } from '../domain/ses.ts'
import type { Multitrack } from './multitrack.ts'
import { createPendingWrites, type PendingWrites } from './pending-writes.ts'
import type { SessionFiles, SessionFolder } from './ports.ts'

export type SessionOpenResult =
  | { kind: 'cancelled' }
  /** `unlinked` names waves that opened but couldn't be added to the Files list, as when storage is full. */
  | { kind: 'opened'; name: string; missing: string[]; folder: boolean; unlinked?: string[] }

export type SessionSaveResult =
  | { kind: 'cancelled' }
  | { kind: 'written'; name: string; folder: string; waves: number }
  | { kind: 'downloaded'; name: string; waves: number }

type MultitrackPort = Pick<Multitrack, 'openSession' | 'saveSession' | 'session' | 'sessionName' | 'setSessionName'>

export interface SessionDiskOptions {
  files: SessionFiles
  multitrack: MultitrackPort
  /** Decodes a wave file at the session's rate. */
  decode(bytes: ArrayBuffer, rate: number): Promise<Audio>
  /** Writes audio as WAV bytes. */
  encode(audio: Audio): Uint8Array
  /** Asks for the session's name, offering the default. Resolves null on cancel. */
  askName(defaultName: string): string | null | Promise<string | null>
  /** Asks whether to replace a `.ses` already in the folder. */
  confirmReplace(sesName: string): boolean | Promise<boolean>
  newId(): string
  /** Saves a wave the session reads to the Files list, named without its extension. Resolves the new file's id. */
  addFile(name: string, audio: Audio): Promise<string>
  sesMaxBytes: number
  waveMaxBytes: number
  /** Counts a save to a folder while it writes. */
  writes?: PendingWrites
}

const DEFAULT_NAME = 'Untitled.ses'

/** The name with `.ses` added when it is missing, or null for an empty name. */
export function sesFileName(raw: string | null): string | null {
  const name = (raw ?? '').trim()
  if (!name) return null
  return /\.ses$/i.test(name) ? name : `${name}.ses`
}

export class SessionDisk {
  #o: SessionDiskOptions
  #writes: PendingWrites

  constructor(options: SessionDiskOptions) {
    this.#o = options
    this.#writes = options.writes ?? createPendingWrites()
  }

  /** The name Save Session As offers: the session last opened or saved, or `Untitled.ses`. */
  get name(): string {
    return this.#o.multitrack.sessionName ?? DEFAULT_NAME
  }

  /**
   * Open Session: picks a `.ses`, then the folder holding the waves it names (opening beside the `.ses`), and reads
   * those waves, matching names with case aside. Cancelling the folder opens the session with every wave missing.
   * Without folder access the waves are the ones picked with the `.ses`. A wave that doesn't decode counts as missing.
   */
  async open(): Promise<SessionOpenResult> {
    const { files, multitrack } = this.#o
    const pick = await files.pickSes(this.#o.sesMaxBytes, this.#o.waveMaxBytes)
    if (!pick) return { kind: 'cancelled' }
    const wanted = readSes(pick.bytes).waves.map((w) => w.name)
    let sources: { name: string; read: () => Promise<Uint8Array> }[] = pick.extras.map((f) => ({
      name: f.name,
      read: async () => f.bytes,
    }))
    let folder = false
    if (files.folders && wanted.length > 0) {
      const dir = await files.openFolder(pick.token, false)
      if (dir) {
        folder = true
        const asked = new Set(wanted.map((n) => n.toLowerCase()))
        const names = (await files.list(dir)).filter((n) => asked.has(n.toLowerCase()))
        sources = names.map((n) => ({ name: n, read: () => files.read(dir, n, this.#o.waveMaxBytes) }))
      } else sources = []
    }
    const waves: { name: string; audio: Audio }[] = []
    for (const s of sources) {
      try {
        const bytes = await s.read()
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        waves.push({ name: s.name, audio: await this.#o.decode(buffer, multitrack.session.sampleRate) })
      } catch {
        // A wave that can't be read or decoded stays missing.
      }
    }
    const asked = new Set(wanted.map((n) => n.toLowerCase()))
    const linked: { name: string; audio: Audio; id?: string }[] = []
    const unlinked: string[] = []
    const seen = new Set<string>()
    for (const w of waves) {
      const key = w.name.toLowerCase()
      // Picking `Take.wav` and `take.wav` together would add a Files row no block reads.
      if (!asked.has(key) || seen.has(key)) continue
      seen.add(key)
      // A wave the Files list can't take still opens in the session, just not linked to a file. After one fails,
      // storage is most likely full, so the rest aren't tried.
      const id =
        unlinked.length > 0
          ? undefined
          : await this.#o.addFile(w.name.replace(/\.[^.]+$/, ''), w.audio).catch(() => undefined)
      if (!id) unlinked.push(w.name)
      linked.push({ ...w, id })
    }
    const missing = multitrack.openSession(pick.bytes, linked, this.#o.newId)
    this.#o.multitrack.setSessionName(pick.name)
    return { kind: 'opened', name: pick.name, missing, folder, ...(unlinked.length > 0 ? { unlinked } : {}) }
  }

  /**
   * Save Session As: asks for a folder, then the session's name, and writes the `.ses` and its waves there. A `.ses`
   * already in the folder is replaced after a confirm, along with waves of the same names. Otherwise waves avoid the
   * names in the folder. Without folder access it downloads them under the remembered name.
   */
  async save(): Promise<SessionSaveResult> {
    const { files, multitrack } = this.#o
    if (!files.folders) {
      const { ses, waves } = multitrack.saveSession()
      files.download(this.name, ses)
      for (const w of waves) files.download(w.name, this.#o.encode(w.audio))
      return { kind: 'downloaded', name: this.name, waves: waves.length }
    }
    // The folder picker needs the click's transient user activation, which the name prompt would use up, so it comes first.
    const dir = await files.openFolder(undefined, true)
    if (!dir) return { kind: 'cancelled' }
    const name = sesFileName(await this.#o.askName(this.name))
    if (!name) return { kind: 'cancelled' }
    const existing = await files.list(dir)
    const replacing = existing.some((n) => n.toLowerCase() === name.toLowerCase())
    if (replacing && !(await this.#o.confirmReplace(name))) return { kind: 'cancelled' }
    const waves = await this.#writes.track(async () => {
      const saved = multitrack.saveSession(replacing ? [] : existing)
      await this.#writeAll(dir, name, saved.ses, saved.waves)
      return saved.waves
    })
    this.#o.multitrack.setSessionName(name)
    return { kind: 'written', name, folder: dir.name, waves: waves.length }
  }

  async #writeAll(dir: SessionFolder, name: string, ses: Uint8Array, waves: { name: string; audio: Audio }[]) {
    for (const w of waves) await this.#o.files.write(dir, w.name, this.#o.encode(w.audio))
    await this.#o.files.write(dir, name, ses)
  }
}
