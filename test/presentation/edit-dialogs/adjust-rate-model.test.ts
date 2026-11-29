import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adjustedRate } from '../../../src/presentation/edit-dialogs/adjust-rate-model.ts'

test('a typed rate inside the limits is the new rate', () => {
  assert.equal(adjustedRate(' 22050 '), 22050)
  assert.equal(adjustedRate('6000'), 6000)
  assert.equal(adjustedRate('192000'), 192000)
})

test('a rate outside the limits or not a whole number gives null', () => {
  assert.equal(adjustedRate('5999'), null)
  assert.equal(adjustedRate('192001'), null)
  assert.equal(adjustedRate('44100.5'), null)
  assert.equal(adjustedRate(''), null)
})
