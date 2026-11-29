import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  byteLength,
  frameCount,
  laneIndices,
  matchChannels,
  silentAudio,
  type SampleFormat,
} from '../../src/domain/audio.ts'

const f = (...n: number[]) => new Float32Array(n)
const stereo: SampleFormat = { sampleRate: 48000, bits: 32, channels: 2 }

test('frameCount is samples per channel, and 0 with no channels', () => {
  assert.equal(frameCount([f(1, 2, 3), f(4, 5, 6)]), 3)
  assert.equal(frameCount([]), 0)
})

test('byteLength sums every channel', () => {
  assert.equal(byteLength([f(1, 2), f(3, 4)]), 16)
  assert.equal(byteLength([]), 0)
})

test('silentAudio makes one zeroed array per channel', () => {
  const a = silentAudio(stereo, 3)
  assert.equal(a.data.length, 2)
  assert.deepEqual(Array.from(a.data[1]), [0, 0, 0])
  assert.equal(silentAudio({ ...stereo, channels: 1 }, 0).data.length, 1)
})

test('matchChannels copies mono to both sides', () => {
  const [l, r] = matchChannels([f(1, 2)], 2)
  assert.deepEqual(Array.from(l), [1, 2])
  assert.deepEqual(Array.from(r), [1, 2])
  assert.notEqual(l, r)
})

test('matchChannels averages stereo down to mono', () => {
  const out = matchChannels([f(1, 0.5), f(3, -0.5)], 1)
  assert.equal(out.length, 1)
  assert.deepEqual(Array.from(out[0]), [2, 0])
})

test('matchChannels returns copies when the count already matches', () => {
  const src = [f(1, 2)]
  const out = matchChannels(src, 1)
  out[0][0] = 9
  assert.equal(src[0][0], 1)
})

test('laneIndices lists the channels an edit touches, and mono ignores the setting', () => {
  assert.deepEqual(laneIndices('both', 2), [0, 1])
  assert.deepEqual(laneIndices('left', 2), [0])
  assert.deepEqual(laneIndices('right', 2), [1])
  assert.deepEqual(laneIndices('right', 1), [0])
})
