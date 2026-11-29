import { test } from 'node:test'
import assert from 'node:assert/strict'
import { echoChamberDefaults } from '../../../src/domain/effects/echo-chamber.ts'
import {
  DAMPING_ORDER,
  ID,
  MAX_ECHOES,
  DAMPING,
  INTENSITY_PERCENT,
  ROOM_FT,
  intensityToPercent,
  limitDampingHz,
  limitEchoes,
  limitHeight,
  limitPosition,
  limitPositions,
  limitWidthOrLength,
  monoDisabledIds,
  percentToIntensity,
} from '../../../src/presentation/dialogs/chamber.ts'

test('intensity shows as a percent and is stored as a fraction', () => {
  assert.equal(intensityToPercent(0.4), 40)
  assert.equal(intensityToPercent(0.07), 7)
  assert.equal(percentToIntensity(40), 0.4)
  assert.equal(percentToIntensity(250), 2.5)
})

test('echoes are truncated and kept within 0..500000', () => {
  assert.equal(MAX_ECHOES, 500000)
  assert.equal(limitEchoes(15000.9), 15000)
  assert.equal(limitEchoes(-3.7), 0)
  assert.equal(limitEchoes(900000), 500000)
})

test('width and length at or below 0 become 1, and height at or below 1 becomes 1', () => {
  assert.equal(limitWidthOrLength(0), 1)
  assert.equal(limitWidthOrLength(-5), 1)
  assert.equal(limitWidthOrLength(0.5), 0.5)
  assert.equal(limitHeight(1), 1)
  assert.equal(limitHeight(0.5), 1)
  assert.equal(limitHeight(1.5), 1.5)
})

test('a position runs 0.01 up to the room dimension', () => {
  assert.equal(limitPosition(0, 50), 0.01)
  assert.equal(limitPosition(60, 50), 50)
  assert.equal(limitPosition(22, 50), 22)
})

test('shrinking the room pulls every source and microphone inside it', () => {
  const s = limitPositions({ ...echoChamberDefaults, widthFt: 20, heightFt: 4 })
  assert.deepEqual(s.sourceLeftFt, [20, 5, 4])
  assert.deepEqual(s.sourceRightFt, [20, 5, 4])
  assert.deepEqual(s.micLeftFt, [5, 30, 2])
  assert.deepEqual(s.micRightFt, [20, 40, 3])
  assert.deepEqual(echoChamberDefaults.sourceLeftFt, [22, 5, 6])
})

test('the damping frequency runs 20 Hz to half the sample rate', () => {
  assert.equal(limitDampingHz(5, 44100), 20)
  assert.equal(limitDampingHz(30000, 44100), 22050)
  assert.equal(limitDampingHz(11000, 44100), 11000)
})

test('the ids follow the template, and mono disables Mix and the right-side boxes', () => {
  assert.deepEqual([ID.width, ID.length, ID.height, ID.intensity, ID.echoes], [1104, 1106, 1105, 1120, 1121])
  assert.deepEqual(DAMPING_ORDER, ['left', 'right', 'back', 'front', 'floor', 'ceiling'])
  assert.deepEqual(ID.damping, [510, 511, 512, 513, 514, 515])
  assert.deepEqual(monoDisabledIds(), [111, 1108, 1111, 1113, 1115, 1117, 1119])
})

test('the boxes stay within what a saved preset accepts', () => {
  assert.equal(INTENSITY_PERCENT.min, 0)
  assert.equal(DAMPING.min, 0)
  assert.equal(ROOM_FT.max, 10000)
})
