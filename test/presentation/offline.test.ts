import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldRegisterWorker } from '../../src/presentation/offline.ts'

test('registers only off this machine and where service workers exist', () => {
  assert.equal(shouldRegisterWorker('user.github.io', true), true)
  assert.equal(shouldRegisterWorker('user.github.io', false), false)
  assert.equal(shouldRegisterWorker('localhost', true), false)
  assert.equal(shouldRegisterWorker('127.0.0.1', true), false)
  assert.equal(shouldRegisterWorker('[::1]', true), false)
})
