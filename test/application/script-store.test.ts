import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScriptStore, collectionNameFor } from '../../src/application/script-store.ts'
import { memoryScriptBackend } from '../../src/infrastructure/store.ts'
import { SCRIPT_MAX_BYTES, SCRIPT_MAX_STEPS, type Script } from '../../src/domain/script.ts'

const script = (title: string): Script => ({
  title,
  description: ['Does a thing.'],
  mode: 2,
  steps: [{ command: 'Reverse', params: [], extra: [] }],
})

const TEXT = 'Collection: Mine\r\n\r\nTitle: A\r\nMode: 1\r\n\r\ncmd: New\r\n\r\nEnd:\r\n'

test('collectionNameFor drops the extension and holds a name', () => {
  assert.equal(collectionNameFor('Voice.SCP'), 'Voice')
  assert.equal(collectionNameFor('.scp'), 'Scripts')
  assert.equal(collectionNameFor('x'.repeat(300)).length, 100)
})

test('a new store has no collection', () => {
  const store = new ScriptStore(memoryScriptBackend())
  assert.equal(store.name, null)
  assert.deepEqual(store.scripts, [])
  assert.equal(store.text(), null)
})

test('create and add save the collection, and a new store opens the last one', async () => {
  const backend = memoryScriptBackend()
  const store = new ScriptStore(backend)
  await store.create('Voice')
  assert.equal(await store.add(script('One')), 0)
  assert.equal(await store.add(script('Two')), 1)
  const again = new ScriptStore(backend)
  await again.load()
  assert.equal(again.name, 'Voice')
  assert.deepEqual(
    again.scripts.map((s) => s.title),
    ['One', 'Two'],
  )
  assert.equal(again.scripts[0].steps[0].command, 'Reverse')
})

test('add refuses a script the saved collection could not be read back with, and keeps the collection', async () => {
  const backend = memoryScriptBackend()
  const store = new ScriptStore(backend)
  await store.add(script('One'))
  const long = { ...script('Long'), steps: Array.from({ length: SCRIPT_MAX_STEPS + 1 }, () => script('x').steps[0]) }
  await assert.rejects(store.add(long), /“Long” wasn’t added/)
  const huge = { ...script('Huge'), steps: [{ command: 'Reverse', params: ['x'.repeat(SCRIPT_MAX_BYTES)], extra: [] }] }
  await assert.rejects(store.add(huge), /“Huge” wasn’t added/)
  assert.deepEqual(
    store.scripts.map((s) => s.title),
    ['One'],
  )
  const again = new ScriptStore(backend)
  await again.load()
  assert.equal(again.scripts.length, 1)
})

test('add with no collection opens one called Scripts', async () => {
  const store = new ScriptStore(memoryScriptBackend())
  await store.add(script('One'))
  assert.equal(store.name, 'Scripts')
  assert.equal(store.scripts.length, 1)
})

test('open reads .scp text under the file name and keeps it', async () => {
  const backend = memoryScriptBackend()
  const store = new ScriptStore(backend)
  await store.open('Mine.scp', TEXT)
  assert.equal(store.name, 'Mine')
  assert.equal(store.scripts[0].title, 'A')
  const again = new ScriptStore(backend)
  await again.load()
  assert.equal(again.name, 'Mine')
  assert.equal(again.text(), store.text())
})

test('a bad file throws and leaves the open collection alone', async () => {
  const store = new ScriptStore(memoryScriptBackend())
  await store.create('Keep')
  await assert.rejects(store.open('bad.scp', 'Title: X\nMode: 9\n'), /bad mode/)
  assert.equal(store.name, 'Keep')
})

test('load leaves none open when the saved text is unreadable', async () => {
  const backend = memoryScriptBackend()
  await backend.collections.put('Broken', { name: 'Broken', text: 'Title: X\nMode: 9\n' })
  await backend.last.put('last', 'Broken')
  const store = new ScriptStore(backend)
  await store.load()
  assert.equal(store.name, null)
})

test('create with a saved name opens that collection instead of emptying it', async () => {
  const backend = memoryScriptBackend()
  const store = new ScriptStore(backend)
  await store.create('Voice')
  await store.add(script('One'))
  await store.create('Other')
  await store.create('Voice')
  assert.deepEqual(
    store.scripts.map((s) => s.title),
    ['One'],
  )
})
