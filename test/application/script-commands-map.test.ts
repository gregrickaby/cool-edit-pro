import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_NAMES } from '../../src/application/actions.ts'
import { scriptCommandAction } from '../../src/application/script-commands-map.ts'
import { BUILT_IN_COMMANDS } from '../../src/domain/script-commands.ts'

test('maps built-in commands to actions', () => {
  const expected: Record<string, string> = {
    New: 'new',
    'New Sample Rate': 'adjust-rate',
    Cut: 'cut',
    Copy: 'copy',
    Paste: 'paste',
    Reverse: 'reverse',
    'Edit Left': 'edit-left',
    'Edit Right': 'edit-right',
    'Generate Silence': 'generate-silence',
    Undo: 'undo',
    Delete: 'delete',
    Silence: 'silence',
    Trim: 'trim',
    Convert: 'convert-type',
    'Channel Both': 'edit-both',
    'Channel Left': 'edit-left',
    'Channel Right': 'edit-right',
  }
  for (const [name, action] of Object.entries(expected)) assert.equal(scriptCommandAction(name), action, name)
})

test('leaves commands with no action unmapped', () => {
  const names = ['Paste Special', 'Copy to New', 'Next Wave', 'Previous Wave', 'Byte Swap', 'RIFF', 'Open', 'Save As']
  for (const name of [...names, 'Music', 'Dynamics']) assert.equal(scriptCommandAction(name), null, name)
})

test('ignores case and every mapped action exists', () => {
  assert.equal(scriptCommandAction('cut'), 'cut')
  assert.equal(scriptCommandAction('EDIT LEFT'), 'edit-left')
  for (const c of BUILT_IN_COMMANDS) {
    const action = scriptCommandAction(c.name)
    if (action) assert.ok((ACTION_NAMES as readonly string[]).includes(action), c.name)
  }
})
