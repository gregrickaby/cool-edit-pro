// SessionFiles through the File System Access API, falling back to a multi-file input and link-click downloads.

import type { SesPick, SessionFiles, SessionFolder } from '../application/ports.ts'
import type { HandleLike } from './disk-files.ts'

/** The parts of a FileSystemDirectoryHandle this module uses. */
export interface DirHandleLike {
  name: string
  entries(): AsyncIterable<[string, { kind: string }]>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<HandleLike>
}

/** The File System Access entry points this module uses. Absent where the browser has none. */
export interface SessionHost {
  showOpenFilePicker?(options: {
    multiple: false
    types: { description: string; accept: Record<string, string[]> }[]
  }): Promise<HandleLike[]>
  showDirectoryPicker?(options: { mode?: 'read' | 'readwrite'; startIn?: unknown }): Promise<DirHandleLike>
}

/** What runs where the browser has no folder access. */
export interface SessionFallback {
  pickAll(maxBytes: number): Promise<{ name: string; bytes: Uint8Array }[]>
  download(name: string, bytes: Uint8Array): void
}

interface Folder extends SessionFolder {
  dir: DirHandleLike
}

const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError'

export function createSessionFiles(host: SessionHost, fb: SessionFallback): SessionFiles {
  const folders = !!host.showDirectoryPicker && !!host.showOpenFilePicker
  return {
    folders,

    async pickSes(maxBytes, waveMaxBytes): Promise<SesPick | null> {
      const show = host.showOpenFilePicker
      if (!folders || !show) {
        const all = await fb.pickAll(waveMaxBytes)
        const ses = all.find((f) => /\.ses$/i.test(f.name))
        if (!ses) {
          if (all.length > 0) throw new Error('Pick a .ses file with its waves.')
          return null
        }
        if (ses.bytes.length > maxBytes) throw new Error(`${ses.name} is too large to open.`)
        return { ...ses, extras: all.filter((f) => f !== ses) }
      }
      let handles: HandleLike[]
      try {
        handles = await show.call(host, {
          multiple: false,
          types: [{ description: 'Cool Edit sessions', accept: { 'application/octet-stream': ['.ses'] } }],
        })
      } catch (e) {
        if (isAbort(e)) return null
        throw e
      }
      const handle = handles[0]
      if (!handle) return null
      const file = await handle.getFile()
      if (file.size > maxBytes) throw new Error(`${handle.name} is too large to open.`)
      return { name: handle.name, bytes: new Uint8Array(await file.arrayBuffer()), token: handle, extras: [] }
    },

    async openFolder(startIn, writable): Promise<SessionFolder | null> {
      const show = host.showDirectoryPicker
      if (!show) return null
      try {
        const options: { mode?: 'read' | 'readwrite'; startIn?: unknown } = { mode: writable ? 'readwrite' : 'read' }
        if (startIn) options.startIn = startIn
        const dir = await show.call(host, options)
        const folder: Folder = { name: dir.name, dir }
        return folder
      } catch (e) {
        if (isAbort(e)) return null
        throw e
      }
    },

    async list(folder) {
      const names: string[] = []
      for await (const [name, entry] of (folder as Folder).dir.entries()) if (entry.kind === 'file') names.push(name)
      return names
    },

    async read(folder, name, maxBytes) {
      const file = await (await (folder as Folder).dir.getFileHandle(name)).getFile()
      if (file.size > maxBytes) throw new Error(`${name} is too large to open.`)
      return new Uint8Array(await file.arrayBuffer())
    },

    async write(folder, name, bytes) {
      const handle = await (folder as Folder).dir.getFileHandle(name, { create: true })
      const writable = await handle.createWritable()
      try {
        await writable.write(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
        await writable.close()
      } catch (e) {
        await writable.abort?.().catch(() => {})
        throw e
      }
    },

    download: fb.download,
  }
}

/** The browser's own File System Access functions, when it has them. */
export function browserSessionHost(win: Window): SessionHost {
  return win as unknown as SessionHost
}
