import { test } from 'node:test'
import assert from 'node:assert/strict'
import { queryWords, readSearchIndex, searchHelp, snippetFor } from '../../src/presentation/help-search-model.ts'

const entries = [
  { page: 'echo', title: 'Echo', headings: ['Echo', 'Settings'], text: 'Repeats each channel with decay.' },
  { page: 'delay', title: 'Delay', headings: ['Delay'], text: 'Mixes a delayed copy, like an echo.' },
  { page: 'files', title: 'Files', headings: ['Files'], text: 'Open and save files.' },
]

test('queryWords lowercases and splits on punctuation', () => {
  assert.deepEqual(queryWords('  Echo, DELAY/pan '), ['echo', 'delay', 'pan'])
  assert.deepEqual(queryWords(' - '), [])
})

test('an empty query finds nothing', () => {
  assert.deepEqual(searchHelp(entries, '  '), [])
})

test('title matches rank above text matches', () => {
  assert.deepEqual(
    searchHelp(entries, 'echo').map((h) => h.page),
    ['echo', 'delay'],
  )
})

test('every word must match, case-insensitively', () => {
  assert.deepEqual(
    searchHelp(entries, 'ECHO copy').map((h) => h.page),
    ['delay'],
  )
  assert.deepEqual(searchHelp(entries, 'echo zebra'), [])
})

test('equal scores keep the index order', () => {
  assert.deepEqual(
    searchHelp(entries, 'e').map((h) => h.page),
    ['echo', 'delay', 'files'],
  )
})

test('snippetFor cuts around the first match', () => {
  const text = `${'a '.repeat(50)}needle ${'b '.repeat(100)}`
  const snippet = snippetFor(text, ['needle'])
  assert.ok(snippet.startsWith('…'))
  assert.ok(snippet.endsWith('…'))
  assert.ok(snippet.includes('needle'))
  assert.equal(snippetFor('short', ['zzz']), 'short')
})

test('readSearchIndex keeps only well-formed entries', () => {
  assert.deepEqual(readSearchIndex(null), [])
  assert.deepEqual(
    readSearchIndex([
      entries[0],
      { page: '../x', title: 'Bad', headings: [], text: '' },
      { page: 'y', title: 1, headings: [], text: '' },
      { page: 'z', title: 'Z', headings: [2], text: '' },
    ]),
    [entries[0]],
  )
})
