// Storage backends for the application Store: IndexedDB in the browser, and memory for tests.

import type {
  Backend,
  ChunkRef,
  ChunkStore,
  FileChanges,
  KV,
  MultitrackBackend,
  PresetBackend,
  ScriptBackend,
  TakeBackend,
  TakeInfo,
} from '../application/ports.ts'
import type { StoredSource } from '../application/multitrack-store.ts'
import type { StoredChannels, StoredMeta, StoredSamples } from '../application/store.ts'
import type { Channels } from '../domain/audio.ts'

function memoryKV<T>(m = new Map<string, T>()): KV<T> {
  return {
    get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    put: async (k, v) => void m.set(k, structuredClone(v)),
    delete: async (k) => void m.delete(k),
    all: async () => [...m.values()].map((v) => structuredClone(v)),
  }
}

function apply<T>(m: Map<string, T>, key: string, value: T | null | undefined) {
  if (value === null) m.delete(key)
  else if (value !== undefined) m.set(key, value)
}

/** The generation chunks are written under: the one `ref` names. Throws without a ref. */
function namedGeneration(ref: ChunkRef | undefined): number {
  if (!ref) throw new Error('These audio chunks have no record to name them.')
  return ref.generation
}

/** `chunks` copied, with the generation `ref` names for them. Without chunks, undefined. */
function copyNamed(ref: ChunkRef | undefined, chunks?: Iterable<Channels>) {
  if (!chunks) return undefined
  return { generation: namedGeneration(ref), chunks: Array.from(chunks, (c) => structuredClone(c)) }
}

/** Chunks in memory, by file id and then `generation:index`. */
function memoryChunks(m = new Map<string, Map<string, Channels>>()) {
  const set = (id: string, generation: number, index: number, chunk: Channels) =>
    void m.set(id, (m.get(id) ?? new Map<string, Channels>()).set(`${generation}:${index}`, chunk))
  const clear = (id: string, keep?: number) => {
    const held = m.get(id) ?? new Map<string, Channels>()
    for (const key of held.keys()) if (!key.startsWith(`${keep}:`)) held.delete(key)
  }
  const store: ChunkStore = {
    putChunk: async (id, generation, index, chunk) => set(id, generation, index, structuredClone(chunk)),
    chunk: async (id, generation, index) => structuredClone(m.get(id)?.get(`${generation}:${index}`)),
    clearChunks: async (id, keep) => clear(id, keep),
  }
  /** Deletes `id`'s chunks, except those of generation `keep`, or all of them to write `added`. */
  const replace = (id: string, keep: number | undefined, added?: ReturnType<typeof copyNamed>) => {
    clear(id, added ? undefined : keep)
    added?.chunks.forEach((c, index) => set(id, added.generation, index, c))
  }
  return { store, clear, replace }
}

/** The memory backend's stores also take writes, which tests use to set them up. */
export type MemoryBackend = Backend & {
  meta: KV<StoredMeta>
  samples: KV<StoredSamples> & ChunkStore
  raw: KV<StoredChannels> & ChunkStore
}

export function memoryBackend(): MemoryBackend {
  const meta = new Map<string, StoredMeta>()
  const samples = new Map<string, StoredSamples>()
  const raw = new Map<string, StoredChannels>()
  const samplesChunks = memoryChunks()
  const rawChunks = memoryChunks()
  return {
    meta: memoryKV(meta),
    samples: { ...memoryKV(samples), ...samplesChunks.store },
    raw: { ...memoryKV(raw), ...rawChunks.store },
    change: async (id, make) => {
      // No await, so nothing comes between the read and the writes. Every value is copied before the first is stored,
      // so one that can't be copied leaves all of them alone.
      const made: FileChanges = make(structuredClone(meta.get(id)))
      const { samplesChunks: newSamples, rawChunks: newRaw, ...records } = made
      const copy = structuredClone(records)
      const samplesCopies = copyNamed(copy.meta?.samplesChunks, newSamples)
      const rawCopies = copyNamed(copy.meta?.rawChunks, newRaw)
      apply(meta, id, copy.meta)
      apply(samples, id, copy.samples)
      apply(raw, id, copy.raw)
      if (copy.samples !== undefined || samplesCopies)
        samplesChunks.replace(id, copy.meta?.samplesChunks?.generation, samplesCopies)
      if (copy.raw !== undefined || rawCopies) rawChunks.replace(id, copy.meta?.rawChunks?.generation, rawCopies)
    },
  }
}

export function memoryMultitrackBackend(): MultitrackBackend {
  const records = new Map<string, StoredSource>()
  const chunks = memoryChunks()
  return {
    sessions: memoryKV(),
    sources: {
      ...memoryKV(records),
      ...chunks.store,
      put: async (id, value, added) => {
        const copy = structuredClone(value)
        const ref = 'chunks' in copy ? copy.chunks : undefined
        const copies = copyNamed(ref, added)
        records.set(id, copy)
        chunks.replace(id, ref?.generation, copies)
      },
      delete: async (id) => {
        records.delete(id)
        chunks.clear(id)
      },
    },
  }
}

export function memoryScriptBackend(): ScriptBackend {
  return { collections: memoryKV(), last: memoryKV() }
}

export function memoryPresetBackend(): PresetBackend {
  return { presets: memoryKV(), favorites: memoryKV() }
}

const oldestFirst = (takes: TakeInfo[]) => takes.toSorted((a, b) => a.startedAt - b.startedAt)

export function memoryTakeBackend(): TakeBackend {
  const takes = new Map<string, TakeInfo>()
  const saved = new Map<string, Map<number, Channels>>()
  return {
    start: async (take) => void takes.set(take.id, structuredClone(take)),
    append: async (id, index, chunk) => {
      const chunks = saved.get(id) ?? new Map<number, Channels>()
      saved.set(id, chunks.set(index, structuredClone(chunk)))
    },
    list: async () => oldestFirst(structuredClone([...takes.values()])),
    chunks: async (id) => {
      const chunks = [...(saved.get(id) ?? [])].toSorted(([a], [b]) => a - b)
      return chunks.map(([, chunk]) => structuredClone(chunk))
    },
    remove: async (id) => {
      takes.delete(id)
      saved.delete(id)
    },
  }
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

/**
 * Resolves once `tx` commits. A request can succeed and the commit still fail, such as when the quota runs out, so a
 * write isn't done before this.
 */
export function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = (e) => reject((e.target as IDBRequest).error)
    tx.onabort = () => reject(tx.error ?? new Error('The write was aborted.'))
  })
}

/** Makes `change` in one transaction over `stores` and waits for it to commit. */
async function write(
  db: Promise<IDBDatabase>,
  stores: string | string[],
  change: (tx: IDBTransaction) => void,
): Promise<void> {
  const tx = (await db).transaction(stores, 'readwrite')
  const done = committed(tx)
  try {
    change(tx)
  } catch (error) {
    // Without this, the requests made before the throw would commit.
    tx.abort()
    await done.catch(() => undefined)
    throw error
  }
  // A page being unloaded never gets the request's success event, which the commit would otherwise wait for.
  if (globalThis.document?.visibilityState === 'hidden') tx.commit()
  await done
}

function idbKV<T>(db: Promise<IDBDatabase>, name: string): KV<T> {
  const read = async () => (await db).transaction(name, 'readonly').objectStore(name)
  return {
    get: async (k) => (await req((await read()).get(k))) as T | undefined,
    put: (k, v) => write(db, name, (tx) => tx.objectStore(name).put(v, k)),
    delete: (k) => write(db, name, (tx) => tx.objectStore(name).delete(k)),
    all: async () => (await req((await read()).getAll())) as T[],
  }
}

/** The keys of every chunk of `id`: they are arrays that start with it. */
const allChunks = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity])

/** Deletes `id`'s chunks in `store`, except those of generation `keep`. */
function deleteChunks(store: IDBObjectStore, id: string, keep?: number) {
  if (keep === undefined) return void store.delete(allChunks(id))
  // `[id, keep]` sorts before every chunk of that generation.
  store.delete(IDBKeyRange.bound([id, 0], [id, keep]))
  store.delete(IDBKeyRange.bound([id, keep + 1], [id, Infinity]))
}

/** Puts `chunks` one at a time, all before returning, so they are in the transaction `store` belongs to. */
function putAll(store: IDBObjectStore, id: string, generation: number, chunks: Iterable<Channels>) {
  let index = 0
  for (const chunk of chunks) store.put([...chunk], [id, generation, index++])
}

function idbChunks(db: Promise<IDBDatabase>, name: string): ChunkStore {
  const read = async () => (await db).transaction(name, 'readonly').objectStore(name)
  return {
    putChunk: (id, generation, index, chunk) =>
      write(db, name, (tx) => tx.objectStore(name).put([...chunk], [id, generation, index])),
    chunk: async (id, generation, index) =>
      (await req((await read()).get([id, generation, index]))) as Channels | undefined,
    clearChunks: (id, keep) => write(db, name, (tx) => deleteChunks(tx.objectStore(name), id, keep)),
  }
}

/** The id a key belongs to: a record's key, or the first part of a chunk's. */
const idOf = (key: IDBValidKey) => String(Array.isArray(key) ? key[0] : key)

/** A store that holds chunks, and the generation its owner record names for them. */
interface Chunked {
  store: string
  generation: (owner: unknown) => number | undefined
}

/**
 * Deletes the chunks an owner record in `owners` doesn't name, all of an id's when it has none: those of a save cut off
 * before it wrote its record. Reads keys, and the records of the ids that have chunks.
 */
function sweepChunks(db: IDBDatabase, owners: string, chunked: readonly Chunked[]): Promise<void> {
  const tx = db.transaction([...new Set([owners, ...chunked.map((c) => c.store)])], 'readwrite')
  const done = committed(tx)
  for (const { store: name, generation } of chunked) {
    const store = tx.objectStore(name)
    const found = store.getAllKeys()
    found.onsuccess = () => {
      const byId = new Map<string, IDBValidKey[][]>()
      for (const key of found.result) {
        if (!Array.isArray(key)) continue
        const id = idOf(key)
        const keys = byId.get(id)
        if (keys) keys.push(key)
        else byId.set(id, [key])
      }
      for (const [id, keys] of byId) {
        const owner = tx.objectStore(owners).get(id)
        owner.onsuccess = () => {
          const named = generation(owner.result)
          for (const key of keys) if (key[1] !== named) store.delete(key)
        }
      }
    }
  }
  return done
}

/** Runs the sweep before `db` is handed on. A failed one only leaves chunks behind, so it doesn't stop the app. */
async function swept(db: IDBDatabase, owners: string, chunked: readonly Chunked[]): Promise<IDBDatabase> {
  await sweepChunks(db, owners, chunked).catch((e: unknown) =>
    console.error('Could not delete the audio of saves that were cut off.', e),
  )
  return db
}

const FILE_STORES = ['meta', 'samples', 'raw'] as const

// Each backend returns at once and opens its database in the background.
// Files saved before the rename sit in `vo-recorder`; the first open moves them over, then deletes it.
export function idbBackend(dbName = 'cool-edit-pro-files', oldName = 'vo-recorder'): Backend {
  const db = openDb(dbName, FILE_STORES).then(async (to) => {
    await moveDatabase(oldName, to, FILE_STORES).catch((e: unknown) =>
      console.error(`Could not move the files out of ${oldName}; they stay there until the next load.`, e),
    )
    return swept(to, 'meta', [
      { store: 'samples', generation: (meta) => (meta as StoredMeta | undefined)?.samplesChunks?.generation },
      { store: 'raw', generation: (meta) => (meta as StoredMeta | undefined)?.rawChunks?.generation },
    ])
  })
  return {
    meta: idbKV(db, 'meta'),
    samples: { ...idbKV<StoredSamples>(db, 'samples'), ...idbChunks(db, 'samples') },
    raw: { ...idbKV<StoredChannels>(db, 'raw'), ...idbChunks(db, 'raw') },
    change: async (id, make) => {
      const tx = (await db).transaction(FILE_STORES, 'readwrite')
      const done = committed(tx)
      let thrown: { error: unknown } | undefined
      const read = tx.objectStore('meta').get(id)
      // The writes are issued from the read's own event, while the transaction is still active.
      read.onsuccess = () => {
        try {
          const changes = make(read.result as StoredMeta | undefined)
          for (const s of FILE_STORES) {
            const value = changes[s]
            if (value === null) tx.objectStore(s).delete(id)
            else if (value !== undefined) tx.objectStore(s).put(value, id)
          }
          for (const s of ['samples', 'raw'] as const) {
            const chunks = changes[`${s}Chunks`]
            if (changes[s] === undefined && !chunks) continue
            const ref = changes.meta?.[`${s}Chunks`]
            deleteChunks(tx.objectStore(s), id, chunks ? undefined : ref?.generation)
            if (chunks) putAll(tx.objectStore(s), id, namedGeneration(ref), chunks)
          }
        } catch (error) {
          thrown = { error }
          tx.abort()
        }
      }
      await done.catch((e: unknown) => {
        throw thrown ? thrown.error : e
      })
    },
  }
}

/** Reads and writes records by store name and key, so the database move can be tested on maps. */
export interface RecordStores {
  keys(store: string): Promise<string[]>
  get(store: string, key: string): Promise<unknown>
  put(store: string, key: string, value: unknown): Promise<void>
}

/**
 * Copies every record of `stores` from `from` to `to`, one record at a time, then returns true only if `to` holds
 * every key of `from`. A key `to` already has is skipped: after an interrupted copy, it arrived and may have been
 * edited since, so running it again is safe.
 */
export async function copyRecords(from: RecordStores, to: RecordStores, stores: readonly string[]): Promise<boolean> {
  for (const s of stores) {
    const done = new Set(await to.keys(s))
    for (const k of await from.keys(s)) {
      if (done.has(k)) continue
      const v = await from.get(s, k)
      if (v !== undefined) await to.put(s, k, v)
    }
  }
  for (const s of stores) {
    const have = new Set(await to.keys(s))
    if (!(await from.keys(s)).every((k) => have.has(k))) return false
  }
  return true
}

function idbRecords(db: IDBDatabase): RecordStores {
  const store = (s: string, mode: IDBTransactionMode) => db.transaction(s, mode).objectStore(s)
  return {
    keys: async (s) => (await req(store(s, 'readonly').getAllKeys())).map(idOf),
    get: (s, k) => req(store(s, 'readonly').get(k)),
    put: async (s, k, v) => void (await req(store(s, 'readwrite').put(v, k))),
  }
}

/** Moves the records of an old database into `to` and deletes it once every key has arrived. */
async function moveDatabase(oldName: string, to: IDBDatabase, stores: readonly string[]): Promise<void> {
  const old = await lockExisting(oldName)
  if (!old) return
  const present = stores.filter((s) => old.objectStoreNames.contains(s))
  const moved = await copyRecords(idbRecords(old), idbRecords(to), present)
  old.close()
  if (moved) indexedDB.deleteDatabase(oldName)
}

/**
 * Opens an existing database one version up. That waits until its other connections close, so a tab still on the old
 * build can't write to it during the move, and an old build can't open it again afterwards.
 */
async function lockExisting(name: string): Promise<IDBDatabase | null> {
  const probe = await openExisting(name)
  if (!probe) return null
  const version = probe.version + 1
  probe.close()
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name, version)
    open.onblocked = () => console.warn(`Waiting for other tabs to close before moving the files out of ${name}.`)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
}

/** Opens a database only if it exists. Aborting the upgrade of a new one deletes it again. */
function openExisting(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name)
    let created = false
    open.onupgradeneeded = () => {
      created = true
      open.transaction?.abort()
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = (e) => {
      if (!created) return reject(open.error)
      e.preventDefault()
      resolve(null)
    }
  })
}

// Presets get their own database. Adding stores to the file database would mean a version
// upgrade on the database that holds the user's recordings.
export function idbPresetBackend(dbName = 'cool-edit-pro-presets'): PresetBackend {
  const db = openDb(dbName, ['presets', 'favorites'])
  return { presets: idbKV(db, 'presets'), favorites: idbKV(db, 'favorites') }
}

// The multitrack session gets its own database too, for the same reason.
export function idbMultitrackBackend(dbName = 'cool-edit-pro-sessions'): MultitrackBackend {
  const db = openDb(dbName, ['sessions', 'sources']).then((opened) =>
    swept(opened, 'sources', [
      {
        store: 'sources',
        generation: (source) => {
          const held = source as StoredSource | undefined
          return held && 'chunks' in held ? held.chunks.generation : undefined
        },
      },
    ]),
  )
  return {
    sessions: idbKV(db, 'sessions'),
    sources: {
      ...idbKV<StoredSource>(db, 'sources'),
      ...idbChunks(db, 'sources'),
      put: (id, value, chunks) =>
        write(db, 'sources', (tx) => {
          const store = tx.objectStore('sources')
          store.put(value, id)
          const ref = 'chunks' in value ? value.chunks : undefined
          deleteChunks(store, id, chunks ? undefined : ref?.generation)
          if (chunks) putAll(store, id, namedGeneration(ref), chunks)
        }),
      delete: (id) =>
        write(db, 'sources', (tx) => {
          tx.objectStore('sources').delete(id)
          deleteChunks(tx.objectStore('sources'), id)
        }),
    },
  }
}

// Script collections keep their `.scp` text in a database of their own.
export function idbScriptBackend(dbName = 'cool-edit-pro-scripts'): ScriptBackend {
  const db = openDb(dbName, ['collections', 'last'])
  return { collections: idbKV(db, 'collections'), last: idbKV(db, 'last') }
}

// Takes being recorded, for recovery after a crash. Chunks are keyed `[takeId, index]`, so they read in index order.
export function idbTakeBackend(dbName = 'cool-edit-pro-takes'): TakeBackend {
  // Opened on first use, so a browser without IndexedDB rejects the call that needs it.
  let opened: Promise<IDBDatabase> | undefined
  const db = async () => (opened ??= openDb(dbName, ['takes', 'chunks']))
  const read = async (store: string) => (await db()).transaction(store, 'readonly').objectStore(store)
  return {
    start: (take) => write(db(), 'takes', (tx) => tx.objectStore('takes').put(take, take.id)),
    append: (id, index, chunk) => write(db(), 'chunks', (tx) => tx.objectStore('chunks').put([...chunk], [id, index])),
    list: async () => oldestFirst((await req((await read('takes')).getAll())) as TakeInfo[]),
    chunks: async (id) => (await req((await read('chunks')).getAll(allChunks(id)))) as Channels[],
    remove: (id) =>
      write(db(), ['takes', 'chunks'], (tx) => {
        tx.objectStore('takes').delete(id)
        tx.objectStore('chunks').delete(allChunks(id))
      }),
  }
}

function openDb(dbName: string, stores: readonly string[]): Promise<IDBDatabase> {
  const open = indexedDB.open(dbName, 1)
  open.onupgradeneeded = () => {
    for (const s of stores) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s)
  }
  return req(open)
}
