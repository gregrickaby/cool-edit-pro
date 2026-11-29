import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HARD_LIMITING_RANGES, hardLimitingDefaults } from '../../../src/domain/effects/hard-limiting.ts'
import { LIMITS } from '../../../src/presentation/dialogs/hardlimit.ts'

test('the edit boxes take the ranges the effect clamps to', () => {
  for (const key of ['limitDb', 'boostDb', 'releaseMs'] as const) {
    assert.deepEqual([LIMITS[key].min, LIMITS[key].max], [HARD_LIMITING_RANGES[key].min, HARD_LIMITING_RANGES[key].max])
  }
})

test('the defaults sit inside every range', () => {
  for (const key of ['limitDb', 'boostDb', 'lookAheadMs', 'releaseMs'] as const) {
    const v = hardLimitingDefaults[key]
    assert.ok(v >= LIMITS[key].min && v <= LIMITS[key].max, key)
  }
})
