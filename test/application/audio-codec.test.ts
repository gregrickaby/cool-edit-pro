import assert from 'node:assert/strict'
import { test } from 'node:test'

import { codecForName } from '../../src/application/audio-codec.ts'

test('codecForName picks a compressed codec by extension', () => {
  assert.equal(codecForName('take.opus'), 'opus')
  assert.equal(codecForName('take.OGG'), 'opus')
  assert.equal(codecForName('take.m4a'), 'aac')
  assert.equal(codecForName('take.aac'), null)
  assert.equal(codecForName('take.wav'), null)
  assert.equal(codecForName('take'), null)
})
