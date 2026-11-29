import { test } from 'node:test'
import assert from 'node:assert/strict'
import { directConvolve } from '../../src/domain/convolve.ts'

test('directConvolve convolves and drops the latency frames', async () => {
  const x = Float32Array.of(1, 2, 3)
  const h = Float32Array.of(0, 1, 0.5)
  assert.deepEqual(Array.from(await directConvolve(x, h, 0)), [0, 1, 2.5])
  assert.deepEqual(Array.from(await directConvolve(x, h, 1)), [1, 2.5, 4])
})
