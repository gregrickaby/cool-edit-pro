import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_BATCH_TEMPLATE, batchOutputName, swapTemplateExtension } from '../../src/domain/batch.ts'

test('the template starts as *.wav', () => {
  assert.equal(DEFAULT_BATCH_TEMPLATE, '*.wav')
})

test('the documented template examples', () => {
  assert.equal(batchOutputName('zippy.aif', '*.wav'), 'zippy.wav')
  assert.equal(batchOutputName('toads.pcm', 'q*.voc'), 'qtoads.voc')
  assert.equal(batchOutputName('funny.mp3', 'b???????.*'), 'bunny.mp3')
  assert.equal(batchOutputName('biglong.au', '????.au'), 'bigl.au')
  assert.equal(batchOutputName('bart.wav', '*x.wav'), 'bartx.wav')
})

test('? keeps the source character at its own position in the template part', () => {
  assert.equal(batchOutputName('abcd.wav', '*?.wav'), 'abcdb.wav')
  assert.equal(batchOutputName('ab.wav', 'x?y?.wav'), 'xby.wav')
  assert.equal(batchOutputName('take.mp3', '*.?'), 'take.m')
})

test('the split is at the last dot', () => {
  assert.equal(batchOutputName('take.one.mp3', '*.wav'), 'take.one.wav')
  assert.equal(batchOutputName('take.one.mp3', '*.*'), 'take.one.mp3')
})

test('a source with no dot has an empty extension part, and an empty extension drops the dot', () => {
  assert.equal(batchOutputName('voice', '*.wav'), 'voice.wav')
  assert.equal(batchOutputName('voice', '*.*'), 'voice')
})

test('a template with no dot gives a name with no extension', () => {
  assert.equal(batchOutputName('voice.mp3', '*'), 'voice')
  assert.equal(batchOutputName('voice.mp3', 'new?'), 'newc')
})

test('an empty name is refused', () => {
  assert.equal(batchOutputName('voice.mp3', ''), null)
  assert.equal(batchOutputName('voice.mp3', '.wav'), null)
  assert.equal(batchOutputName('voice.mp3', '   .wav'), null)
  assert.equal(batchOutputName('.mp3', '*.wav'), null)
})

test('a name with a path character is refused', () => {
  assert.equal(batchOutputName('voice.mp3', 'out/*.wav'), null)
  assert.equal(batchOutputName('voice.mp3', 'out\\*.wav'), null)
  assert.equal(batchOutputName('voice.mp3', 'c:*.wav'), null)
  assert.equal(batchOutputName('voice.mp3', '..'), null)
})

test('a new format swaps the extension only when it was the old one', () => {
  assert.equal(swapTemplateExtension('*.wav', 'wav', 'opus'), '*.opus')
  assert.equal(swapTemplateExtension('q*.WAV', 'wav', 'm4a'), 'q*.m4a')
  assert.equal(swapTemplateExtension('*.voc', 'wav', 'opus'), '*.voc')
  assert.equal(swapTemplateExtension('*', 'wav', 'opus'), '*')
  assert.equal(swapTemplateExtension('a.b.opus', 'opus', 'wav'), 'a.b.wav')
})
