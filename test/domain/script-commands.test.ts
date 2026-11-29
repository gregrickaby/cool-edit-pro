import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILT_IN_COMMANDS,
  findBuiltInCommand,
  parseNumericCommand,
  resolveCommandAlias,
} from '../../src/domain/script-commands.ts'

test('the table has Cool Edit’s 26 commands with unique ids and names', () => {
  assert.equal(BUILT_IN_COMMANDS.length, 26)
  assert.equal(new Set(BUILT_IN_COMMANDS.map((c) => c.id)).size, 26)
  assert.equal(new Set(BUILT_IN_COMMANDS.map((c) => c.name.toLowerCase())).size, 26)
})

test('findBuiltInCommand ignores case and returns the id', () => {
  assert.deepEqual(findBuiltInCommand('reverse'), { id: 3080, name: 'Reverse' })
  assert.deepEqual(findBuiltInCommand('GENERATE SILENCE'), { id: 4100, name: 'Generate Silence' })
  assert.equal(findBuiltInCommand('Echo'), undefined)
})

test('aliases rewrite the last path segment', () => {
  assert.equal(resolveCommandAlias('Compressor'), 'Dynamics')
  assert.equal(resolveCommandAlias('Filter'), 'FFT Filter')
  assert.equal(resolveCommandAlias('Wave'), 'Brainwave Synchronizer')
  assert.equal(resolveCommandAlias('wave'), 'Brainwave Synchronizer')
  assert.equal(resolveCommandAlias('Special\\Wave'), 'Brainwave Synchronizer')
  assert.equal(resolveCommandAlias('compressor'), 'compressor')
  assert.equal(resolveCommandAlias('Delay Effects\\Echo'), 'Delay Effects\\Echo')
})

test('parseNumericCommand reads Command <n>', () => {
  assert.equal(parseNumericCommand('Command 3080'), 3080)
  assert.equal(parseNumericCommand('Command x'), null)
  assert.equal(parseNumericCommand('Command 99999'), null)
  assert.equal(parseNumericCommand('Reverse'), null)
})
