import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  committed,
  copyRecords,
  memoryBackend,
  memoryPresetBackend,
  memoryTakeBackend,
  type RecordStores,
} from '../../src/infrastructure/store.ts'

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
