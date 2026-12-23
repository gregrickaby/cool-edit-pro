// Storage backends for the application Store: IndexedDB in the browser, and memory for tests.

import type { Backend, KV, MultitrackBackend, PresetBackend, ScriptBackend, TakeBackend } from '../application/ports.ts'

function memoryKV<T>(): KV<T> {
  const m = new Map<string, T>()
  return {
    get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    put: async (k, v) => void m.set(k, structuredClone(v)),
    delete: async (k) => void m.delete(k),
    all: async () => [...m.values()].map((v) => structuredClone(v)),
  }
}

export function memoryBackend(): Backend {
  return { meta: memoryKV(), samples: memoryKV(), raw: memoryKV() }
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

export function memoryTakeBackend(): TakeBackend {
  throw new Error('not built yet')
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

function idbKV<T>(db: Promise<IDBDatabase>, name: string): KV<T> {
  const tx = async (mode: IDBTransactionMode) => (await db).transaction(name, mode).objectStore(name)
  return {
    get: async (k) => (await req((await tx('readonly')).get(k))) as T | undefined,
    put: async (k, v) => void (await req((await tx('readwrite')).put(v, k))),
    delete: async (k) => void (await req((await tx('readwrite')).delete(k))),
    all: async () => (await req((await tx('readonly')).getAll())) as T[],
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
  return { meta: idbKV(db, 'meta'), samples: idbKV(db, 'samples'), raw: idbKV(db, 'raw') }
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

function openDb(dbName: string, stores: readonly string[]): Promise<IDBDatabase> {
  const open = indexedDB.open(dbName, 1)
  open.onupgradeneeded = () => {
    for (const s of stores) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s)
  }
  return req(open)
}
