import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readLoopDuplicate } from '../../../src/presentation/multitrack/loop-duplicate-model.ts'

test('readLoopDuplicate reads a count of 1 to 1000 and, when evenly spaced, a spacing of a frame or more', () => {
  assert.deepEqual(readLoopDuplicate(' 4 ', false, 'junk', 48000), { times: 4 })
  assert.deepEqual(readLoopDuplicate('2', true, '0:01.500', 48000), { times: 2, spacing: 72000 })
  assert.equal(readLoopDuplicate('0', false, '', 48000), null)
  assert.equal(readLoopDuplicate('1001', false, '', 48000), null)
  assert.equal(readLoopDuplicate('2.5', false, '', 48000), null)
  assert.equal(readLoopDuplicate('-3', false, '', 48000), null)
  assert.equal(readLoopDuplicate('1e2', false, '', 48000), null)
  assert.equal(readLoopDuplicate('2', true, 'soon', 48000), null)
  assert.equal(readLoopDuplicate('2', true, '0:00.000', 48000), null)
})
