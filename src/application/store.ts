// Saved files. Metadata, edited audio and the raw recording live in separate
// stores, so listing files doesn't load audio and saving edits can't touch the raw copy.

import { frameCount, type Audio, type SampleFormat } from '../domain/audio.ts'
import { DEFAULT_TEMPO, parseTempo, type Tempo } from '../domain/tempo.ts'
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

export class Store {
  #b: Backend
  #newId: () => string
  #now: () => number
  #metaQueue: Promise<unknown> = Promise.resolve()

  constructor(backend: Backend, newId: () => string, now: () => number) {
    this.#b = backend
    this.#newId = newId
    this.#now = now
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
    try {
      await this.#b.raw.put(meta.id, [...audio.data])
      await this.#b.samples.put(meta.id, [...audio.data])
      await this.#b.meta.put(meta.id, meta)
    } catch (e) {
      // Audio with no metadata is never listed, so nothing else would delete it.
      await Promise.allSettled([this.#b.meta, this.#b.samples, this.#b.raw].map((s) => s.delete(meta.id)))
      throw e
    }
    const copy = (): Audio => ({ format: audio.format, data: audio.data.map((c) => c.slice()) })
    return { ...meta, audio: copy(), raw: copy() }
  }

  async get(id: string): Promise<FileRecord | undefined> {
    const stored = await this.#b.meta.get(id)
    if (!stored) return undefined
    const meta = toMeta(stored)
    const [samples, raw] = await Promise.all([this.#b.samples.get(id), this.#b.raw.get(id)])
    if (!samples || !raw) return undefined
    return {
      ...meta,
      audio: { format: meta.format, data: toChannels(samples) },
      raw: { format: meta.rawFormat, data: toChannels(raw) },
    }
  }

  async has(id: string): Promise<boolean> {
    return (await this.#b.meta.get(id)) !== undefined
  }

  /** Saves edited audio. Does nothing if the file was removed, even while the audio was being written. */
  async save(rec: { id: string; audio: Audio }): Promise<void> {
    if (!(await this.#b.meta.get(rec.id))) return
    const { audio } = rec
    await this.#b.samples.put(rec.id, [...audio.data])
    const kept = await this.#update(rec.id, (m) => ({
      ...m,
      format: audio.format,
      updated: this.#now(),
      seconds: frameCount(audio.data) / audio.format.sampleRate,
    }))
    if (!kept) await this.#b.samples.delete(rec.id)
  }

  async rename(id: string, name: string): Promise<void> {
    await this.#update(id, (m) => ({ ...m, name }))
  }

  /** Saves a file's tempo. Does nothing if the file was removed. */
  async setTempo(id: string, tempo: Tempo): Promise<void> {
    await this.#update(id, (m) => ({ ...m, tempo }))
  }

  async remove(id: string): Promise<void> {
    await this.#queue(() => Promise.all([this.#b.meta.delete(id), this.#b.samples.delete(id), this.#b.raw.delete(id)]))
  }

  /** Runs `task` after the metadata changes queued before it, so one read-modify-write never undoes another. */
  #queue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#metaQueue.then(task, task)
    this.#metaQueue = run.catch(() => undefined)
    return run
  }

  /** Changes a file's stored metadata. Returns false, writing nothing, if the file was removed. */
  #update(id: string, change: (m: FileMeta) => FileMeta): Promise<boolean> {
    return this.#queue(async () => {
      const stored = await this.#b.meta.get(id)
      if (!stored) return false
      await this.#b.meta.put(id, change(toMeta(stored)))
      return true
    })
  }

  /** Files, most recently updated first. */
  async list(): Promise<FileMeta[]> {
    return (await this.#b.meta.all()).map(toMeta).toSorted((a, b) => b.updated - a.updated)
  }
}

/**
 * Debounced save: waits `delayMs` after the last schedule, then saves the latest value. A failed save leaves the value
 * pending, unless a newer one was scheduled, and the next flush tries again and rejects with the error if it fails.
 */
export function autosaver<T>(save: (value: T) => Promise<void>, delayMs: number, timers: Timers) {
  let timer: unknown
  let latest: T
  let pending = false
  let runs = 0
  let running: Promise<void> = Promise.resolve()

  const run = () => {
    timers.clear(timer)
    timer = undefined
    if (!pending) return running
    pending = false
    const value = latest
    const mine = ++runs
    running = running
      .catch(() => undefined)
      .then(() => save(value))
      .catch((e: unknown) => {
        if (mine === runs) pending = true
        throw e
      })
    return running
  }
  const onTimer = () => void run().catch(() => undefined)

  return {
    get pending() {
      return pending
    },
    schedule(value: T) {
      latest = value
      pending = true
      timers.clear(timer)
      timer = timers.set(onTimer, delayMs)
    },
    flush: run,
    /** Drops the pending value and waits for a save already running, without trying it again. */
    async cancel(): Promise<void> {
      timers.clear(timer)
      timer = undefined
      pending = false
      runs++
      await running.catch(() => undefined)
    },
  }
}
