import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UndoStack } from '../../src/domain/history.ts'

test('UndoStack hands back steps to undo and redo', () => {
  const s = new UndoStack<string>()
  s.push('a')
  s.push('b')
  assert.equal(s.undo(), 'b')
  assert.equal(s.undo(), 'a')
  assert.equal(s.undo(), undefined)
  assert.equal(s.redo(), 'a')
  s.push('c')
  assert.equal(s.canRedo, false)
  assert.equal(s.undo(), 'c')
})

test('UndoStack drops the oldest steps past the limit and byte budget, but keeps the newest', () => {
  const s = new UndoStack<number>({ limit: 3, maxBytes: 10, sizeOf: (n) => n })
  s.push(4)
  s.push(4)
  assert.equal(s.bytes, 8)
  s.push(4)
  assert.equal(s.bytes, 8)
  s.push(20)
  assert.equal(s.bytes, 20)
  assert.equal(s.undo(), 20)
  assert.equal(s.undo(), undefined)
  s.reset()
  assert.equal(s.bytes, 0)
  assert.equal(s.canRedo, false)
})

test('UndoStack takes a new limit, dropping the oldest steps past it, and keeps none at 0', () => {
  const s = new UndoStack<number>()
  for (let i = 0; i < 5; i++) s.push(i)
  s.setLimit(2)
  assert.equal(s.undo(), 4)
  assert.equal(s.undo(), 3)
  assert.equal(s.undo(), undefined)
  s.setLimit(0)
  s.push(9)
  assert.equal(s.canUndo, false)
})
