import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reverseChannels } from '../../../src/domain/effects/reverse.ts'

test('reverseChannels reverses the sample order of each channel and returns new arrays', () => {
  const left = new Float32Array([1, 2, 3, 4])
  const right = new Float32Array([-1, -2, -3, -4])
  const out = reverseChannels([left, right])
  assert.deepEqual(Array.from(out[0]), [4, 3, 2, 1])
  assert.deepEqual(Array.from(out[1]), [-4, -3, -2, -1])
  assert.deepEqual(Array.from(left), [1, 2, 3, 4])
})

test('reverseChannels keeps one sample and empty channels as they are', () => {
  assert.deepEqual(Array.from(reverseChannels([new Float32Array([0.5])])[0]), [0.5])
  assert.equal(reverseChannels([new Float32Array(0)])[0].length, 0)
})
