import assert from 'node:assert/strict'
import { test } from 'node:test'

import { codecForName } from '../../src/application/audio-codec.ts'

test('codecForName picks an encoded codec by extension', () => {
  assert.equal(codecForName('take.opus'), 'opus')
  assert.equal(codecForName('take.OGG'), 'opus')
  assert.equal(codecForName('take.m4a'), 'aac')
  assert.equal(codecForName('take.flac'), 'flac')
  assert.equal(codecForName('take.FLAC'), 'flac')
  assert.equal(codecForName('take.mp3'), 'mp3')
  assert.equal(codecForName('take.MP3'), 'mp3')
  assert.equal(codecForName('take.aac'), null)
  assert.equal(codecForName('take.wav'), null)
  assert.equal(codecForName('take'), null)
})
