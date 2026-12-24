// A small in-memory IndexedDB with only what `idbBackend()` uses. Transactions run one at a time, in the order they
// were made, which IndexedDB allows. A transaction commits one task after its last request has been answered.

/** Records by `JSON.stringify` of their keys, so array keys are equal by value. */
type Data = Map<string, { key: Key; value: unknown }>

type Key = string | number | Key[]

interface Range {
  lower: Key
  upper: Key
}

/** IndexedDB's key order: numbers, then strings, then arrays, compared item by item. */
function compare(a: Key, b: Key): number {
  const rank = (k: Key) => (typeof k === 'number' ? 0 : typeof k === 'string' ? 1 : 2)
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const order = compare(a[i]!, b[i]!)
      if (order) return order
    }
    return a.length - b.length
  }
  return a < b ? -1 : a > b ? 1 : 0
}

const isRange = (k: Key | Range): k is Range => typeof k === 'object' && !Array.isArray(k)

// Node has no `IDBKeyRange`, so importing this module gives it one.
Object.assign(globalThis, { IDBKeyRange: { bound: (lower: Key, upper: Key): Range => ({ lower, upper }) } })

interface Db {
  version: number
  stores: Map<string, Data>
  /** True while a connection is upgrading it. Other opens wait. */
  upgrading: boolean
}

interface FakeEvent {
  target: unknown
  preventDefault(): void
}

type Handler = ((e: FakeEvent) => void) | null

interface Request {
  result: unknown
  error: DOMException | null
  transaction: { abort(): void } | null
  onsuccess: Handler
  onerror: Handler
  onupgradeneeded: Handler
  onblocked: Handler
}

interface Connection {
  /** How many times the tab had died when this connection opened. */
  life: number
}

interface Tx {
  life: number
  done: boolean
  step(): void
  abort(): void
}

export interface FakeIndexedDB {
  /** Stands in for `globalThis.indexedDB`. */
  factory: IDBFactory
  /**
   * Counting put and delete requests from this call, the `n`th one kills the tab: its transaction aborts, and every
   * later request or transaction fails too, until `restart()`.
   */
  crashAt(n: number): void
  /** Starts a new tab on the committed data. Connections opened before a crash stay dead. */
  restart(): void
  /** Every committed key of one object store. Throws if the database or the store doesn't exist. */
  keys(dbName: string, store: string): unknown[]
  /** How many readwrite transactions were made. */
  writes(): number
  /** How many transactions `commit()` was called on. */
  commits(): number
}

const fail = (name: string, message: string) => new DOMException(message, name)

const fire = (handler: Handler, target: unknown) => handler?.({ target, preventDefault: () => undefined })

const request = (): Request => ({
  result: undefined,
  error: null,
  transaction: null,
  onsuccess: null,
  onerror: null,
  onupgradeneeded: null,
  onblocked: null,
})

/** Makes an empty in-memory IndexedDB. */
export function fakeIndexedDB(): FakeIndexedDB {
  const databases = new Map<string, Db>()
  const queue: Tx[] = []
  let running = false
  let life = 0
  let crashed = false
  let countdown = 0
  let commits = 0
  let writes = 0

  const pump = () => {
    if (running) return
    running = true
    const next = () => {
      while (queue[0]?.done) queue.shift()
      if (!queue.length) return void (running = false)
      queue[0].step()
      setImmediate(next)
    }
    setImmediate(next)
  }

  const enqueue = (tx: Tx) => {
    queue.push(tx)
    pump()
  }

  const kill = () => {
    crashed = true
    life++
    for (const tx of queue.filter((t) => !t.done)) tx.abort()
  }

  const transaction = (db: Db, conn: Connection, names: string | string[], mode: IDBTransactionMode) => {
    if (crashed || conn.life !== life) throw fail('InvalidStateError', 'The tab died.')
    const scope = typeof names === 'string' ? [names] : [...names]
    for (const s of scope) if (!db.stores.has(s)) throw fail('NotFoundError', `No object store ${s}.`)
    if (mode === 'readwrite') writes++
    const pending: { request: Request; run: () => unknown }[] = []
    const staged = new Map<string, Data>()
    const view = (s: string) => staged.get(s) ?? db.stores.get(s)!
    let committing = false

    const tx: Tx & { error: DOMException | null; oncomplete: Handler; onabort: Handler; onerror: Handler } & {
      objectStore(name: string): unknown
      commit(): void
    } = {
      life: conn.life,
      done: false,
      error: null,
      oncomplete: null,
      onabort: null,
      onerror: null,
      step() {
        const item = pending.shift()
        if (!item) {
          tx.done = true
          for (const [s, data] of staged) db.stores.set(s, data)
          return void fire(tx.oncomplete, tx)
        }
        const result = item.run()
        if (tx.done) return
        item.request.result = result
        fire(item.request.onsuccess, item.request)
      },
      abort() {
        if (tx.done) throw fail('InvalidStateError', 'The transaction has finished.')
        tx.done = true
        tx.error = fail('AbortError', 'The transaction was aborted.')
        staged.clear()
        setImmediate(() => {
          for (const { request: r } of pending.splice(0)) {
            r.error = tx.error
            fire(r.onerror, r)
          }
          fire(tx.onabort, tx)
        })
      },
      commit() {
        if (tx.done || committing) throw fail('InvalidStateError', 'The transaction has finished.')
        committing = true
        commits++
      },
      objectStore(name: string) {
        if (!scope.includes(name)) throw fail('NotFoundError', `${name} is not in this transaction.`)

        const add = (run: () => unknown) => {
          if (crashed || tx.life !== life) throw fail('InvalidStateError', 'The tab died.')
          if (tx.done || committing) throw fail('TransactionInactiveError', 'The transaction has finished.')
          const r = request()
          pending.push({ request: r, run })
          return r
        }

        const change = (apply: (data: Data) => void) => {
          if (mode === 'readonly') throw fail('ReadOnlyError', 'The transaction is read-only.')
          const r = add(() => {
            if (countdown && --countdown === 0) {
              // The killing request is still waiting for its answer, so it gets the error too.
              pending.unshift({ request: r, run: () => undefined })
              return kill()
            }
            if (!staged.has(name)) staged.set(name, new Map(view(name)))
            apply(staged.get(name)!)
          })
          return r
        }

        const sorted = (range?: Range) =>
          [...view(name).values()]
            .filter((e) => !range || (compare(e.key, range.lower) >= 0 && compare(e.key, range.upper) <= 0))
            .toSorted((a, b) => compare(a.key, b.key))

        return {
          get: (key: Key) => add(() => structuredClone(view(name).get(JSON.stringify(key))?.value)),
          getAll: (range?: Range) => add(() => sorted(range).map((e) => structuredClone(e.value))),
          getAllKeys: () => add(() => sorted().map((e) => structuredClone(e.key))),
          put(value: unknown, key: Key) {
            const copy = { key: structuredClone(key), value: structuredClone(value) }
            return change((data) => void data.set(JSON.stringify(key), copy))
          },
          delete: (key: Key | Range) =>
            change((data) => {
              if (!isRange(key)) return void data.delete(JSON.stringify(key))
              for (const e of sorted(key)) data.delete(JSON.stringify(e.key))
            }),
        }
      },
    }
    enqueue(tx)
    return tx
  }

  const connection = (db: Db) => {
    const conn: Connection = { life }
    let closed = false
    return {
      get version() {
        return db.version
      },
      objectStoreNames: { contains: (s: string) => db.stores.has(s) },
      createObjectStore(s: string) {
        db.stores.set(s, new Map())
      },
      transaction(names: string | string[], mode: IDBTransactionMode = 'readonly') {
        if (closed) throw fail('InvalidStateError', 'The connection is closed.')
        return transaction(db, conn, names, mode)
      },
      close() {
        closed = true
      },
    }
  }

  const open = (name: string, version?: number) => {
    if (crashed) throw fail('InvalidStateError', 'The tab died.')
    const r = request()
    const opened = life
    const died = () => {
      if (opened === life) return false
      r.error = fail('AbortError', 'The tab died.')
      fire(r.onerror, r)
      return true
    }
    const attempt = () => {
      if (died()) return
      const found = databases.get(name)
      if (found?.upgrading) return void setImmediate(attempt)
      const db: Db = found ?? { version: 0, stores: new Map(), upgrading: false }
      const wanted = version ?? (db.version || 1)
      if (wanted < db.version) {
        r.error = fail('VersionError', 'The database is newer.')
        return void fire(r.onerror, r)
      }
      if (wanted === db.version) {
        r.result = connection(db)
        return void fire(r.onsuccess, r)
      }
      const before = { version: db.version, stores: new Map(db.stores), upgrading: false }
      // Registered at once, so another open of the same name shares it.
      databases.set(name, db)
      db.upgrading = true
      const undo = () => {
        Object.assign(db, before)
        if (!found) databases.delete(name)
        r.result = undefined
        r.transaction = null
      }
      let upgraded = false
      const upgrade: Tx = {
        life: opened,
        done: false,
        step() {
          if (!upgraded) {
            upgraded = true
            db.version = wanted
            r.result = connection(db)
            r.transaction = upgrade
            return void fire(r.onupgradeneeded, r)
          }
          upgrade.done = true
          db.upgrading = false
          r.transaction = null
          fire(r.onsuccess, r)
        },
        abort() {
          upgrade.done = true
          undo()
          setImmediate(() => {
            r.error = fail('AbortError', 'The upgrade was aborted.')
            fire(r.onerror, r)
          })
        },
      }
      enqueue(upgrade)
    }
    setImmediate(attempt)
    return r
  }

  const deleteDatabase = (name: string) => {
    const r = request()
    setImmediate(() => {
      databases.delete(name)
      fire(r.onsuccess, r)
    })
    return r
  }

  return {
    factory: { open, deleteDatabase } as unknown as IDBFactory,
    crashAt(n) {
      countdown = n
    },
    writes: () => writes,
    commits: () => commits,
    restart() {
      crashed = false
      countdown = 0
    },
    keys(dbName, store) {
      const data = databases.get(dbName)?.stores.get(store)
      if (!data) throw new Error(`No object store ${store} in ${dbName}.`)
      return [...data.values()].map((e) => e.key).toSorted(compare)
    },
  }
}
