import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortcut, takesTyping } from '../../../src/presentation/shell/keyboard.ts'

const k = (key: string, mods: { meta?: boolean; ctrl?: boolean; shift?: boolean } = {}, menuOpen = false) =>
  shortcut({ key, metaKey: !!mods.meta, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift }, menuOpen)

test('Space plays and R records', () => {
  assert.equal(k(' '), 'play')
  assert.equal(k('r'), 'rec')
  assert.equal(k('R'), 'rec')
  assert.equal(k('q', { meta: true }), null)
})

test('edit shortcuts work with Cmd or Ctrl', () => {
  assert.equal(k('z', { meta: true }), 'undo')
  assert.equal(k('z', { ctrl: true, shift: true }), 'redo')
  assert.equal(k('y', { ctrl: true }), 'redo')
  assert.equal(k('x', { meta: true }), 'cut')
  assert.equal(k('c', { meta: true }), 'copy')
  assert.equal(k('v', { meta: true }), 'paste')
  assert.equal(k('a', { meta: true }), 'select-all')
  assert.equal(k('c'), null)
})

test('delete, zoom and go keys need no modifier', () => {
  assert.equal(k('Delete'), 'delete')
  assert.equal(k('Backspace'), 'delete')
  assert.equal(k('Backspace', { meta: true }), null)
  assert.equal(k('='), 'zoom-in')
  assert.equal(k('+'), 'zoom-in')
  assert.equal(k('-'), 'zoom-out')
  assert.equal(k('0'), 'zoom-fit')
  assert.equal(k('0', { ctrl: true }), null)
  assert.equal(k('Home'), 'go-start')
  assert.equal(k('End', { meta: true }), 'go-end')
})

test('Escape closes an open menu first, then clears the selection', () => {
  assert.equal(k('Escape', {}, true), 'close-menus')
  assert.equal(k('Escape'), 'clear-selection')
})

test('other keys do nothing', () => {
  assert.equal(k('q'), null)
  assert.equal(k('Enter'), null)
})

test('Ctrl+L, Ctrl+R and Ctrl+B pick the channel to edit', () => {
  assert.equal(k('l', { ctrl: true }), 'edit-left')
  assert.equal(k('r', { ctrl: true }), 'edit-right')
  assert.equal(k('b', { ctrl: true }), 'edit-both')
})

test('Cmd or Ctrl+N makes a new file', () => {
  assert.equal(k('n', { meta: true }), 'new')
  assert.equal(k('N', { ctrl: true }), 'new')
  assert.equal(k('n'), null)
})

test('takesTyping keeps shortcuts out of text boxes, with or without a type, and lets buttons and sliders through', () => {
  assert.equal(takesTyping('INPUT', 'text'), true)
  assert.equal(takesTyping('input', 'number'), true)
  assert.equal(takesTyping('INPUT', 'search'), true)
  assert.equal(takesTyping('INPUT', ''), true)
  assert.equal(takesTyping('TEXTAREA'), true)
  assert.equal(takesTyping('SELECT'), true)
  assert.equal(takesTyping('INPUT', 'checkbox'), false)
  assert.equal(takesTyping('INPUT', 'range'), false)
  assert.equal(takesTyping('BUTTON'), false)
  assert.equal(takesTyping('CANVAS'), false)
})
