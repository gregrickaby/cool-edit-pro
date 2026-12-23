// Storage backends for the application Store: IndexedDB in the browser, and memory for tests.

import type {
  Backend,
  FileChanges,
  KV,
  MultitrackBackend,
  PresetBackend,
  ScriptBackend,
  TakeBackend,
  TakeInfo,
} from '../application/ports.ts'
import type { StoredChannels, StoredMeta } from '../application/store.ts'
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

/** The memory backend's stores also take writes, which tests use to set them up. */
export type MemoryBackend = Backend & { meta: KV<StoredMeta>; samples: KV<StoredChannels>; raw: KV<StoredChannels> }

export function memoryBackend(): MemoryBackend {
  const meta = new Map<string, StoredMeta>()
  const samples = new Map<string, StoredChannels>()
  const raw = new Map<string, StoredChannels>()
  return {
    meta: memoryKV(meta),
    samples: memoryKV(samples),
    raw: memoryKV(raw),
    change: async (id, make) => {
      // No await, so nothing comes between the read and the writes. Every value is copied before the first is stored,
      // so one that can't be copied leaves all of them alone.
      const copy: FileChanges = structuredClone(make(structuredClone(meta.get(id))))
      apply(meta, id, copy.meta)
      apply(samples, id, copy.samples)
      apply(raw, id, copy.raw)
    },
  }
}

export function memoryMultitrackBackend(): MultitrackBackend {
  return { sessions: memoryKV(), sources: memoryKV() }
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
  } catch (e) {
    // A request that throws, such as a put of a value that can't be cloned, mustn't leave the ones before it to commit.
    done.catch(() => undefined)
    tx.abort()
    throw e
  }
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

const FILE_STORES = ['meta', 'samples', 'raw'] as const

// Each backend returns at once and opens its database in the background.
// Files saved before the rename sit in `vo-recorder`; the first open moves them over, then deletes it.
export function idbBackend(dbName = 'cool-edit-pro-files', oldName = 'vo-recorder'): Backend {
  const db = openDb(dbName, FILE_STORES).then(async (to) => {
    await moveDatabase(oldName, to, FILE_STORES).catch((e: unknown) =>
      console.error(`Could not move the files out of ${oldName}; they stay there until the next load.`, e),
    )
    return to
  })
  return {
    meta: idbKV(db, 'meta'),
    samples: idbKV(db, 'samples'),
    raw: idbKV(db, 'raw'),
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
    keys: async (s) => (await req(store(s, 'readonly').getAllKeys())).map(String),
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
  const db = openDb(dbName, ['sessions', 'sources'])
  return { sessions: idbKV(db, 'sessions'), sources: idbKV(db, 'sources') }
}

// Script collections keep their `.scp` text in a database of their own.
export function idbScriptBackend(dbName = 'cool-edit-pro-scripts'): ScriptBackend {
  const db = openDb(dbName, ['collections', 'last'])
  return { collections: idbKV(db, 'collections'), last: idbKV(db, 'last') }
}

const chunksOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity])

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
    chunks: async (id) => (await req((await read('chunks')).getAll(chunksOf(id)))) as Channels[],
    remove: (id) =>
      write(db(), ['takes', 'chunks'], (tx) => {
        tx.objectStore('takes').delete(id)
        tx.objectStore('chunks').delete(chunksOf(id))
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
