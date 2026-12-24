import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chunkRef, cutChunks, putChunks, readChunks, saveWay } from '../../src/application/chunks.ts'
import { memoryMultitrackBackend } from '../../src/infrastructure/store.ts'

const data = (frames: number, channels = 1) =>
  Array.from({ length: channels }, (_, c) => Float32Array.from({ length: frames }, (_v, i) => c * 100 + i))
const limits = { chunkFrames: 4, oneWriteBytes: 40 }

test('audio of at most one chunk is a record, then one write up to the byte limit, then separate writes', () => {
  assert.equal(saveWay([], limits), 'record')
  assert.equal(saveWay(data(0), limits), 'record')
  assert.equal(saveWay(data(4), limits), 'record')
  assert.equal(saveWay(data(5), limits), 'one-write')
  // 5 frames of 2 channels are exactly 40 bytes.
  assert.equal(saveWay(data(5, 2), limits), 'one-write')
  assert.equal(saveWay(data(11), limits), 'separate')
  assert.equal(saveWay(data(6, 2), limits), 'separate')
})

test('chunks are copies, cut as they are asked for, and the ref counts them', () => {
  const whole = data(9, 2)
  const chunks = cutChunks(whole, 4)
  const first = chunks.next().value!
  whole[0]![4] = 50
  const rest = [...chunks]
  assert.deepEqual(
    [first, ...rest].map((c) => c[0]!.length),
    [4, 4, 1],
  )
  assert.equal(rest[0]![0]![0], 50)
  assert.equal(first[0]!.buffer.byteLength, 16)
  assert.deepEqual(chunkRef(whole, 3, 4), { generation: 3, count: 3, frames: 9 })
  assert.equal(chunkRef(data(4), 1, 4).count, 1)
})

test('chunks written one at a time read back joined, and a missing one reads as nothing', async () => {
  const { sources } = memoryMultitrackBackend()
  const whole = data(9, 2)
  const ref = chunkRef(whole, 1, 4)
  assert.equal(await putChunks(sources, 'a', 1, whole, 4), true)
  assert.deepEqual(await readChunks(sources, 'a', ref), whole)
  assert.equal(await readChunks(sources, 'a', { ...ref, generation: 2 }), undefined)
})

test('writing stops after the chunk in progress', async () => {
  const { sources } = memoryMultitrackBackend()
  let stop = false
  const put = sources.putChunk
  sources.putChunk = async (id, generation, index, chunk) => {
    stop = true
    await put(id, generation, index, chunk)
  }
  assert.equal(await putChunks(sources, 'a', 1, data(9), 4, () => stop), false)
  assert.ok(await sources.chunk('a', 1, 0))
  assert.equal(await sources.chunk('a', 1, 1), undefined)
})
