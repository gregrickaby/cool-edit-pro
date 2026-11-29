import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampBodySize, dragBodySize, popOutBodySize } from '../../src/presentation/dialog-resize-model.ts'

const min = { width: 100, height: 80 }

test('a body never goes under its minimum and is whole pixels', () => {
  assert.deepEqual(clampBodySize({ width: 50, height: 79.4 }, min), { width: 100, height: 80 })
  assert.deepEqual(clampBodySize({ width: 300.6, height: 200.2 }, min), { width: 301, height: 200 })
  assert.deepEqual(clampBodySize({ width: Number.NaN, height: Infinity }, min), { width: 100, height: 80 })
})

test('a drag of the grip adds the move to the starting size', () => {
  assert.deepEqual(dragBodySize({ width: 400, height: 300 }, 30, -20, min), { width: 430, height: 280 })
  assert.deepEqual(dragBodySize({ width: 400, height: 300 }, -500, -500, min), min)
})

test('the pop-out body fills the window minus the frame', () => {
  assert.deepEqual(popOutBodySize({ width: 800, height: 600 }, { width: 10, height: 40 }, min), {
    width: 790,
    height: 560,
  })
  assert.deepEqual(popOutBodySize({ width: 50, height: 50 }, { width: 10, height: 40 }, min), min)
})
