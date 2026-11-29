import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_TRACK_FX, type TrackFx } from '../../../src/domain/multitrack.ts'
import { factoryPresets } from '../../../src/domain/presets.ts'
import { GENERATOR_IDS } from '../../../src/domain/settings.ts'
import {
  addFx,
  availableFx,
  effectTitle,
  moveFx,
  removeFx,
} from '../../../src/presentation/multitrack/effects-rack-model.ts'

const fx = (name: string): TrackFx => ({ name, step: { effect: 'amplify' } as never })

test('effectTitle turns an effect id into a title', () => {
  assert.equal(effectTitle('fft-filter'), 'FFT Filter')
  assert.equal(effectTitle('dynamic-eq'), 'Dynamic EQ')
  assert.equal(effectTitle('amplify'), 'Amplify')
})

test('availableFx lists every preset but the generators, sorted, each as a step without its name', () => {
  const list = availableFx(factoryPresets())
  assert.ok(list.length > 100)
  assert.ok(list.every((f) => !GENERATOR_IDS.has(f.step.effect) && !('name' in f.step)))
  assert.deepEqual(
    list.map((f) => f.name),
    list.map((f) => f.name).toSorted((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
  )
  assert.ok(list.some((f) => f.name.startsWith('Amplify: ')))
})

test('addFx, removeFx and moveFx edit a copy of the rack', () => {
  const rack = [fx('a'), fx('b'), fx('c')]
  assert.deepEqual(
    addFx(rack, fx('d')).map((f) => f.name),
    ['a', 'b', 'c', 'd'],
  )
  assert.equal(rack.length, 3)
  const full = Array.from({ length: MAX_TRACK_FX }, (_, i) => fx(String(i)))
  assert.equal(addFx(full, fx('x')).length, MAX_TRACK_FX)
  assert.deepEqual(
    removeFx(rack, 1).map((f) => f.name),
    ['a', 'c'],
  )
  assert.deepEqual(
    removeFx(rack, 9).map((f) => f.name),
    ['a', 'b', 'c'],
  )
  const up = moveFx(rack, 2, -1)
  assert.deepEqual(
    up.rack.map((f) => f.name),
    ['a', 'c', 'b'],
  )
  assert.equal(up.index, 1)
  assert.equal(moveFx(rack, 0, -1).index, 0)
  assert.deepEqual(
    moveFx(rack, 2, 1).rack.map((f) => f.name),
    ['a', 'b', 'c'],
  )
  assert.equal(moveFx(rack, -1, 1).index, -1)
})
