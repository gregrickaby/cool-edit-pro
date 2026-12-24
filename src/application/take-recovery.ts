// Crash-safe recording: a take is saved in chunks while it records, and an unfinished one becomes a file on the next load.

import type { Audio, Channels, SampleFormat } from '../domain/audio.ts'
import { concat } from '../domain/edits.ts'
import { errorText } from '../domain/error-text.ts'
import type { TakeBackend, TakeLocks } from './ports.ts'

/** Seconds of audio in each saved chunk. */
export const TAKE_CHUNK_S = 2

export interface TakeSaverDeps {
  takes: TakeBackend
  locks: TakeLocks
  newId: () => string
  now: () => number
  /** `write`: the take isn't saved while it records. `remove`: it is saved, but its chunks could not be deleted. */
  onError: (e: unknown, stage: 'write' | 'remove') => void
}

/** The state of one take being recorded. */
interface Take {
  id: string
  chunkFrames: number
  /** Blocks not written yet, and their frames. */
  buffer: Channels[]
  frames: number
  /** Index of the next chunk. */
  index: number
  /** The last queued write. Each one starts after the one before. */
  queue: Promise<void>
  release: (() => void) | null
  /** Set by the first failure, after which nothing more is written, so a saved take never has a gap. */
  failed: boolean
}

export class TakeSaver {
  #d: TakeSaverDeps
  #take: Take | null = null

  constructor(deps: TakeSaverDeps) {
    this.#d = deps
  }

  /** Starts a take. Never throws; failures go to `onError`. */
  begin(format: SampleFormat): void {
    if (this.#take) void this.finish(false)
    try {
      const info = { id: this.#d.newId(), format, startedAt: this.#d.now() }
      const take: Take = {
        id: info.id,
        chunkFrames: TAKE_CHUNK_S * format.sampleRate,
        buffer: [],
        frames: 0,
        index: 0,
        queue: Promise.resolve(),
        release: null,
        failed: false,
      }
      this.#take = take
      this.#queue(take, async () => {
        // The lock comes first: another tab recovers any take it sees with a free lock.
        take.release = await this.#d.locks.hold(take.id)
        if (!take.release) throw new Error('Could not lock the take, so it is not saved while it records.')
        await this.#d.takes.start(info)
      })
    } catch (e) {
      this.#d.onError(e, 'write')
    }
  }

  /** Buffers a block and writes a chunk each time `TAKE_CHUNK_S` of audio is buffered. */
  push(block: Channels): void {
    const take = this.#take
    if (!take || take.failed) return
    take.buffer.push(block)
    take.frames += block[0]?.length ?? 0
    if (take.frames >= take.chunkFrames) this.#write(take)
  }

  /** Waits for pending writes, removes the take when `saved`, keeps it otherwise, and frees the lock. */
  async finish(saved: boolean): Promise<void> {
    const take = this.#take
    if (!take) return
    this.#take = null
    if (!saved && take.frames > 0) this.#write(take)
    await take.queue
    try {
      if (saved && take.release) await this.#d.takes.remove(take.id)
    } catch (e) {
      this.#d.onError(e, 'remove')
    } finally {
      take.release?.()
    }
  }

  /**
   * Runs `store`, which saves the finished take as a file, then removes the take. When `store` rejects, the take is
   * kept for the next load and the error passed on.
   */
  async settle<T>(store: () => Promise<T>): Promise<T> {
    let result: T
    try {
      result = await store()
    } catch (e) {
      await this.finish(false)
      throw e
    }
    await this.finish(true)
    return result
  }

  /** Queues the buffered blocks as one chunk. */
  #write(take: Take): void {
    try {
      const chunk = concat(take.buffer)
      const index = take.index++
      take.buffer = []
      take.frames = 0
      this.#queue(take, () => this.#d.takes.append(take.id, index, chunk))
    } catch (e) {
      this.#fail(take, e)
    }
  }

  #queue(take: Take, task: () => Promise<void>): void {
    take.queue = take.queue.then(() => (take.failed ? undefined : task())).catch((e: unknown) => this.#fail(take, e))
  }

  /** Stops writing the take and reports its first failure. */
  #fail(take: Take, e: unknown): void {
    if (take.failed) return
    take.failed = true
    take.buffer = []
    take.frames = 0
    this.#d.onError(e, 'write')
  }
}

export interface RecoverDeps {
  takes: TakeBackend
  locks: TakeLocks
  save: (audio: Audio) => Promise<string>
  /** Gets why each take counted in `failed` could not be recovered. */
  onError?: (e: unknown) => void
}

export interface RecoverResult {
  names: string[]
  failed: number
}

/** Saves each unfinished take that no tab holds as a file. */
export async function recoverTakes({ takes, locks, save, onError }: RecoverDeps): Promise<RecoverResult> {
  const result: RecoverResult = { names: [], failed: 0 }
  for (const { id, format } of await takes.list()) {
    try {
      const release = await locks.hold(id)
      if (!release) continue
      try {
        // Read under the lock: another tab may have recovered the take since it was listed.
        const chunks = await takes.chunks(id)
        if (chunks.length === 0) {
          await takes.remove(id)
          continue
        }
        const data = concat(chunks)
        result.names.push(await save({ format: { ...format, channels: data.length as 1 | 2 }, data }))
        // The file is saved, so a failed remove only means the next load saves it again.
        await takes.remove(id).catch(() => undefined)
      } finally {
        release()
      }
    } catch (e) {
      result.failed++
      onError?.(e)
    }
  }
  return result
}

/** What to tell the user when a take's chunks could not be written or removed. */
export function takeErrorMessage(e: unknown, stage: 'write' | 'remove'): string {
  return stage === 'write'
    ? `This take isn't being saved while it records: ${errorText(e)}`
    : `The take is saved, but its recovery copy could not be removed, so it may come back as a duplicate on the next load: ${errorText(e)}`
}

/** Why a stored take did not open, after the status that says it was saved. */
export function notOpenedMessage(reason: string): string {
  return `It didn’t open, because ${reason.replace(/\.$/, '')}.`
}

/** What to tell the user after `recoverTakes`, or '' when it found nothing. `reason` is why the first one failed. */
export function recoveryMessage({ names, failed }: RecoverResult, reason?: string): string {
  const quoted = names.map((name) => `“${name}”`).join(', ')
  const why = reason ? `: ${reason.replace(/\.$/, '')}` : ''
  const parts: string[] = []
  if (names.length === 1) parts.push(`Recovered ${quoted} from an interrupted recording.`)
  if (names.length > 1) parts.push(`Recovered ${names.length} interrupted recordings: ${quoted}.`)
  if (failed === 1) parts.push(`Could not recover 1 interrupted recording${why}. It is kept for the next load.`)
  if (failed > 1)
    parts.push(`Could not recover ${failed} interrupted recordings${why}. They are kept for the next load.`)
  return parts.join(' ')
}

/** Recovers unfinished takes and gives the message to show, or ''. */
export async function recoveryStatus(deps: Omit<RecoverDeps, 'onError'>): Promise<string> {
  let reason: string | undefined
  const result = await recoverTakes({ ...deps, onError: (e) => (reason ??= errorText(e)) })
  return recoveryMessage(result, reason)
}
