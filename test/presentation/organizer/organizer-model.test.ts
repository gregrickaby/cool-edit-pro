import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FileMeta } from '../../../src/application/store.ts'
import type { EffectEntry } from '../../../src/presentation/cool-edit-ui.ts'
import {
  EFFECT_COMMANDS,
  SORT_OPTIONS,
  buildEffectTree,
  defaultExpanded,
  filterByType,
  flattenEffects,
  groupName,
  sortFiles,
  toggleGroup,
  windowItems,
} from '../../../src/presentation/organizer/organizer-model.ts'

const file = (id: string, name: string, updated: number): FileMeta => ({
  id,
  name,
  created: updated - 1,
  updated,
  format: { sampleRate: 48000, bits: 32, channels: 1 },
  rawFormat: { sampleRate: 48000, bits: 32, channels: 1 },
  seconds: 1,
})
const files = [file('a', 'Wine Cork.wav', 10), file('b', 'cymbal 10.wav', 30), file('c', 'cymbal 2.wav', 20)]

const fx = (menu: string, name: string): EffectEntry => ({ menu, name, dialogs: [] })

test('sortFiles by recent access puts the newest first and keeps the input intact', () => {
  assert.deepEqual(
    sortFiles(files, 'recent').map((f) => f.id),
    ['b', 'c', 'a'],
  )
  assert.deepEqual(
    files.map((f) => f.id),
    ['a', 'b', 'c'],
  )
})

test('sortFiles by filename ignores case and reads numbers as numbers', () => {
  assert.deepEqual(
    sortFiles(files, 'filename').map((f) => f.name),
    ['cymbal 2.wav', 'cymbal 10.wav', 'Wine Cork.wav'],
  )
})

test('only the options the app can do are enabled', () => {
  assert.deepEqual(
    SORT_OPTIONS.filter((o) => o.enabled).map((o) => o.key),
    ['recent', 'filename'],
  )
})

test('filterByType hides every file when Wave is off', () => {
  assert.equal(filterByType(files, { wave: true }).length, 3)
  assert.deepEqual(filterByType(files, { wave: false }), [])
})

test('groupName takes the last menu segment', () => {
  assert.equal(groupName('Effects > Delay Effects'), 'Delay Effects')
  assert.equal(groupName('Multitrack: Effects'), 'Multitrack')
  assert.equal(groupName('Generate'), 'Generate')
})

test('buildEffectTree groups by category in Cool Edit order and maps actions', () => {
  const tree = buildEffectTree(
    [
      fx('Effects > Filters', 'FFT Filter'),
      fx('Effects > Amplitude', 'Amplify'),
      fx('Effects > Amplitude', 'Normalize'),
      fx('Generate', 'Tones'),
      fx('Analyze', 'Statistics'),
    ],
    { Normalize: 'p-norm', 'FFT Filter': 'p-fft' },
  )
  assert.deepEqual(
    tree.map((g) => g.name),
    ['Amplitude', 'Generate', 'Filters', 'Analyze'],
  )
  assert.deepEqual(tree[0]?.effects, [
    { name: 'Amplify', action: null },
    { name: 'Normalize', action: 'p-norm' },
  ])
})

test('Effects > Silence and Generate > Silence run their own actions', () => {
  assert.equal(EFFECT_COMMANDS['Effects > Silence'], 'silence')
  assert.equal(EFFECT_COMMANDS['Effects > Invert'], 'invert')
  assert.equal(EFFECT_COMMANDS['Effects > Reverse'], 'reverse')
  const tree = buildEffectTree([fx('Effects', 'Silence'), fx('Generate', 'Silence')], { ...EFFECT_COMMANDS })
  assert.deepEqual(
    tree.map((g) => [g.name, g.effects]),
    [
      ['Generate', [{ name: 'Silence', action: 'generate-silence' }]],
      ['Effects', [{ name: 'Silence', action: 'silence' }]],
    ],
  )
})

test('flattenEffects lists each effect once', () => {
  const tree = buildEffectTree([fx('Effects', 'Silence'), fx('Generate', 'Silence'), fx('Generate', 'Tones')], {})
  assert.deepEqual(
    flattenEffects(tree).map((e) => e.name),
    ['Silence', 'Tones'],
  )
})

test('defaultExpanded opens the groups that hold a runnable effect', () => {
  const tree = buildEffectTree([fx('Effects > Amplitude', 'Normalize'), fx('Generate', 'Tones')], {
    Normalize: 'p-norm',
  })
  assert.deepEqual([...defaultExpanded(tree)], ['Amplitude'])
})

test('toggleGroup adds and removes a name without changing the old set', () => {
  const open = new Set(['A'])
  assert.deepEqual([...toggleGroup(open, 'B')], ['A', 'B'])
  assert.deepEqual([...toggleGroup(open, 'A')], [])
  assert.deepEqual([...open], ['A'])
})

test('windowItems numbers the files and checks the open one', () => {
  assert.deepEqual(windowItems(files, 'c'), [
    { id: 'a', label: '1 Wine Cork.wav', checked: false },
    { id: 'b', label: '2 cymbal 10.wav', checked: false },
    { id: 'c', label: '3 cymbal 2.wav', checked: true },
  ])
  assert.deepEqual(windowItems([], null), [])
})
