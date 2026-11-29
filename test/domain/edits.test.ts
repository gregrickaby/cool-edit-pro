import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clampRange,
  copyRange,
  removeRange,
  replaceRange,
  keepRange,
  concat,
  replaceInLanes,
  silenceLanes,
} from '../../src/domain/edits.ts'

const f = (...n: number[]) => new Float32Array(n)
const arr = (a: readonly Float32Array[]) => a.map((c) => Array.from(c))

test('clampRange orders and clamps to the buffer', () => {
  assert.deepEqual(clampRange(8, 2, 5), { start: 2, end: 5 })
  assert.deepEqual(clampRange(-3, 2, 5), { start: 0, end: 2 })
  assert.deepEqual(clampRange(1.6, 3.2, 10), { start: 2, end: 3 })
})

test('copyRange returns an independent copy', () => {
  const src = [f(1, 2, 3, 4)]
  const c = copyRange(src, 1, 3)
  assert.deepEqual(arr(c), [[2, 3]])
  c[0][0] = 99
  assert.equal(src[0][1], 2)
  assert.deepEqual(arr(copyRange([f(1, 2, 3), f(4, 5, 6)], 1, 3)), [
    [2, 3],
    [5, 6],
  ])
})

test('removeRange cuts samples out', () => {
  assert.deepEqual(arr(removeRange([f(1, 2, 3, 4, 5)], 1, 3)), [[1, 4, 5]])
  assert.deepEqual(arr(removeRange([f(1, 2)], 0, 2)), [[]])
  assert.deepEqual(arr(removeRange([f(1, 2, 3), f(4, 5, 6)], 1, 2)), [
    [1, 3],
    [4, 6],
  ])
})

test('replaceRange swaps a range for a clip of any length', () => {
  assert.deepEqual(arr(replaceRange([f(1, 2, 3, 4)], 1, 3, [f(9)])), [[1, 9, 4]])
  assert.deepEqual(arr(replaceRange([f(1, 2)], 1, 1, [f(5, 6)])), [[1, 5, 6, 2]])
  assert.deepEqual(arr(replaceRange([f(1, 2, 3), f(4, 5, 6)], 0, 2, [f(7), f(8)])), [
    [7, 3],
    [8, 6],
  ])
})

test('keepRange trims to a range', () => {
  assert.deepEqual(arr(keepRange([f(1, 2, 3, 4)], 1, 3)), [[2, 3]])
  assert.deepEqual(arr(keepRange([f(1, 2, 3), f(4, 5, 6)], 0, 2)), [
    [1, 2],
    [4, 5],
  ])
})

test('concat joins chunks in order, per channel', () => {
  const out = concat([[f(1, 2)], [new Float32Array(0)], [f(3)]])
  assert.deepEqual(arr(out), [[1, 2, 3]])
  assert.equal(concat([]).length, 0)
  assert.deepEqual(
    arr(
      concat([
        [f(1), f(2)],
        [f(3), f(4)],
      ]),
    ),
    [
      [1, 3],
      [2, 4],
    ],
  )
})

test('replaceInLanes swaps the range in the chosen lanes and leaves the others alone when the length matches', () => {
  const out = replaceInLanes([f(1, 2, 3), f(4, 5, 6)], [1], 1, 2, [f(9)])
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    [
      [1, 2, 3],
      [4, 9, 6],
    ],
  )
})

test('replaceInLanes pads the other lanes with silence when the length changes', () => {
  const out = replaceInLanes([f(1, 2, 3), f(4, 5, 6)], [0], 1, 2, [f(7, 8, 9)])
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    [
      [1, 7, 8, 9, 3],
      [4, 0, 0, 0, 6],
    ],
  )
})

test('silenceLanes zeroes the range in the chosen lanes only', () => {
  const out = silenceLanes([f(1, 2, 3), f(4, 5, 6)], [0], 0, 2)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    [
      [0, 0, 3],
      [4, 5, 6],
    ],
  )
})
