import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shouldRegisterWorker, updateOnLoad } from '../../src/presentation/offline.ts'

test('registers only off this machine and where service workers exist', () => {
  assert.equal(shouldRegisterWorker('user.github.io', true), true)
  assert.equal(shouldRegisterWorker('user.github.io', false), false)
  assert.equal(shouldRegisterWorker('localhost', true), false)
  assert.equal(shouldRegisterWorker('127.0.0.1', true), false)
  assert.equal(shouldRegisterWorker('[::1]', true), false)
})

test('a waiting version takes over at load only when a page is already controlled and can reload', () => {
  assert.equal(updateOnLoad(true, true, true), true)
  assert.equal(updateOnLoad(true, false, true), false)
  assert.equal(updateOnLoad(false, true, true), false)
  assert.equal(updateOnLoad(true, true, false), false)
})
