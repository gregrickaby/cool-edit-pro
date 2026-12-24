import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  committed,
  copyRecords,
  idbBackend,
  idbMultitrackBackend,
  idbScriptBackend,
  memoryBackend,
  memoryMultitrackBackend,
  memoryPresetBackend,
  memoryTakeBackend,
  type RecordStores,
} from '../../src/infrastructure/store.ts'
import { MultitrackStore } from '../../src/application/multitrack-store.ts'
import { Multitrack } from '../../src/application/multitrack.ts'
import { Store } from '../../src/application/store.ts'
import type { Audio } from '../../src/domain/audio.ts'
import { fakeIndexedDB } from './fake-indexeddb.ts'

test('memory backend stores copies, so later changes to a value do not leak in', async () => {
  const b = memoryBackend()
  const samples = new Float32Array([1, 2])
  await b.samples.put('a', [samples])
  samples[0] = 9
  const got = (await b.samples.get('a')) as Float32Array[]
  assert.deepEqual(Array.from(got[0]), [1, 2])
  got[0][1] = 7
  assert.deepEqual(Array.from(((await b.samples.get('a')) as Float32Array[])[0]), [1, 2])
})

test('memory backend lists and deletes values', async () => {
  const b = memoryBackend()
  await b.raw.put('a', [new Float32Array([1])])
  await b.raw.put('b', [new Float32Array([2])])
  await b.raw.delete('a')
  assert.deepEqual(
    (await b.raw.all()).map((v) => (v as Float32Array[])[0][0]),
    [2],
  )
  assert.equal(await b.raw.get('a'), undefined)
})

test('memory preset backend keeps presets and favorites apart', async () => {
  const b = memoryPresetBackend()
  await b.presets.put('a', {
    id: 'a',
    effect: 'normalize',
    name: 'N',
    params: { peakFraction: 0.5, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
  })
  assert.equal((await b.presets.all()).length, 1)
  assert.equal((await b.favorites.all()).length, 0)
})

function mapRecords(data: Record<string, Map<string, unknown>>, drop = ''): RecordStores {
  return {
    keys: async (store) => [...(data[store]?.keys() ?? [])],
    get: async (store, key) => data[store]?.get(key),
    put: async (store, key, value) => {
      if (key !== drop) (data[store] ??= new Map()).set(key, value)
    },
  }
}

test('copyRecords moves every record of every store and confirms it', async () => {
  const raw = [new Float32Array([0.5, -0.25])]
  const from = { meta: new Map([['a', { name: 'Take 1' }]]), raw: new Map([['a', raw]]), samples: new Map() }
  const to: Record<string, Map<string, unknown>> = {}
  assert.equal(await copyRecords(mapRecords(from), mapRecords(to), ['meta', 'samples', 'raw']), true)
  assert.deepEqual(to.meta?.get('a'), { name: 'Take 1' })
  assert.deepEqual(Array.from((to.raw!.get('a') as Float32Array[])[0]!), [0.5, -0.25])
})

test('copyRecords reports false when a record is missing afterwards, so the old database is kept', async () => {
  const from = {
    meta: new Map([
      ['a', 1],
      ['b', 2],
    ]),
  }
  assert.equal(await copyRecords(mapRecords(from), mapRecords({}, 'b'), ['meta']), false)
})

test('copyRecords can run again after an interrupted copy, and keeps records edited since', async () => {
  const from = {
    meta: new Map([
      ['a', 1],
      ['b', 2],
    ]),
  }
  // 'a' arrived before the interruption and was edited since, so the old copy must not overwrite it.
  const to = { meta: new Map([['a', 10]]) }
  assert.equal(await copyRecords(mapRecords(from), mapRecords(to), ['meta']), true)
  assert.deepEqual(
    [...to.meta.entries()],
    [
      ['a', 10],
      ['b', 2],
    ],
  )
})

test('the memory take backend orders chunks by index and takes by age, and removes both together', async () => {
  const takes = memoryTakeBackend()
  const format = { sampleRate: 48000, bits: 32, channels: 1 } as const
  await takes.start({ id: 'new', format, startedAt: 2 })
  await takes.start({ id: 'old', format, startedAt: 1 })
  for (const i of [10, 2, 0]) await takes.append('old', i, [new Float32Array([i])])
  assert.deepEqual(
    (await takes.list()).map((t) => t.id),
    ['old', 'new'],
  )
  assert.deepEqual(
    (await takes.chunks('old')).map((c) => c[0][0]),
    [0, 2, 10],
  )
  await takes.remove('old')
  await takes.remove('missing')
  assert.deepEqual(await takes.chunks('old'), [])
  assert.equal((await takes.list()).length, 1)
})

function fakeTransaction(error: DOMException | null = null) {
  return { error, oncomplete: null, onabort: null, onerror: null } as unknown as IDBTransaction
}

test('a write is done when its transaction completes', async () => {
  const tx = fakeTransaction()
  const done = committed(tx)
  tx.oncomplete?.(new Event('complete'))
  await done
})

test('a write fails when its transaction aborts at commit', async () => {
  const tx = fakeTransaction(new DOMException('full', 'QuotaExceededError'))
  const done = committed(tx)
  tx.onabort?.(new Event('abort'))
  await assert.rejects(done, { name: 'QuotaExceededError' })
})

/** Puts an empty fake in place of `globalThis.indexedDB` until the test ends. */
function installFake(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  })
  const fake = fakeIndexedDB()
  Object.defineProperty(globalThis, 'indexedDB', { value: fake.factory, configurable: true })
  return fake
}

const mono = (...n: number[]): Audio => ({
  format: { sampleRate: 48000, bits: 32, channels: 1 },
  data: [new Float32Array(n)],
})
const samplesOf = (a: Audio) => a.data.map((c) => Array.from(c))

test('an empty file creates, saves and reads back', async (t) => {
  installFake(t)
  const store = new Store(idbBackend(), () => 'a', Date.now)
  await store.create('Empty', mono())
  assert.deepEqual(samplesOf((await store.get('a'))!.audio), [[]])
  await store.save({ id: 'a', audio: mono() })
  const got = await store.get('a')
  assert.deepEqual(samplesOf(got!.audio), [[]])
  assert.deepEqual(samplesOf(got!.raw), [[]])
})

test('records stored one put per store still open, save and remove', async (t) => {
  const fake = installFake(t)
  const db = await new Promise<IDBDatabase>((resolve) => {
    const open = indexedDB.open('cool-edit-pro-files', 1)
    open.onupgradeneeded = () => {
      for (const s of ['meta', 'samples', 'raw']) open.result.createObjectStore(s)
    }
    open.onsuccess = () => resolve(open.result)
  })
  const put = (s: string, value: unknown) =>
    new Promise<void>((resolve) => {
      const tx = db.transaction(s, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.objectStore(s).put(value, 'a')
    })
  const format = mono().format
  await put('raw', [new Float32Array([1, 2])])
  await put('samples', [new Float32Array([3])])
  await put('meta', { id: 'a', name: 'Old', created: 1, updated: 2, format, rawFormat: format, seconds: 1 })
  db.close()
  const store = new Store(idbBackend(), () => 'b', Date.now)
  const opened = await store.get('a')
  assert.deepEqual(samplesOf(opened!.audio), [[3]])
  assert.deepEqual(samplesOf(opened!.raw), [[1, 2]])
  await store.save({ id: 'a', audio: mono(4) })
  const saved = await store.get('a')
  assert.deepEqual(samplesOf(saved!.audio), [[4]])
  assert.deepEqual(samplesOf(saved!.raw), [[1, 2]])
  await store.remove('a')
  for (const s of ['meta', 'samples', 'raw']) assert.deepEqual(fake.keys('cool-edit-pro-files', s), [])
})

for (const [kind, make] of [
  ['IndexedDB', idbBackend],
  ['memory', memoryBackend],
] as const) {
  test(`${kind}: a change with a value that can't be stored leaves the old file intact`, async (t) => {
    installFake(t)
    const backend = make()
    const store = new Store(backend, () => 'a', Date.now)
    await store.create('A', mono(1, 2))
    const meta = (await backend.meta.get('a'))!
    // `raw` comes last, so the records before it were already accepted.
    const raw = [() => {}] as unknown as Float32Array[]
    await assert.rejects(
      backend.change('a', () => ({ meta: { ...meta, name: 'B' }, samples: null, raw })),
      { name: 'DataCloneError' },
    )
    const got = await store.get('a')
    assert.equal(got!.name, 'A')
    assert.deepEqual(samplesOf(got!.audio), [[1, 2]])
    assert.deepEqual(samplesOf(got!.raw), [[1, 2]])
  })

  test(`${kind}: an empty change writes nothing`, async (t) => {
    installFake(t)
    const backend = make()
    const store = new Store(backend, () => 'a', Date.now)
    await store.create('A', mono(1))
    await backend.change('a', () => ({}))
    assert.deepEqual(samplesOf((await store.get('a'))!.audio), [[1]])
  })
}

const stereo48 = (): Audio => ({
  format: { sampleRate: 48000, bits: 32, channels: 2 },
  data: [new Float32Array([5]), new Float32Array([6])],
})

/** Two tabs: a Store each over one database, both open, with file `a` stored as mono 44.1 kHz. */
async function twoTabs(t: TestContext) {
  const fake = installFake(t)
  const one = new Store(idbBackend(), () => 'a', Date.now)
  const two = new Store(idbBackend(), () => 'b', Date.now)
  await one.create('A', { format: { sampleRate: 44100, bits: 32, channels: 1 }, data: [new Float32Array([1, 2])] })
  assert.equal(await two.has('a'), true)
  return { fake, one, two }
}

for (const first of ['save', 'remove'] as const) {
  test(`a file another tab removes while it saves leaves no record, ${first} called first`, async (t) => {
    const { fake, one, two } = await twoTabs(t)
    const save = () => one.save({ id: 'a', audio: stereo48() })
    const remove = () => two.remove('a')
    await Promise.all(first === 'save' ? [save(), remove()] : [remove(), save()])
    for (const s of ['meta', 'samples', 'raw']) assert.deepEqual(fake.keys('cool-edit-pro-files', s), [], s)
  })
}

test('a rename in another tab during a save keeps the new name, format and samples', async (t) => {
  const { one, two } = await twoTabs(t)
  await Promise.all([one.save({ id: 'a', audio: stereo48() }), two.rename('a', 'Intro')])
  const got = await two.get('a')
  assert.equal(got!.name, 'Intro')
  assert.deepEqual(got!.format, stereo48().format)
  assert.deepEqual(samplesOf(got!.audio), [[5], [6]])
})

// Each delay lands the rename at a different point of the two saves, from before the first reads to after it commits.
for (let ticks = 0; ticks <= 8; ticks++) {
  test(`a rename in another tab ${ticks} ticks into a running and a waiting save is kept`, async (t) => {
    const { one, two } = await twoTabs(t)
    const first = one.save({ id: 'a', audio: mono(3) })
    const second = one.save({ id: 'a', audio: stereo48() })
    for (let i = 0; i < ticks; i++) await new Promise((resolve) => setImmediate(resolve))
    await Promise.all([first, second, two.rename('a', 'Intro')])
    const got = await two.get('a')
    const when = `renamed after ${ticks} ticks`
    assert.equal(got!.name, 'Intro', when)
    assert.deepEqual(got!.format, stereo48().format, when)
    assert.deepEqual(samplesOf(got!.audio), [[5], [6]], when)
  })
}

for (const [kind, make] of [
  ['IndexedDB', idbBackend],
  ['memory', memoryBackend],
] as const) {
  test(`${kind}: a change whose function throws writes nothing and rejects with that error`, async (t) => {
    installFake(t)
    const backend = make()
    const store = new Store(backend, () => 'a', Date.now)
    await store.create('A', mono(1))
    const error = new Error('no')
    await assert.rejects(
      backend.change('a', () => {
        throw error
      }),
      (e) => e === error,
    )
    assert.deepEqual(samplesOf((await store.get('a'))!.audio), [[1]])
  })
}

for (const [page, visibility, commits] of [
  ['hidden', 'hidden', 1],
  ['visible', 'visible', 0],
  ['with no document', undefined, 0],
] as const) {
  test(`a write on a page ${page} ${commits ? 'commits at once' : 'leaves the commit to the browser'}`, async (t) => {
    const fake = installFake(t)
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'document', original)
      else Reflect.deleteProperty(globalThis, 'document')
    })
    const value = visibility && { visibilityState: visibility }
    Object.defineProperty(globalThis, 'document', { value, configurable: true })
    const scripts = idbScriptBackend()
    await scripts.last.put('a', { name: 'A' } as never)
    assert.equal(fake.commits(), commits)
    assert.deepEqual(fake.keys('cool-edit-pro-scripts', 'last'), ['a'])
  })
}

const SEPARATE = { chunkFrames: 2, oneWriteBytes: 0 }
const ONE_WRITE = { chunkFrames: 2, oneWriteBytes: 1e9 }
const DB = 'cool-edit-pro-files'
const chunkStore = (limits: typeof SEPARATE) => new Store(idbBackend(), () => 'a', Date.now, undefined, limits)

for (const [way, limits] of [
  ['separate writes', SEPARATE],
  ['one write', ONE_WRITE],
] as const) {
  test(`IndexedDB: a long file saved in ${way} reads back, and remove leaves no key`, async (t) => {
    const fake = installFake(t)
    const store = chunkStore(limits)
    await store.create('A', mono(1, 2, 3, 4, 5))
    assert.deepEqual(samplesOf((await store.get('a'))!.audio), [[1, 2, 3, 4, 5]])
    await store.save({ id: 'a', audio: mono(6, 7, 8) })
    await store.save({ id: 'a', audio: mono(9, 10, 11) })
    const got = await store.get('a')
    assert.deepEqual(samplesOf(got!.audio), [[9, 10, 11]])
    assert.deepEqual(samplesOf(got!.raw), [[1, 2, 3, 4, 5]])
    assert.deepEqual(fake.keys(DB, 'samples'), [
      ['a', 2, 0],
      ['a', 2, 1],
    ])
    await store.save({ id: 'a', audio: mono(12) })
    assert.deepEqual(fake.keys(DB, 'samples'), ['a'])
    await store.remove('a')
    for (const s of ['meta', 'samples', 'raw']) assert.deepEqual(fake.keys(DB, s), [], s)
  })
}

test('IndexedDB: the one-write way saves a long file in one transaction, without putChunk', async (t) => {
  const fake = installFake(t)
  const backend = idbBackend()
  backend.samples.putChunk = backend.raw.putChunk = () => assert.fail('putChunk was called')
  const store = new Store(backend, () => 'a', Date.now, undefined, ONE_WRITE)
  await store.create('A', mono(1, 2, 3))
  await store.has('a')
  const before = fake.writes()
  await store.save({ id: 'a', audio: mono(4, 5, 6) })
  assert.equal(fake.writes(), before + 1)
})

test('IndexedDB: opening deletes chunks of a create cut off by a crash, and keeps the other files', async (t) => {
  const fake = installFake(t)
  const store = chunkStore(SEPARATE)
  await store.create('A', mono(1, 2, 3))
  const cut = new Store(idbBackend(), () => 'b', Date.now, undefined, SEPARATE)
  fake.crashAt(2)
  await assert.rejects(cut.create('B', mono(4, 5, 6)))
  fake.restart()
  assert.deepEqual(fake.keys(DB, 'raw'), [
    ['a', 1, 0],
    ['a', 1, 1],
    ['b', 1, 0],
  ])
  const after = chunkStore(SEPARATE)
  assert.deepEqual(samplesOf((await after.get('a'))!.raw), [[1, 2, 3]])
  assert.deepEqual(fake.keys(DB, 'raw'), [
    ['a', 1, 0],
    ['a', 1, 1],
  ])
})

test('IndexedDB: an old database still to be moved does not copy a record over a file saved in chunks', async (t) => {
  const fake = installFake(t)
  const format = mono().format
  const store = chunkStore(SEPARATE)
  await store.create('A', mono(1, 2, 3))
  const old = await new Promise<IDBDatabase>((resolve) => {
    const open = indexedDB.open('vo-recorder', 1)
    open.onupgradeneeded = () => {
      for (const s of ['meta', 'samples', 'raw']) open.result.createObjectStore(s)
    }
    open.onsuccess = () => resolve(open.result)
  })
  await new Promise<void>((resolve) => {
    const tx = old.transaction(['meta', 'raw'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.objectStore('meta').put({ id: 'a', name: 'Old', format, rawFormat: format }, 'a')
    tx.objectStore('raw').put([new Float32Array([9])], 'a')
  })
  old.close()
  const got = await chunkStore(SEPARATE).get('a')
  assert.equal(got!.name, 'A')
  assert.deepEqual(samplesOf(got!.raw), [[1, 2, 3]])
  assert.deepEqual(fake.keys(DB, 'raw'), [
    ['a', 1, 0],
    ['a', 1, 1],
  ])
})

const chunk = (n: number) => [new Float32Array([n])]
const sourceOfTwo = (generation: number) => ({ name: 'A', chunks: { generation, count: 2, frames: 2 } })

for (const [kind, make] of [
  ['IndexedDB', idbMultitrackBackend],
  ['memory', memoryMultitrackBackend],
] as const) {
  test(`${kind}: putting and deleting a source takes its other chunks with it`, async (t) => {
    installFake(t)
    const { sources } = make()
    const held = async () => {
      const found: string[] = []
      for (const g of [1, 2]) for (const i of [0, 1]) if (await sources.chunk('a', g, i)) found.push(`${g}:${i}`)
      return found
    }
    await sources.put('a', sourceOfTwo(1), [chunk(1), chunk(2)])
    assert.deepEqual(await held(), ['1:0', '1:1'])
    await sources.putChunk('a', 2, 0, chunk(3))
    await sources.put('a', sourceOfTwo(2))
    assert.deepEqual(await held(), ['2:0'])
    await sources.put('a', { name: 'A', data: chunk(4) })
    assert.deepEqual(await held(), [])
    await sources.put('a', sourceOfTwo(1), [chunk(1), chunk(2)])
    await sources.delete('a')
    assert.equal(await sources.get('a'), undefined)
    assert.deepEqual(await held(), [])
  })
}

test('IndexedDB: opening deletes source chunks that have no record', async (t) => {
  const fake = installFake(t)
  const first = idbMultitrackBackend().sources
  await first.put('a', { name: 'A', chunks: { generation: 1, count: 1, frames: 1 } }, [[new Float32Array([1])]])
  await first.putChunk('b', 1, 0, [new Float32Array([2])])
  await idbMultitrackBackend().sources.get('a')
  assert.deepEqual(fake.keys('cool-edit-pro-sessions', 'sources'), ['a', ['a', 1, 0]])
})

for (const [page, visibility, commits] of [
  ['hidden', 'hidden', 2],
  ['visible', 'visible', 0],
] as const) {
  test(`chunk writes on a ${page} page commit ${commits ? 'at once' : 'as the browser decides'}`, async (t) => {
    const fake = installFake(t)
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'document', original)
      else Reflect.deleteProperty(globalThis, 'document')
    })
    Object.defineProperty(globalThis, 'document', { value: { visibilityState: visibility }, configurable: true })
    const { sources } = idbMultitrackBackend()
    await sources.putChunk('a', 1, 0, [new Float32Array([1])])
    await sources.put('a', { name: 'A', chunks: { generation: 1, count: 1, frames: 1 } })
    assert.equal(fake.commits(), commits)
  })
}

test('IndexedDB: opening deletes the chunks of an overwrite cut off by a crash, and the previous save opens', async (t) => {
  const fake = installFake(t)
  const store = chunkStore(SEPARATE)
  await store.create('A', mono(1, 2, 3, 4, 5, 6))
  await store.save({ id: 'a', audio: mono(7, 8, 9, 10, 11, 12) })
  // Two deletes clear leftovers, then one chunk is written and the next one kills the tab.
  fake.crashAt(4)
  await assert.rejects(store.save({ id: 'a', audio: mono(0, 0, 0, 0, 0, 0) }))
  fake.restart()
  assert.deepEqual(fake.keys(DB, 'samples').at(-1), ['a', 2, 0])
  const backend = idbBackend()
  const after = new Store(backend, () => 'b', Date.now, undefined, SEPARATE)
  const got = await after.get('a')
  assert.deepEqual(samplesOf(got!.audio), [[7, 8, 9, 10, 11, 12]])
  assert.deepEqual(samplesOf(got!.raw), [[1, 2, 3, 4, 5, 6]])
  assert.deepEqual(fake.keys(DB, 'samples'), [
    ['a', 1, 0],
    ['a', 1, 1],
    ['a', 1, 2],
  ])

  // Raw chunks of a generation the metadata doesn't name go too.
  await backend.raw.putChunk('a', 2, 0, chunk(1))
  await idbBackend().meta.get('a')
  assert.deepEqual(fake.keys(DB, 'raw'), [
    ['a', 1, 0],
    ['a', 1, 1],
    ['a', 1, 2],
  ])
})

test('IndexedDB: opening deletes the source chunks its record does not name', async (t) => {
  const fake = installFake(t)
  const first = idbMultitrackBackend().sources
  await first.put('a', sourceOfTwo(1), [chunk(1), chunk(2)])
  await first.putChunk('a', 2, 0, chunk(3))
  await first.put('b', { name: 'B', data: chunk(4) })
  await first.putChunk('b', 1, 0, chunk(5))
  const { sources } = idbMultitrackBackend()
  assert.deepEqual(await sources.chunk('a', 1, 1), chunk(2))
  assert.deepEqual(await sources.get('b'), { name: 'B', data: chunk(4) })
  assert.deepEqual(fake.keys('cool-edit-pro-sessions', 'sources'), ['a', 'b', ['a', 1, 0], ['a', 1, 1]])
})

test('IndexedDB: a source whose second chunk fails in a one-write save keeps its previous audio', async (t) => {
  installFake(t)
  const m = new Multitrack()
  m.insert('a', 'Take 1', mono(1, 2, 3, 4, 5))
  const store = new MultitrackStore(idbMultitrackBackend(), ONE_WRITE)
  await store.save(m)
  m.close()
  m.insert('a', 'Take 2', mono(6, 7, 8, 9, 10))
  const [channel] = m.sourceChannels('a')!
  const error = new RangeError('Array buffer allocation failed')
  const slice = channel!.slice.bind(channel)
  let cuts = 0
  channel!.slice = (start, end) => {
    if (++cuts === 2) throw error
    return slice(start, end)
  }
  await assert.rejects(store.save(m), (e) => e === error)

  const n = new Multitrack()
  assert.equal(await new MultitrackStore(idbMultitrackBackend()).load(n), true)
  assert.equal(n.sourceName('a'), 'Take 1')
  assert.deepEqual(n.sourceChannels('a'), [new Float32Array([1, 2, 3, 4, 5])])
  assert.equal(n.session.tracks[0].blocks.length, 1)
})

for (const [kind, make, makeFiles] of [
  ['IndexedDB', idbMultitrackBackend, idbBackend],
  ['memory', memoryMultitrackBackend, memoryBackend],
] as const) {
  test(`${kind}: a source put whose chunks throw partway writes nothing`, async (t) => {
    installFake(t)
    const { sources } = make()
    await sources.put('a', sourceOfTwo(1), [chunk(1), chunk(2)])
    const error = new Error('no memory')
    function* failing() {
      yield chunk(3)
      throw error
    }
    await assert.rejects(sources.put('a', sourceOfTwo(2), failing()), (e) => e === error)
    assert.deepEqual(await sources.get('a'), sourceOfTwo(1))
    assert.deepEqual(await sources.chunk('a', 1, 0), chunk(1))
    assert.deepEqual(await sources.chunk('a', 1, 1), chunk(2))
    assert.equal(await sources.chunk('a', 2, 0), undefined)
  })

  test(`${kind}: chunks that no record names are refused, and nothing is written`, async (t) => {
    installFake(t)
    const { sources } = make()
    await sources.put('a', sourceOfTwo(1), [chunk(1), chunk(2)])
    const refused = /no record to name them/
    await assert.rejects(sources.put('a', { name: 'B', data: chunk(3) }, [chunk(4)]), refused)
    assert.deepEqual(await sources.get('a'), sourceOfTwo(1))
    assert.deepEqual(await sources.chunk('a', 1, 0), chunk(1))

    const files = makeFiles()
    const store = new Store(files, () => 'a', Date.now)
    await store.create('A', mono(1, 2))
    const meta = (await files.meta.get('a'))!
    for (const chunks of [{ samplesChunks: [chunk(9)] }, { rawChunks: [chunk(9)] }]) {
      await assert.rejects(
        files.change('a', () => ({ meta: { ...meta, name: 'B' }, ...chunks })),
        refused,
      )
    }
    const got = await store.get('a')
    assert.equal(got!.name, 'A')
    assert.deepEqual(samplesOf(got!.raw), [[1, 2]])
  })
}
