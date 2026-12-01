import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  liveChannels,
  liveClampLength,
  liveStartView,
  liveStartsEmpty,
  recordPoint,
} from '../../../src/presentation/edit-view/live-model.ts'
import { LiveTake, type LiveLayout } from '../../../src/presentation/edit-view/live-take.ts'

const take = (channels: 1 | 2, frames: number) => {
  const t = new LiveTake(channels)
  t.push(Array.from({ length: channels }, () => new Float32Array(frames)))
  return t
}
const empty: LiveLayout = { file: [], at: 0, replaced: 0, lanes: [0, 1] }
const filled: LiveLayout = { file: [new Float32Array(1000)], at: 400, replaced: 100, lanes: [0] }

test('liveStartView: about 10 s across', () => {
  assert.deepEqual(liveStartView(48000, 800), { start: 0, spp: 600 })
})

test('liveStartsEmpty: a new take or a file with no frames', () => {
  assert.equal(liveStartsEmpty(empty), true)
  assert.equal(liveStartsEmpty({ ...filled, file: [new Float32Array(0)] }), true)
  assert.equal(liveStartsEmpty(filled), false)
})

test('liveClampLength: one view of room past the record point, so the view can page ahead of it', () => {
  assert.equal(liveClampLength(empty, take(2, 100), 480000), 480100)
  assert.equal(liveClampLength(empty, take(2, 500000), 480000), 980000)
})

test('liveClampLength: an insert adds the room to the display length', () => {
  assert.equal(liveClampLength(filled, take(1, 300), 1000), 2200)
})

test('liveChannels: the file wins unless it has no channels', () => {
  assert.equal(liveChannels({ ...empty, file: [new Float32Array(0), new Float32Array(0)] }, take(1, 10)), 2)
  assert.equal(liveChannels(empty, take(2, 10)), 2)
  assert.equal(liveChannels({ ...empty, file: [new Float32Array(0)] }, take(1, 10)), 1)
  assert.equal(liveChannels({ ...filled, file: [new Float32Array(10), new Float32Array(10)] }, take(1, 4)), 2)
})

test('recordPoint: the take start plus its length', () => {
  assert.equal(recordPoint(filled, take(1, 300)), 700)
  assert.equal(recordPoint(empty, take(2, 50)), 50)
})
