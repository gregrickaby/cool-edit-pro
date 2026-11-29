import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHORUS_ROWS, shownValue, storedValue } from '../../../src/presentation/dialogs/chorus.ts'
import { chorusDefaults } from '../../../src/domain/effects/chorus.ts'
import { sliderRange } from '../../../src/presentation/dialogs/common.ts'

const row = (key: string) => {
  const r = CHORUS_ROWS.find((x) => x.key === key)
  assert.ok(r)
  return r
}

test('fractions show as percent and read back as fractions', () => {
  assert.equal(shownValue('feedback', 0.25), 25)
  assert.equal(shownValue('dry', chorusDefaults.dry), 70)
  assert.equal(shownValue('maxDelayMs', 31.4), 31.4)
  assert.equal(storedValue('wet', 30), 0.3)
  assert.equal(storedValue('fieldWidth', 100), 1)
  assert.equal(storedValue('spreadMs', 30), 30)
})

test('the edit boxes keep to the limits Cool Edit checks', () => {
  assert.deepEqual([row('voices').field.min, row('voices').field.max], [1, 12])
  assert.deepEqual([row('maxDelayMs').field.min, row('maxDelayMs').field.max], [0.01, 300])
  assert.deepEqual([row('delayRateHz').field.min, row('delayRateHz').field.max], [0.1, 80])
  assert.deepEqual([row('feedback').field.min, row('feedback').field.max], [0, 120])
  assert.deepEqual([row('dry').field.min, row('dry').field.max], [0, 1000])
  assert.deepEqual([row('wet').field.min, row('wet').field.max], [0, 1000])
  assert.deepEqual([row('spreadMs').field.min, row('spreadMs').field.max], [0, 250])
  assert.deepEqual([row('fieldWidth').field.min, row('fieldWidth').field.max], [0, 100])
  assert.deepEqual([row('vibratoRateHz').field.min, row('vibratoRateHz').field.max], [0.1, 80])
  assert.deepEqual([row('vibratoDepthDb').field.min, row('vibratoDepthDb').field.max], [0, 20])
})

test('the sliders cover Cool Edit scroll ranges, in shown units', () => {
  const s = (key: string) => {
    const r = row(key).slider
    assert.ok(r)
    return [r.spec.min, r.spec.max]
  }
  assert.equal(row('voices').slider, null)
  assert.deepEqual(s('maxDelayMs'), [0.1, 50])
  assert.deepEqual(s('delayRateHz'), [0.05, 12])
  assert.deepEqual(s('feedback'), [0, 50])
  assert.deepEqual(s('spreadMs'), [0, 200])
  assert.deepEqual(s('vibratoDepthDb'), [0, 15])
  assert.deepEqual(s('vibratoRateHz'), [0.05, 30])
  assert.deepEqual(s('fieldWidth'), [0, 100])
  assert.deepEqual(s('dry'), [0, 200])
  assert.deepEqual(s('wet'), [0, 200])
})

test('every slider and edit id is in the template', () => {
  const ids = CHORUS_ROWS.flatMap((r) => (r.slider ? [r.edit, r.slider.id] : [r.edit]))
  assert.deepEqual(
    ids.toSorted((a, b) => a - b),
    [110, 234, 236, 237, 240, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250, 251, 252, 253, 254],
  )
})

test('the sliders take the scroll ranges Cool Edit sets', () => {
  const bars = Object.fromEntries(CHORUS_ROWS.filter((r) => r.slider).map((r) => [r.key, sliderRange(r.slider!.spec)]))
  assert.deepEqual(bars.maxDelayMs, { min: 1, max: 500 })
  assert.deepEqual(bars.delayRateHz, { min: 5, max: 1200 })
  assert.deepEqual(bars.feedback, { min: 0, max: 500 })
  assert.deepEqual(bars.spreadMs, { min: 0, max: 2000 })
  assert.deepEqual(bars.vibratoDepthDb, { min: 0, max: 150 })
  assert.deepEqual(bars.vibratoRateHz, { min: 5, max: 3000 })
  assert.deepEqual(bars.fieldWidth, { min: 0, max: 1000 })
  assert.deepEqual(bars.dry, { min: 0, max: 2000 })
  assert.deepEqual(bars.wet, { min: 0, max: 2000 })
})
