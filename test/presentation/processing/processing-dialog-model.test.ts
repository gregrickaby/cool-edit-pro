import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PROCESSING_DELAY_MS,
  clampFraction,
  percentText,
} from '../../../src/presentation/processing/processing-dialog-model.ts'

test('the dialog waits 300 ms before it shows', () => {
  assert.equal(PROCESSING_DELAY_MS, 300)
})

test('percentText rounds down to whole percents and clamps', () => {
  assert.equal(percentText(0), '0%')
  assert.equal(percentText(0.456), '45%')
  assert.equal(percentText(0.999), '99%')
  assert.equal(percentText(1), '100%')
  assert.equal(percentText(1.5), '100%')
  assert.equal(percentText(-1), '0%')
  assert.equal(percentText(Number.NaN), '0%')
})

test('clampFraction keeps 0..1', () => {
  assert.equal(clampFraction(0.25), 0.25)
  assert.equal(clampFraction(2), 1)
  assert.equal(clampFraction(-0.1), 0)
})
