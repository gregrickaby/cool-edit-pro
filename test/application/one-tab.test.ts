import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTabMessage } from '../../src/application/one-tab.ts'

test('the three messages between tabs are read', () => {
  for (const message of [
    { kind: 'ask', id: 'a', expiresMs: 5 },
    { kind: 'yes', id: 'a' },
    { kind: 'no', id: 'a', reason: 'busy' },
    { kind: 'no', id: 'a', reason: 'save-failed', detail: 'full' },
  ])
    assert.deepEqual(parseTabMessage(message), message)
})

test('anything else on the channel is ignored', () => {
  for (const data of [
    null,
    'ask',
    [],
    {},
    { kind: 'ask', id: 'a' },
    { kind: 'ask', id: 'a', expiresMs: Infinity },
    { kind: 'ask', id: 'a', expiresMs: '5' },
    { kind: 'yes' },
    { kind: 'yes', id: '' },
    { kind: 'yes', id: 'a'.repeat(101) },
    { kind: 'no', id: 'a', reason: 'because' },
    { kind: 'no', id: 'a', reason: 'busy', detail: 7 },
    { kind: 'reload', id: 'a' },
  ])
    assert.equal(parseTabMessage(data), null)
})

test('a long error text is cut to 500 characters', () => {
  const message = parseTabMessage({ kind: 'no', id: 'a', reason: 'save-failed', detail: 'x'.repeat(501) })
  assert.equal(message?.kind === 'no' && message.detail?.length, 500)
})
