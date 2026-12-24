// DiskFiles through the File System Access API, falling back to a file input and link-click downloads.

import { type AudioCodec, codecForName } from '../application/audio-codec.ts'
import { createPendingWrites } from '../application/pending-writes.ts'
import type { AudioEncoders, DiskFile, DiskFiles, DiskPick, DiskSaveResult } from '../application/ports.ts'
import type { Audio } from '../domain/audio.ts'
import { freeWavName, safeFileName } from '../domain/file-name.ts'
import type { DirHandleLike } from './session-files.ts'
import { encodeWav, wavSavesExactly } from './wav.ts'

/** The parts of a FileSystemFileHandle this module uses. */
export interface HandleLike {
  name: string
  getFile(): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> }>
  createWritable(): Promise<{
    write(data: ArrayBuffer): Promise<void>
    close(): Promise<void>
    abort?(): Promise<void>
  }>
}

interface PickerType {
  description: string
  accept: Record<string, string[]>
}

/** The File System Access entry points. Absent where the browser has none. */
export interface DiskHost {
  showOpenFilePicker?(options: { multiple: false; types: PickerType[] }): Promise<HandleLike[]>
  showSaveFilePicker?(options: { suggestedName: string; types: PickerType[] }): Promise<HandleLike>
  showDirectoryPicker?(options: { mode: 'readwrite' }): Promise<DirHandleLike>
}

/** What runs where the File System Access API doesn't exist. */
export interface DiskFallback {
  pick(maxBytes: number): Promise<{ name: string; bytes: Uint8Array } | null>
  download(fileName: string, audio: Audio): void
  downloadBytes(fileName: string, bytes: Uint8Array): void
}

interface HandleFile extends DiskFile {
  handle: HandleLike
}

const AUDIO_TYPE: PickerType = {
  description: 'Audio files',
  accept: { 'audio/*': ['.wav', '.wave', '.mp3', '.ogg', '.flac', '.m4a', '.aac', '.opus'] },
}
const WAV_TYPE: PickerType = { description: 'WAV files', accept: { 'audio/wav': ['.wav'] } }

const CODEC_TYPES: Record<AudioCodec, PickerType> = {
  opus: { description: 'Opus files', accept: { 'audio/ogg': ['.opus', '.ogg'] } },
  aac: { description: 'M4A (AAC) files', accept: { 'audio/mp4': ['.m4a'] } },
  flac: { description: 'FLAC files', accept: { 'audio/flac': ['.flac'] } },
  mp3: { description: 'MP3 files', accept: { 'audio/mpeg': ['.mp3'] } },
}
const CODEC_NAMES: Record<AudioCodec, string> = { opus: 'Opus', aac: 'AAC', flac: 'FLAC', mp3: 'MP3' }

const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError'

async function writeHandle(handle: HandleLike, bytes: ArrayBuffer): Promise<void> {
  const writable = await handle.createWritable()
  try {
    await writable.write(bytes)
    await writable.close()
  } catch (e) {
    await writable.abort?.().catch(() => {})
    throw e
  }
}

/**
 * Save As writes a WAV, or Opus, M4A, FLAC or MP3 when `encoders` can, by the file's extension. Without a picker it
 * downloads the encoded file for a codec name, and a WAV for any other.
 */
export function createDiskFiles(
  host: DiskHost,
  fallback: DiskFallback,
  encoders?: AudioEncoders,
  writes = createPendingWrites(),
): DiskFiles {
  return {
    async pick(maxBytes): Promise<DiskPick | null> {
      const show = host.showOpenFilePicker
      if (!show) {
        const f = await fallback.pick(maxBytes)
        return f ? { ...f, file: null, exact: false } : null
      }
      let handles: HandleLike[]
      try {
        handles = await show.call(host, { multiple: false, types: [AUDIO_TYPE] })
      } catch (e) {
        if (isAbort(e)) return null
        throw e
      }
      const handle = handles[0]
      if (!handle) return null
      const file = await handle.getFile()
      if (file.size > maxBytes) throw new Error(`${handle.name} is too large to open.`)
      const source: HandleFile = { name: handle.name, handle }
      const buffer = await file.arrayBuffer()
      return { name: handle.name, bytes: new Uint8Array(buffer), file: source, exact: wavSavesExactly(buffer) }
    },

    async write(file, audio) {
      await writes.track(() => writeHandle((file as HandleFile).handle, encodeWav(audio)))
    },

    async saveAs(suggestedName, audio): Promise<DiskSaveResult | null> {
      const show = host.showSaveFilePicker
      if (!show) {
        const wanted = codecForName(suggestedName)
        if (!wanted) fallback.download(suggestedName, audio)
        else {
          if (!encoders || !(await encoders.supported()).includes(wanted))
            throw new Error(`${CODEC_NAMES[wanted]} export is not supported in this browser.`)
          fallback.downloadBytes(suggestedName, await encoders.encode(audio, wanted))
        }
        return { kind: 'download', name: suggestedName }
      }
      const codecs = encoders ? await encoders.supported() : []
      let handle: HandleLike
      try {
        handle = await show.call(host, { suggestedName, types: [WAV_TYPE, ...codecs.map((c) => CODEC_TYPES[c])] })
      } catch (e) {
        if (isAbort(e)) return null
        throw e
      }
      await writes.track(async () => {
        const codec = codecForName(handle.name)
        let data: ArrayBuffer
        if (!codec) data = encodeWav(audio)
        else {
          if (!encoders || !codecs.includes(codec))
            throw new Error(`${CODEC_NAMES[codec]} export is not supported in this browser.`)
          const bytes = await encoders.encode(audio, codec)
          data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        }
        await writeHandle(handle, data)
      })
      const file: HandleFile = { name: handle.name, handle }
      return { kind: 'disk', file }
    },

    canSaveToFolder: !!host.showDirectoryPicker,

    async saveToFolder(files): Promise<string | null> {
      const show = host.showDirectoryPicker
      if (!show) throw new Error('This browser cannot save to a folder.')
      let dir: DirHandleLike
      try {
        dir = await show.call(host, { mode: 'readwrite' })
      } catch (e) {
        if (isAbort(e)) return null
        throw e
      }
      await writes.track(async () => {
        const taken = new Set<string>()
        for await (const [name, entry] of dir.entries()) if (entry.kind === 'file') taken.add(name.toLowerCase())
        for (const f of files) {
          const audio = await f.load()
          if (!audio) throw new Error(`“${f.name}” is gone.`)
          const name = freeWavName(safeFileName(f.name), taken)
          taken.add(name.toLowerCase())
          await writeHandle(await dir.getFileHandle(name, { create: true }), encodeWav(audio))
        }
      })
      return dir.name
    },
  }
}

/** The browser's own File System Access functions, when it has them. */
export function browserDiskHost(win: Window): DiskHost {
  return win as unknown as DiskHost
}
