import { test } from 'node:test'
import assert from 'node:assert/strict'
import { errorText } from '../../src/domain/error-text.ts'

test('an Error gives its message, anything else gives its string', () => {
  assert.equal(errorText(new Error('boom')), 'boom')
  assert.equal(errorText('plain'), 'plain')
  assert.equal(errorText(null), 'null')
})
