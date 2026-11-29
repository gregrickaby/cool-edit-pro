import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Script } from '../../../src/domain/script.ts'
import {
  DEFAULT_SCRIPT_PREFS,
  collectionChoice,
  collectionText,
  darkMode,
  descriptionLines,
  descriptionText,
  parseScriptPrefs,
  scriptTitles,
  scriptsEnabled,
  serializeScriptPrefs,
  type ScriptsState,
} from '../../../src/presentation/scripts/scripts-model.ts'

const script = (title: string, mode: 1 | 2 | 4 = 2, description: string[] = []): Script => ({
  title,
  description,
  mode,
  steps: [],
})

const state = (over: Partial<ScriptsState> = {}): ScriptsState => ({
  title: '',
  phase: 'idle',
  selected: null,
  waveMode: 2,
  recordedMode: 1,
  playing: false,
  hasCollection: false,
  ...over,
})

test('Record needs a title and no recording', () => {
  assert.equal(scriptsEnabled(state()).record, false)
  assert.equal(scriptsEnabled(state({ title: '  ' })).record, false)
  assert.equal(scriptsEnabled(state({ title: 'A' })).record, true)
  assert.equal(scriptsEnabled(state({ title: 'A', phase: 'recording' })).record, false)
  assert.equal(scriptsEnabled(state({ title: 'A', phase: 'stopped' })).record, true)
})

test('Stop needs a recording, Add a stopped one, Clear either', () => {
  const idle = scriptsEnabled(state())
  assert.deepEqual([idle.stop, idle.add, idle.clear], [false, false, false])
  const rec = scriptsEnabled(state({ phase: 'recording' }))
  assert.deepEqual([rec.stop, rec.add, rec.clear], [true, false, true])
  const stopped = scriptsEnabled(state({ phase: 'stopped' }))
  assert.deepEqual([stopped.stop, stopped.add, stopped.clear], [false, true, true])
})

test('Run needs a selected script in the wave mode, and no recording or run', () => {
  assert.equal(scriptsEnabled(state()).run, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 4) })).run, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2) })).run, true)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2), phase: 'recording' })).run, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2), playing: true })).run, false)
})

test('Batch Run needs a selected Works on Current Wave script, and no recording or run', () => {
  assert.equal(scriptsEnabled(state()).batchRun, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2) })).batchRun, true)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2), waveMode: 1 })).batchRun, true)
  assert.equal(scriptsEnabled(state({ selected: script('A', 1), waveMode: 1 })).batchRun, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 4), waveMode: 4 })).batchRun, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2), phase: 'recording' })).batchRun, false)
  assert.equal(scriptsEnabled(state({ selected: script('A', 2), playing: true })).batchRun, false)
})

test('the title and the collection button hold during a recording or a run', () => {
  assert.equal(scriptsEnabled(state({ phase: 'recording' })).title, false)
  assert.equal(scriptsEnabled(state()).title, true)
  assert.equal(scriptsEnabled(state({ playing: true })).openCollection, false)
})

test('Edit Script File saves the open collection', () => {
  assert.equal(scriptsEnabled(state()).download, false)
  assert.equal(scriptsEnabled(state({ hasCollection: true })).download, true)
})

test('the dark mode label follows the recording, then the selected script', () => {
  assert.equal(darkMode(state()), null)
  assert.equal(darkMode(state({ selected: script('A', 4) })), 4)
  assert.equal(darkMode(state({ selected: script('A', 4), phase: 'recording', recordedMode: 1 })), 1)
  assert.equal(darkMode(state({ phase: 'stopped', recordedMode: 2 })), 2)
})

test('the list shows titles and the box the selected description', () => {
  assert.deepEqual(scriptTitles([script('A'), script('B')]), ['A', 'B'])
  assert.equal(descriptionText(script('A', 2, ['one', 'two'])), 'one\ntwo')
  assert.equal(descriptionText(null), '')
})

test('descriptionLines trims and drops blank lines at the ends', () => {
  assert.deepEqual(descriptionLines('\n  one \r\n\r\ntwo\n\n'), ['one', '', 'two'])
  assert.deepEqual(descriptionLines('  '), [])
})

test('the collection line names the collection or says none is loaded', () => {
  assert.equal(collectionText(null), '(none loaded)')
  assert.equal(collectionText('Voice'), 'Voice')
})

test('the collection prompt starts a new collection, opens a file, or cancels', () => {
  assert.deepEqual(collectionChoice(null), { kind: 'cancel' })
  assert.deepEqual(collectionChoice('   '), { kind: 'open' })
  assert.deepEqual(collectionChoice(' Voice '), { kind: 'new', name: 'Voice' })
})

test('prefs round trip and fall back field by field', () => {
  const prefs = { pauseAtDialogs: true, alertWhenComplete: true, relativeToCursor: false }
  assert.deepEqual(parseScriptPrefs(serializeScriptPrefs(prefs)), prefs)
  assert.deepEqual(parseScriptPrefs(null), DEFAULT_SCRIPT_PREFS)
  assert.deepEqual(parseScriptPrefs('{not json'), DEFAULT_SCRIPT_PREFS)
  assert.deepEqual(parseScriptPrefs('[true]'), DEFAULT_SCRIPT_PREFS)
  assert.deepEqual(parseScriptPrefs('null'), DEFAULT_SCRIPT_PREFS)
  assert.deepEqual(parseScriptPrefs('{"pauseAtDialogs":true,"alertWhenComplete":"yes","relativeToCursor":1}'), {
    pauseAtDialogs: true,
    alertWhenComplete: DEFAULT_SCRIPT_PREFS.alertWhenComplete,
    relativeToCursor: DEFAULT_SCRIPT_PREFS.relativeToCursor,
  })
})
