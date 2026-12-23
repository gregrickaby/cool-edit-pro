// Crash-safe recording: a take is saved in chunks while it records, and an unfinished one becomes a file on the next load.

import type { Audio, Channels, SampleFormat } from '../domain/audio.ts'
import type { TakeBackend, TakeLocks } from './ports.ts'

/** Seconds of audio in each saved chunk. */
export const TAKE_CHUNK_S = 2

export interface TakeSaverDeps {
  takes: TakeBackend
  locks: TakeLocks
  newId: () => string
  now: () => number
  onError: (e: unknown) => void
}

export class TakeSaver {
  readonly deps: TakeSaverDeps

  constructor(deps: TakeSaverDeps) {
    this.deps = deps
  }

  /** Starts a take. Never throws; failures go to `onError`. */
  begin(_format: SampleFormat): void {
    throw new Error('not built yet')
  }

  /** Buffers a block and writes a chunk each time `TAKE_CHUNK_S` of audio is buffered. */
  push(_block: Channels): void {
    throw new Error('not built yet')
  }

  /** Waits for pending writes, removes the take when `saved`, keeps it otherwise, and frees the lock. */
  async finish(_saved: boolean): Promise<void> {
    throw new Error('not built yet')
  }
}

export interface RecoverDeps {
  takes: TakeBackend
  locks: TakeLocks
  save: (audio: Audio) => Promise<string>
}

export interface RecoverResult {
  names: string[]
  failed: number
}

/** Saves each unfinished take that no tab holds as a file. */
export async function recoverTakes(_deps: RecoverDeps): Promise<RecoverResult> {
  throw new Error('not built yet')
}
