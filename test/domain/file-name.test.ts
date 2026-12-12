import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freeWavName, safeFileName } from '../../src/domain/file-name.ts'

test('safeFileName swaps path and reserved characters for a dash', () => {
  assert.equal(safeFileName('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j')
  assert.equal(safeFileName('Take: 1 / 2'), 'Take- 1 - 2')
  assert.equal(safeFileName('tab\there'), 'tab-here')
})

test('safeFileName keeps an ordinary name as it is', () => {
  assert.equal(safeFileName('Take 1 (final)'), 'Take 1 (final)')
})

test('safeFileName gives Untitled for a name that is empty, blank, or only dots', () => {
  for (const n of ['', '   ', '.', '..', '/']) assert.equal(safeFileName(n), n === '/' ? '-' : 'Untitled')
})

test('safeFileName cuts a long name to 200 UTF-8 bytes without splitting a character', () => {
  assert.equal(safeFileName('a'.repeat(300)), 'a'.repeat(200))
  assert.equal(safeFileName('é'.repeat(300)), 'é'.repeat(100))
  assert.equal(safeFileName(`a${'🎵'.repeat(60)}`), `a${'🎵'.repeat(49)}`)
})

test('freeWavName numbers a name already taken, in any case', () => {
  assert.equal(freeWavName('Take 1', new Set()), 'Take 1.wav')
  assert.equal(freeWavName('Take 1', new Set(['take 1.wav'])), 'Take 1 (2).wav')
  assert.equal(freeWavName('Take 1', new Set(['take 1.wav', 'take 1 (2).wav'])), 'Take 1 (3).wav')
})
