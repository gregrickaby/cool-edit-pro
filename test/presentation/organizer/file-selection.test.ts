import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clickSelection, keepShown } from '../../../src/presentation/organizer/file-selection.ts'

const order = ['a', 'b', 'c', 'd', 'e']
const none = { shift: false, toggle: false }

test('a plain click selects only the clicked file and anchors there', () => {
  const s = clickSelection(order, { ids: ['a', 'c'], anchor: 'a' }, 'd', none)
  assert.deepEqual(s, { ids: ['d'], anchor: 'd' })
})

test('shift-click selects the range from the anchor, in list order', () => {
  assert.deepEqual(clickSelection(order, { ids: ['b'], anchor: 'b' }, 'd', { shift: true, toggle: false }), {
    ids: ['b', 'c', 'd'],
    anchor: 'b',
  })
  assert.deepEqual(clickSelection(order, { ids: ['d'], anchor: 'd' }, 'a', { shift: true, toggle: false }), {
    ids: ['a', 'b', 'c', 'd'],
    anchor: 'd',
  })
})

test('a second shift-click replaces the range and keeps the anchor', () => {
  const first = clickSelection(order, { ids: ['c'], anchor: 'c' }, 'e', { shift: true, toggle: false })
  assert.deepEqual(clickSelection(order, first, 'a', { shift: true, toggle: false }), {
    ids: ['a', 'b', 'c'],
    anchor: 'c',
  })
})

test('Cmd or Ctrl-click adds or removes one file and moves the anchor', () => {
  const added = clickSelection(order, { ids: ['a'], anchor: 'a' }, 'c', { shift: false, toggle: true })
  assert.deepEqual(added, { ids: ['a', 'c'], anchor: 'c' })
  const removed = clickSelection(order, added, 'a', { shift: false, toggle: true })
  assert.deepEqual(removed, { ids: ['c'], anchor: 'a' })
})

test('shift-click with no anchor, or an anchor no longer shown, selects just the clicked file', () => {
  assert.deepEqual(clickSelection(order, { ids: [], anchor: null }, 'c', { shift: true, toggle: false }), {
    ids: ['c'],
    anchor: 'c',
  })
  assert.deepEqual(clickSelection(order, { ids: ['z'], anchor: 'z' }, 'b', { shift: true, toggle: false }), {
    ids: ['b'],
    anchor: 'b',
  })
})

test('keepShown drops ids that are gone and falls back to the open file', () => {
  assert.deepEqual(keepShown(order, { ids: ['b', 'x'], anchor: 'x' }, 'a'), { ids: ['b'], anchor: null })
  assert.deepEqual(keepShown(order, { ids: ['x'], anchor: 'x' }, 'c'), { ids: ['c'], anchor: 'c' })
  assert.deepEqual(keepShown(order, { ids: [], anchor: null }, null), { ids: [], anchor: null })
  assert.deepEqual(keepShown([], { ids: ['a'], anchor: 'a' }, 'a'), { ids: [], anchor: null })
})
