// Acceptance: a file is reported as saved only when the save is complete. Creating, saving and removing a file happen
// fully or not at all, even when the tab dies partway, and the autosaver reports unsaved work while a save runs.

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Store, autosaver } from '../../src/application/store.ts'
import type { Audio } from '../../src/domain/audio.ts'
import { idbBackend } from '../../src/infrastructure/store.ts'
import { fakeIndexedDB } from './fake-indexeddb.ts'

const DB = 'cool-edit-pro-files'
const STORES = ['meta', 'samples', 'raw']
const MAX_CRASH = 10

const OLD: Audio = {
  format: { sampleRate: 44100, bits: 32, channels: 1 },
  data: [new Float32Array([0.25, 0.5, 0.75])],
}
const NEW: Audio = {
  format: { sampleRate: 48000, bits: 32, channels: 2 },
  data: [new Float32Array([-0.25, -0.5]), new Float32Array([-0.75, -1])],
}

/** Puts an empty fake in place of `globalThis.indexedDB` until the test ends. */
function install(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  })
  return () => {
    const fake = fakeIndexedDB()
    Object.defineProperty(globalThis, 'indexedDB', { value: fake.factory, configurable: true })
    return fake
  }
}

/** A Store as a freshly loaded page makes it. */
const openStore = () => new Store(idbBackend(), () => 'id-1', Date.now)

const succeeded = (work: Promise<unknown>) =>
  work.then(
    () => true,
    () => false,
  )

async function read(store: Store) {
  const rec = await store.get('id-1')
  assert.ok(rec, 'the file reads back')
  return {
    channels: rec.format.channels,
    sampleRate: rec.format.sampleRate,
    samples: rec.audio.data.map((c) => Array.from(c)),
  }
}

const contents = (a: Audio) => ({
  channels: a.format.channels,
  sampleRate: a.format.sampleRate,
  samples: a.data.map((c) => Array.from(c)),
})

test('a save that dies partway leaves the old samples and format', async (t) => {
  const freshDb = install(t)
  let rejected = 0
  for (let n = 1; n <= MAX_CRASH; n++) {
    const db = freshDb()
    const store = openStore()
    await store.create('Take 1', OLD)
    assert.deepEqual(await read(store), contents(OLD))
    db.crashAt(n)
    const saved = await succeeded(store.save({ id: 'id-1', audio: NEW }))
    db.restart()
    const got = await read(openStore())
    if (saved) {
      assert.deepEqual(got, contents(NEW), `the save reported at crash point ${n} is complete`)
      break
    }
    rejected++
    assert.deepEqual(got, contents(OLD), `after a save that died at write ${n}`)
  }
  assert.ok(rejected > 0, 'at least one save was rejected')
})

test('a create that dies partway leaves no record', async (t) => {
  const freshDb = install(t)
  let rejected = 0
  for (let n = 1; n <= MAX_CRASH; n++) {
    const db = freshDb()
    const store = openStore()
    db.crashAt(n)
    const created = await succeeded(store.create('Take 1', OLD))
    db.restart()
    const keys = Object.fromEntries(STORES.map((s) => [s, db.keys(DB, s)]))
    if (created) {
      assert.deepEqual(keys, { meta: ['id-1'], samples: ['id-1'], raw: ['id-1'] })
      assert.deepEqual(await read(openStore()), contents(OLD))
      break
    }
    rejected++
    assert.deepEqual(keys, { meta: [], samples: [], raw: [] }, `after a create that died at write ${n}`)
  }
  assert.ok(rejected > 0, 'at least one create was rejected')
})

test('a remove that dies partway leaves the whole file', async (t) => {
  const freshDb = install(t)
  let rejected = 0
  for (let n = 1; n <= MAX_CRASH; n++) {
    const db = freshDb()
    const store = openStore()
    await store.create('Take 1', OLD)
    assert.deepEqual(await read(store), contents(OLD))
    db.crashAt(n)
    const removed = await succeeded(store.remove('id-1'))
    db.restart()
    const keys = Object.fromEntries(STORES.map((s) => [s, db.keys(DB, s)]))
    if (removed) {
      assert.deepEqual(keys, { meta: [], samples: [], raw: [] })
      assert.equal(await openStore().get('id-1'), undefined)
      break
    }
    rejected++
    assert.deepEqual(keys, { meta: ['id-1'], samples: ['id-1'], raw: ['id-1'] }, `after a remove that died at ${n}`)
    assert.deepEqual(await read(openStore()), contents(OLD))
  }
  assert.ok(rejected > 0, 'at least one remove was rejected')
})

/** Lets a save that was just flushed start. */
const started = () => new Promise((resolve) => setImmediate(resolve))

test('the autosaver reports unsaved work while a save runs', async () => {
  const saved: number[] = []
  const gates: (() => void)[] = []
  const release = () => gates.shift()!()
  const save = async (v: number) => {
    await new Promise<void>((resolve) => gates.push(resolve))
    saved.push(v)
  }
  const a = autosaver(save, 500, { set: () => 0, clear: () => {} })

  a.schedule(1)
  const alone = a.flush()
  await started()
  assert.equal(a.pending, true, 'pending while the save runs')
  release()
  await alone
  assert.equal(a.pending, false, 'nothing pending once it finishes')

  a.schedule(2)
  const first = a.flush()
  await started()
  a.schedule(3)
  assert.equal(a.pending, true, 'pending with a newer value scheduled')
  release()
  await first
  assert.equal(a.pending, true, 'the newer value is still unsaved')
  const second = a.flush()
  await started()
  assert.equal(a.pending, true, 'pending while the newer value is saved')
  release()
  await second
  assert.equal(a.pending, false, 'nothing pending once the newer value is saved')
  assert.deepEqual(saved, [1, 2, 3])
})
