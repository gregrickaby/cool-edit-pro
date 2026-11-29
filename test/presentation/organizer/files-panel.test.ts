import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileListRole } from '../../../src/presentation/organizer/files-panel.ts'

test('the file list is a listbox only while it has rows', () => {
  assert.equal(fileListRole(0), 'group')
  assert.equal(fileListRole(1), 'listbox')
  assert.equal(fileListRole(12), 'listbox')
})
