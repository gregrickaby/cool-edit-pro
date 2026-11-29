import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FOLLOWER_PRESETS,
  addFollowerPoint,
  flatFollower,
  invertFollower,
  moveFollowerPoint,
  removeFollowerPoint,
} from '../../../src/presentation/dialogs/follower.ts'
import { envelopeFollowerDefaults } from '../../../src/domain/effects/envelope-follower.ts'

const s = envelopeFollowerDefaults

test('points move on Cool Edit units, rounded, and the ends keep their x', () => {
  const r = moveFollowerPoint(s, 1, { x: 400.4, y: 1200 })
  assert.deepEqual(r.params.points[1], { x: 1000, y: 1000 })
  const added = addFollowerPoint(s, { x: 500.6, y: 300.2 })
  assert.equal(added.index, 1)
  assert.deepEqual(added.params.points[1], { x: 501, y: 300 })
  assert.equal(addFollowerPoint(s, { x: 1000, y: 3 }).index, -1)
})

test('the end points cannot be removed', () => {
  const three = addFollowerPoint(s, { x: 500, y: 500 }).params
  assert.equal(removeFollowerPoint(three, 0).points.length, 3)
  assert.equal(removeFollowerPoint(three, 1).points.length, 2)
})

test('Flat resets to 1:1 and Invert mirrors the output', () => {
  const bent = addFollowerPoint(s, { x: 500, y: 200 }).params
  assert.deepEqual(flatFollower(bent).points, s.points)
  assert.deepEqual(
    invertFollower(bent).points.map((p) => p.y),
    [1000, 800, 0],
  )
})

test('the factory presets come from the domain', () => {
  assert.deepEqual(
    FOLLOWER_PRESETS.map((p) => p.name),
    ['Follow with +6dB boost', 'Squash and Follow', 'Tight & Expanded'],
  )
  assert.equal(FOLLOWER_PRESETS[1].params.points.length, 3)
})
