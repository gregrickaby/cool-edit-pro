import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invertChannels } from '../../../src/domain/effects/invert.ts'

test('invertChannels flips the sign of every sample and returns new arrays', () => {
  const left = new Float32Array([0.5, -0.25, 0, 1])
  const right = new Float32Array([-1, 0.75, 0.125, -0.5])
  const out = invertChannels([left, right])
  assert.deepEqual(Array.from(out[0]), [-0.5, 0.25, -0, -1])
  assert.deepEqual(Array.from(out[1]), [1, -0.75, -0.125, 0.5])
  assert.deepEqual(Array.from(left), [0.5, -0.25, 0, 1])
})

test('invertChannels twice gives the input back exactly', () => {
  const x = new Float32Array([0.1, -0.7, 0.33333334])
  assert.deepEqual(Array.from(invertChannels(invertChannels([x]))[0]), Array.from(x))
})

test('invertChannels keeps empty channels empty', () => {
  assert.equal(invertChannels([new Float32Array(0)])[0].length, 0)
})
