// Saved files. Metadata, edited audio and the raw recording live in separate
// stores, so listing files doesn't load audio and saving edits can't touch the raw copy.

import { frameCount, type Audio, type SampleFormat } from '../domain/audio.ts'
import { DEFAULT_TEMPO, parseTempo, type Tempo } from '../domain/tempo.ts'
import { createPendingWrites, type PendingWrites } from './pending-writes.ts'
import type { Backend, Timers } from './ports.ts'

export interface FileMeta {
  id: string
  name: string
  created: number
  updated: number
  /** The edited audio's format. */
  format: SampleFormat
  /** The raw recording's format. Edits never change it. */
  rawFormat: SampleFormat
  seconds: number
  /** Edit Tempo's tempo for the file. Loaded metadata always has one: a stored one that doesn't validate is replaced. */
  tempo?: Tempo
}

/** Metadata as stored. Files saved before formats existed have `sampleRate` and no `format`. */
export type StoredMeta = Omit<FileMeta, 'format' | 'rawFormat'> &
  Partial<Pick<FileMeta, 'format' | 'rawFormat'>> & { sampleRate?: number }

/** Audio as stored: one array per channel, or a bare array from before channels existed. */
export type StoredChannels = Float32Array | Float32Array[]

/** Stored in place of a new file's samples: they are the raw recording's until the first save. */
export interface SameAsRaw {
  sameAsRaw: true
}

export type StoredSamples = StoredChannels | SameAsRaw

export interface FileRecord extends FileMeta {
  audio: Audio
  raw: Audio
}

function toMeta(m: StoredMeta): FileMeta {
  const legacy: SampleFormat = { sampleRate: m.sampleRate ?? 48000, bits: 32, channels: 1 }
  const { sampleRate: _sampleRate, ...rest } = m
  return {
    ...rest,
    format: m.format ?? legacy,
    rawFormat: m.rawFormat ?? legacy,
    tempo: parseTempo(m.tempo) ?? { ...DEFAULT_TEMPO },
  }
}

const toChannels = (s: StoredChannels): Float32Array[] => (Array.isArray(s) ? s : [s])

const isSameAsRaw = (s: StoredSamples): s is SameAsRaw => 'sameAsRaw' in s

export class Store {
  #b: Backend
  #newId: () => string
  #now: () => number
  #writes: PendingWrites

  constructor(backend: Backend, newId: () => string, now: () => number, writes = createPendingWrites()) {
    this.#b = backend
    this.#newId = newId
    this.#now = now
    this.#writes = writes
  }

  async create(name: string, audio: Audio): Promise<FileRecord> {
    const t = this.#now()
    const meta: FileMeta = {
      id: this.#newId(),
      name,
      created: t,
      updated: t,
      format: audio.format,
      rawFormat: audio.format,
      seconds: frameCount(audio.data) / audio.format.sampleRate,
      tempo: { ...DEFAULT_TEMPO },
    }
    // The audio is stored once: Chromium limits how much one transaction can hold.
    await this.#writes.track(() =>
      this.#b.change(meta.id, () => ({ meta, samples: { sameAsRaw: true }, raw: [...audio.data] })),
    )
    const copy = (): Audio => ({ format: audio.format, data: audio.data.map((c) => c.slice()) })
    return { ...meta, audio: copy(), raw: copy() }
  }

  async get(id: string): Promise<FileRecord | undefined> {
    const stored = await this.#b.meta.get(id)
    if (!stored) return undefined
    const meta = toMeta(stored)
    const [samples, raw] = await Promise.all([this.#b.samples.get(id), this.#b.raw.get(id)])
    if (!samples || !raw) return undefined
    const rawData = toChannels(raw)
    // A copy, so that editing the audio in place never changes the raw recording.
    const data = isSameAsRaw(samples) ? rawData.map((c) => c.slice()) : toChannels(samples)
    return {
      ...meta,
      audio: { format: meta.format, data },
      raw: { format: meta.rawFormat, data: rawData },
    }
  }

  async has(id: string): Promise<boolean> {
    return (await this.#b.meta.get(id)) !== undefined
  }

  /** Saves edited audio. Does nothing if the file was removed. Resolves whether it wrote. */
  async save(rec: { id: string; audio: Audio }): Promise<boolean> {
    const { audio } = rec
    let wrote = false
    await this.#b.change(rec.id, (stored) => {
      if (!stored) return {}
      const meta: FileMeta = {
        ...toMeta(stored),
        format: audio.format,
        updated: this.#now(),
        seconds: frameCount(audio.data) / audio.format.sampleRate,
      }
      wrote = true
      return { meta, samples: [...audio.data] }
    })
    return wrote
  }

  async rename(id: string, name: string): Promise<void> {
    await this.#update(id, (m) => ({ ...m, name }))
  }

  /** Saves a file's tempo. Does nothing if the file was removed. */
  async setTempo(id: string, tempo: Tempo): Promise<void> {
    await this.#update(id, (m) => ({ ...m, tempo }))
  }

  async remove(id: string): Promise<void> {
    await this.#b.change(id, () => ({ meta: null, samples: null, raw: null }))
  }

  /** Changes a file's stored metadata. Writes nothing if the file was removed. */
  #update(id: string, edit: (m: FileMeta) => FileMeta): Promise<void> {
    return this.#b.change(id, (stored) => (stored ? { meta: edit(toMeta(stored)) } : {}))
  }

  /** Files, most recently updated first. */
  async list(): Promise<FileMeta[]> {
    return (await this.#b.meta.all()).map(toMeta).toSorted((a, b) => b.updated - a.updated)
  }
}

/**
 * Debounced save: waits `delayMs` after the last schedule, then saves the latest value. A failed save leaves the value
 * waiting, unless a newer one was scheduled, and the next flush tries again and rejects with the error if it fails.
 * `pending` is true while a value waits or a save runs, so it is false only once nothing is left unsaved.
 * While a save runs, at most one more waits behind it. It saves the latest value when it starts, and every flush made
 * while it waits settles with it. `cancel` drops it, which resolves those flushes with nothing saved.
 * `on.saved` runs after each save that succeeds, unless `save` resolved false because it wrote nothing. `on.failed`
 * runs after each failed save that leaves its value waiting to be tried again, so not for one that a newer save or
 * `cancel` has overtaken.
 */
export function autosaver<T>(
  save: (value: T) => Promise<boolean | void>,
  delayMs: number,
  timers: Timers,
  on: { failed?: (e: unknown) => void; saved?: () => void } = {},
) {
  let timer: unknown
  let latest: T
  let waiting = false
  let cancels = 0
  let running: Promise<void> | undefined
  let next: Promise<void> | undefined

  const stopTimer = () => {
    timers.clear(timer)
    timer = undefined
  }
  const start = () => {
    stopTimer()
    waiting = false
    const value = latest
    const cancelsAtStart = cancels
    running = Promise.resolve()
      .then(() => save(value))
      .then(
        (wrote) => {
          running = undefined
          if (wrote !== false) on.saved?.()
          return undefined
        },
        (e: unknown) => {
          running = undefined
          if (!next && cancels === cancelsAtStart) {
            waiting = true
            on.failed?.(e)
          }
          throw e
        },
      )
    return running
  }
  const startAfter = (current: Promise<void>) => {
    const queued: Promise<void> = current
      .catch(() => undefined)
      .then(() => {
        // `cancel` dropped this one.
        if (next !== queued) return undefined
        next = undefined
        return start()
      })
    return queued
  }
  const run = () => {
    stopTimer()
    if (next) return next
    if (!waiting) return running ?? Promise.resolve()
    if (!running) return start()
    return (next = startAfter(running))
  }
  const onTimer = () => void run().catch(() => undefined)

  return {
    get pending() {
      return waiting || running !== undefined || next !== undefined
    },
    schedule(value: T) {
      latest = value
      waiting = true
      stopTimer()
      timer = timers.set(onTimer, delayMs)
    },
    flush: run,
    /** Drops the waiting value and save, and waits for a save already running, without trying it again. */
    async cancel(): Promise<void> {
      stopTimer()
      waiting = false
      next = undefined
      cancels++
      // The dropped save's failure goes with it, so a flush made meanwhile with nothing waiting doesn't reject.
      running = running?.catch(() => undefined)
      await running
    },
  }
}
