import { test } from 'node:test'
import assert from 'node:assert/strict'
import { controlKind } from '../../../src/presentation/dialog-layout.ts'
import {
  MIXER_ID,
  MIXER_STRIPS,
  MIXER_TEMPLATE,
  firstTrack,
  stripId,
} from '../../../src/presentation/multitrack/mixer-model.ts'

const kind = (id: number) => controlKind(MIXER_TEMPLATE.controls.find((c) => c[1] === id)!)

test('the template holds eight strips, the portion bar and the master volume, each control once and inside it', () => {
  const ids = MIXER_TEMPLATE.controls.map((c) => c[1]).filter((id) => id !== 65535)
  assert.equal(new Set(ids).size, ids.length)
  for (let i = 0; i < MIXER_STRIPS; i++) {
    assert.equal(kind(stripId(i, 'name')), 'text')
    for (const part of ['high', 'mid', 'low', 'pan', 'volume'] as const) assert.equal(kind(stripId(i, part)), 'edit')
    assert.equal(kind(stripId(i, 'mute')), 'check')
    assert.equal(kind(stripId(i, 'solo')), 'check')
    assert.equal(kind(stripId(i, 'fader')), 'scroll')
  }
  assert.equal(kind(MIXER_ID.portion), 'scroll')
  assert.equal(kind(MIXER_ID.master), 'edit')
  assert.equal(kind(MIXER_ID.masterBar), 'scroll')
  for (const c of MIXER_TEMPLATE.controls) {
    assert.ok(c[2] >= 0 && c[2] + c[4] <= MIXER_TEMPLATE.w && c[3] + c[5] <= MIXER_TEMPLATE.h, String(c[1]))
  }
})

test('the portion bar picks the first strip, never past the last full window of tracks', () => {
  assert.equal(firstTrack(0, 128), 0)
  assert.equal(firstTrack(37.4, 128), 37)
  assert.equal(firstTrack(500, 128), 120)
  assert.equal(firstTrack(-3, 128), 0)
  assert.equal(firstTrack(5, 4), 0)
})
