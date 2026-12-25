import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActionState } from '../../../src/application/actions.ts'
import { COMMAND_ACTIONS, actionEnabled } from '../../../src/presentation/shell/menu-model.ts'

const idle: ActionState = {
  busy: false,
  recording: false,
  hasAudio: true,
  hasSelection: true,
  fileOpen: true,
  hasClipboard: false,
  canUndo: false,
  canRedo: false,
  stereo: false,
}

test('command 114 runs the save-selection action', () => {
  assert.equal(COMMAND_ACTIONS[114], 'save-selection')
})

test('save-selection needs an open file with a selection, and is off while busy', () => {
  assert.equal(actionEnabled('save-selection', idle, null), true)
  assert.equal(actionEnabled('save-selection', { ...idle, hasSelection: false }, null), false)
  assert.equal(actionEnabled('save-selection', { ...idle, fileOpen: false }, null), false)
  assert.equal(actionEnabled('save-selection', { ...idle, busy: true }, null), false)
})
