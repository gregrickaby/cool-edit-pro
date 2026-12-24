// Interfaces for everything outside the tab's memory. Infrastructure implements them.

import type { Audio, Channels, SampleFormat } from '../domain/audio.ts'
import type { AudioCodec } from './audio-codec.ts'
import type { MultiStep } from '../domain/multi.ts'
import type { MixRequest } from '../domain/multitrack.ts'
import type { EffectStep } from '../domain/settings.ts'
import type { StoredFavorite, StoredPreset } from './presets.ts'
import type { StoredSession, StoredSource } from './multitrack-store.ts'
import type { StoredChannels, StoredMeta, StoredSamples } from './store.ts'

/** One object store, keyed by file id. Implementations store copies of values. */
export interface KV<T> {
  get(key: string): Promise<T | undefined>
  put(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
  all(): Promise<T[]>
}

/** Audio saved in chunks: they sit at the keys `[id, generation, 0]` to `[id, generation, count - 1]` of the same object store. */
export interface ChunkRef {
  generation: number
  count: number
  frames: number
}

/** Audio too long for one record, in chunks beside the records. */
export interface ChunkStore {
  /** Saves one chunk in a write of its own. Resolves once it is committed. */
  putChunk(id: string, generation: number, index: number, chunk: Channels): Promise<void>
  chunk(id: string, generation: number, index: number): Promise<Channels | undefined>
  /** Deletes `id`'s chunks, except those of generation `keep`. */
  clearChunks(id: string, keep?: number): Promise<void>
}

/**
 * Changes to one file's records. A value writes the record, `null` deletes it, and a missing key leaves it alone.
 * Writing or deleting samples or raw also deletes that store's chunks of the file, except those of the generation that
 * `meta` names for it.
 */
export interface FileChanges {
  meta?: StoredMeta | null
  samples?: StoredSamples | null
  raw?: StoredChannels | null
  /** Chunks to write under the generation `meta.samplesChunks` names, in place of the file's other samples chunks. */
  samplesChunks?: Iterable<Channels>
  /** The same for raw, under `meta.rawChunks`. */
  rawChunks?: Iterable<Channels>
}

/** Saved files. Metadata, edited samples and raw samples are separate stores. */
export interface Backend {
  meta: Pick<KV<StoredMeta>, 'get' | 'all'>
  samples: Pick<KV<StoredSamples>, 'get'> & ChunkStore
  raw: Pick<KV<StoredChannels>, 'get'> & ChunkStore
  /**
   * Reads file `id`'s metadata and makes the changes `make` returns for it, in one step that no other change to the
   * files, from this tab or another, can come between. All of them happen or none. Resolves once they are committed,
   * and rejects with what `make` threw.
   */
  change(id: string, make: (stored: StoredMeta | undefined) => FileChanges): Promise<void>
}

/** A take being recorded: its id, its format, and when it started (ms since 1970). */
export interface TakeInfo {
  id: string
  format: SampleFormat
  startedAt: number
}

/** Takes saved in chunks while they record. */
export interface TakeBackend {
  start(take: TakeInfo): Promise<void>
  /** Saves chunk `index` (0-based) of a take. Resolves once it is committed. */
  append(id: string, index: number, chunk: Channels): Promise<void>
  /** Takes not removed yet, oldest first. */
  list(): Promise<TakeInfo[]>
  /** A take's chunks in index order. Empty when it has none or is gone. */
  chunks(id: string): Promise<Channels[]>
  /** Deletes a take and its chunks together. A missing take is not an error. */
  remove(id: string): Promise<void>
}

/** Marks a take as in use by a tab. The browser frees the lock when the tab goes away. */
export interface TakeLocks {
  /** Takes the lock if it is free and resolves its release function. Resolves null when any tab, this one included, holds it. */
  hold(id: string): Promise<(() => void) | null>
}

/** Reading audio files the user picks, and saving WAV files to disk. */
export interface AudioFiles {
  /** Decodes any audio file. A WAV keeps its own format; other files are decoded at `fallbackRate` Hz. */
  decode(bytes: ArrayBuffer, fallbackRate: number): Promise<Audio>
  /** Saves `audio` as a WAV file named `fileName`, in the audio's own format. */
  download(fileName: string, audio: Audio): void
}

/** A file on disk, opaque to the core layers. Infrastructure keeps the browser's handle inside. */
export interface DiskFile {
  readonly name: string
}

/** A file the user picked: its bytes, and the file on disk when the browser can write back to it. */
export interface DiskPick {
  name: string
  bytes: Uint8Array
  file: DiskFile | null
  /** Whether the file is a WAV that saves back in its own format, so Save may write over it. */
  exact: boolean
}

/** Where a save went: a file on disk, or a download when the browser has no way to write one. */
export type DiskSaveResult = { kind: 'disk'; file: DiskFile } | { kind: 'download'; name: string }

/** Encodes audio to an Opus, AAC, FLAC or MP3 file. Infrastructure wraps the browser's WebCodecs and the FLAC and MP3 encoders. */
export interface AudioEncoders {
  /** The codecs this browser can encode. */
  supported(): Promise<readonly AudioCodec[]>
  /**
   * The bytes of `audio` as an Ogg Opus, M4A (AAC), FLAC or MP3 file. Rejects when the codec isn't supported, and with
   * an AbortError when `signal` aborts a FLAC or MP3 encode on the worker.
   */
  encode(audio: Audio, codec: AudioCodec, signal?: AbortSignalLike): Promise<Uint8Array>
}

/** Opening and saving files on disk: WAV, and Opus, M4A, FLAC or MP3 files through Save As. */
export interface DiskFiles {
  /** Asks for one audio file and reads it. Resolves null when the user cancels. Rejects over `maxBytes`. */
  pick(maxBytes: number): Promise<DiskPick | null>
  /** Writes `audio` as a WAV to `file`, in the audio's own format. */
  write(file: DiskFile, audio: Audio): Promise<void>
  /** Asks where to save `audio` as a WAV, or downloads it. Resolves null when the user cancels. */
  saveAs(suggestedName: string, audio: Audio): Promise<DiskSaveResult | null>
  /** Whether `saveToFolder` works here. */
  readonly canSaveToFolder: boolean
  /**
   * Asks for one folder, then writes each file there as a WAV under a name not already in it. One picker serves them
   * all, since each picker needs a click of its own. Resolves the folder's name, or null when the user cancels.
   * `load` resolving null means the file is gone, which rejects.
   */
  saveToFolder(files: readonly { name: string; load: () => Promise<Audio | null> }[]): Promise<string | null>
}

/** A folder the user picked. Opaque to the application layer. */
export interface SessionFolder {
  readonly name: string
}

/** A `.ses` file the user picked. `token` lets the folder picker open beside it. */
export interface SesPick {
  name: string
  bytes: Uint8Array
  token?: unknown
  /** Without folder access: the other files picked with it, in place of the folder's. */
  extras: { name: string; bytes: Uint8Array }[]
}

/** Multitrack sessions on disk: a `.ses` and the waves it names, in one folder. */
export interface SessionFiles {
  /** Whether the browser can open and write folders. When false, `pickSes` fills `extras` and `download` saves. */
  readonly folders: boolean
  /** Asks for a `.ses` file. Resolves null when the user cancels. Rejects a `.ses` over `sesMaxBytes`, and in the fallback any file over `waveMaxBytes`. */
  pickSes(sesMaxBytes: number, waveMaxBytes: number): Promise<SesPick | null>
  /** Asks for a folder, opening beside `startIn` where the browser can. Resolves null when the user cancels. */
  openFolder(startIn: unknown, writable: boolean): Promise<SessionFolder | null>
  /** The names of the files in a folder. */
  list(folder: SessionFolder): Promise<string[]>
  /** Reads one file of a folder. Rejects over `maxBytes`. */
  read(folder: SessionFolder, name: string, maxBytes: number): Promise<Uint8Array>
  /** Writes one file into a folder, replacing one of that name. */
  write(folder: SessionFolder, name: string, bytes: Uint8Array): Promise<void>
  /** The fallback save: downloads a file. */
  download(name: string, bytes: Uint8Array): void
}

/** setTimeout and clearTimeout, injected so the core layers don't need the DOM lib. */
export interface Timers {
  set(fn: () => void, delayMs: number): unknown
  clear(handle: unknown): void
}

/** A lock that one tab holds until its page is gone. */
export interface TabLock {
  /** Waits in line for the lock. Resolves true once held, or false if `signal` aborts first. Rejects if the browser refuses locks. */
  take(signal: AbortSignalLike): Promise<boolean>
}

/** Messages between the app's tabs. A tab doesn't get its own. */
export interface TabChannel {
  post(message: unknown): void
  onMessage(fn: (message: unknown) => void): void
}

/** Saved presets and favorites, keyed by id. */
export interface PresetBackend {
  presets: KV<StoredPreset>
  favorites: KV<StoredFavorite>
}

/** The saved multitrack session, under the key `current`, and the sources its blocks read, keyed by source id. */
export interface MultitrackBackend {
  sessions: KV<StoredSession>
  sources: Omit<KV<StoredSource>, 'put' | 'delete'> &
    ChunkStore & {
      /**
       * Writes a source's record, the `chunks` under the generation it names, and deletes the id's other chunks, in one
       * step.
       */
      put(id: string, value: StoredSource, chunks?: Iterable<Channels>): Promise<void>
      /** Deletes a source's record and chunks together. */
      delete(id: string): Promise<void>
    }
}

/** A saved script collection: its name and its `.scp` text. */
export interface StoredScripts {
  name: string
  text: string
}

/** Script collections by name, and under the key `last` the name of the one open when the app was last used. */
export interface ScriptBackend {
  collections: KV<StoredScripts>
  last: KV<string>
}

/** Saving text files, such as preset files, to disk. */
export interface TextFiles {
  download(fileName: string, text: string): void
}

/** The part of AbortSignal a ChainRunner reads. Declared here so the core layers don't need the DOM lib. */
export interface AbortSignalLike {
  readonly aborted: boolean
  addEventListener(type: 'abort', listener: () => void): void
}

/**
 * Runs effect steps on copies of the channels, off the page where it can. An aborted run rejects with a DOMException
 * named 'AbortError'. `onProgress` gets the fraction done, 0..1, a few times a second at most.
 */
export type ChainRunner = (
  data: Channels,
  sampleRate: number,
  steps: readonly EffectStep[],
  signal?: AbortSignalLike,
  onProgress?: (fraction: number) => void,
) => Promise<Float32Array[]>

/**
 * Runs a multitrack effect on input waves of the same channels and length, off the page where it can. Resolves to
 * one channel set per output wave. The input arrays may be transferred off the page, so the caller passes copies it
 * doesn't need again. Aborting rejects with an AbortError, as for `ChainRunner`.
 */
export type MultiRunner = (
  inputs: readonly Channels[],
  sampleRate: number,
  step: MultiStep,
  signal?: AbortSignalLike,
) => Promise<Float32Array[][]>

/**
 * Resamples audio to `sampleRate`, off the main thread when the implementation can, into new arrays, keeping the
 * audio's own attached. `onProgress` and aborting work as for `ChainRunner`.
 */
export type ConformRunner = (
  audio: Audio,
  sampleRate: number,
  signal?: AbortSignalLike,
  onProgress?: (fraction: number) => void,
) => Promise<Channels>

/**
 * Mixes a session down, off the main thread when the implementation can, keeping the request's arrays attached.
 * `onProgress` and aborting work as for `ChainRunner`.
 */
export type MixRunner = (
  request: MixRequest,
  signal?: AbortSignalLike,
  onProgress?: (fraction: number) => void,
) => Promise<Audio>

/** True for the rejection of an aborted run. */
export function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError'
}

/** A minimal AbortController: `abort()` sets `signal.aborted` and calls the abort listeners once. */
export function abortable(): { signal: AbortSignalLike; abort(): void } {
  const listeners: (() => void)[] = []
  const signal = { aborted: false, addEventListener: (_type: 'abort', fn: () => void) => void listeners.push(fn) }
  return {
    signal,
    abort() {
      if (signal.aborted) return
      signal.aborted = true
      for (const fn of listeners.splice(0)) fn()
    },
  }
}

/** A MIDI output port that takes raw messages. */
export interface MidiOutput {
  send(data: number[]): void
}

/** The browser's MIDI outputs, for Music's MIDI Quick Preview. Infrastructure wraps Web MIDI. */
export interface MidiAccess {
  /** Whether the browser has Web MIDI at all. */
  readonly available: boolean
  /** Opens the first MIDI output. Rejects with a message the user can read. */
  open(): Promise<MidiOutput>
}

/** What the script player reads from the open wave. Positions are frames; `selLength` is 0 with no selection. */
export interface ScriptHostState {
  hasWave: boolean
  hasSelection: boolean
  rate: number
  length: number
  selStart: number
  selLength: number
  cursor: number
}

/** The app as the script player drives it. The host decides what each command name does. */
export interface ScriptHost {
  state(): ScriptHostState
  /** Selects frames `start` to `end`, both included; `end = start - 1` puts the cursor at `start` with no selection. */
  select(start: number, end: number): void
  /** Runs one command. `pause` asks it to stop at its dialog. Rejects with a readable message on failure. */
  run(command: string, params: string[], pause: boolean): Promise<void>
  alert(message: string): void
}
