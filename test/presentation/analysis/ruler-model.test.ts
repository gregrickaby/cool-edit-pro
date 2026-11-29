import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  logRulerTicks,
  rulerDecimals,
  rulerLabel,
  rulerSteps,
  rulerSubdivisions,
  rulerTicks,
} from '../../../src/presentation/analysis/ruler-model.ts'

const wide = (text: string) => text.length * 6
const tall = () => 11

test('a dB ruler steps by 12 dB where the labels need room, as Cool Edit’s dB ruler does', () => {
  const ticks = rulerTicks({
    start: 12,
    end: -128,
    length: 400,
    kind: 'db',
    vertical: true,
    measure: tall,
    caption: 'dB',
  })
  const labels = ticks.filter((t) => t.label !== null).map((t) => t.label)
  assert.deepEqual(labels, ['0', '-12', '-24', '-36', '-48', '-60', '-72', '-84', '-96', '-108'])
  assert.equal(ticks.find((t) => t.value === 12)?.label, null)
  assert.equal(ticks.find((t) => t.value === -120)?.label, null)
})

test('the dB step list runs 1, 3, 6, 12, 36', () => {
  const s = rulerSteps('db').filter((v) => v >= 1)
  assert.deepEqual(s.slice(0, 5), [1, 3, 6, 12, 36])
})

test('a Hz ruler labels every 2000 Hz when the width allows and leaves the ends to the caption', () => {
  const ticks = rulerTicks({
    start: 0,
    end: 24000,
    length: 800,
    kind: 'linear',
    vertical: false,
    measure: wide,
    caption: 'Hz',
  })
  const labels = ticks.filter((t) => t.label !== null).map((t) => t.label)
  assert.equal(labels[0], '2000')
  assert.equal(labels.at(-1), '22000')
  assert.equal(labels.includes('0'), false)
  assert.equal(labels.includes('24000'), false)
})

test('a narrow ruler picks a bigger step', () => {
  const narrow = rulerTicks({
    start: 0,
    end: 24000,
    length: 300,
    kind: 'linear',
    vertical: false,
    measure: wide,
    caption: 'Hz',
  })
  const steps = narrow.filter((t) => t.label !== null).map((t) => Number(t.label))
  assert.ok(steps[1] - steps[0] >= 5000)
})

test('a -1 to 1 ruler labels tenths with one decimal and writes 0.0 in the middle', () => {
  const ticks = rulerTicks({
    start: -1,
    end: 1,
    length: 900,
    kind: 'linear',
    vertical: false,
    measure: wide,
    caption: 'R',
  })
  const labels = new Set(ticks.filter((t) => t.label !== null).map((t) => t.label))
  assert.ok(labels.has('0.0'))
  assert.ok(labels.has('-0.9'))
  assert.ok(labels.has('0.9'))
  assert.equal(labels.has('-1.0'), false)
})

test('a reversed ruler counts positions from its start', () => {
  const ticks = rulerTicks({
    start: 1,
    end: -1,
    length: 100,
    kind: 'linear',
    vertical: true,
    measure: tall,
    caption: 'L',
  })
  const zero = ticks.find((t) => t.value === 0)
  assert.equal(zero?.pos, 50)
  assert.equal(ticks.find((t) => t.value === 1)?.pos, 0)
})

test('labels never read -0, and decimals follow the step', () => {
  assert.equal(rulerLabel(-0.00001, 0.1), '0.0')
  assert.equal(rulerLabel(-12, 12), '-12')
  assert.equal(rulerDecimals(0.05), 2)
  assert.equal(rulerDecimals(5), 0)
})

test('subdivisions split a step 2 or 5 ways', () => {
  assert.equal(rulerSubdivisions('linear', 2000), 2)
  assert.equal(rulerSubdivisions('linear', 5000), 5)
  assert.equal(rulerSubdivisions('linear', 1000), 5)
  assert.equal(rulerSubdivisions('db', 12), 6)
})

test('an empty or flat range has no ticks', () => {
  assert.deepEqual(
    rulerTicks({ start: 1, end: 1, length: 100, kind: 'linear', vertical: true, measure: tall, caption: '' }),
    [],
  )
  assert.deepEqual(
    rulerTicks({ start: 0, end: 1, length: 0, kind: 'linear', vertical: true, measure: tall, caption: '' }),
    [],
  )
})

test('a log ruler puts labels on 1, 2 and 5 times the powers of ten', () => {
  const ticks = logRulerTicks({
    start: 10,
    end: 24000,
    length: 800,
    kind: 'log',
    vertical: false,
    measure: wide,
    caption: 'Hz',
  })
  const labels = new Set(ticks.filter((t) => t.label !== null).map((t) => t.label))
  assert.ok(labels.has('100'))
  assert.ok(labels.has('1000'))
  assert.equal(ticks.find((t) => t.value === 100)?.major, true)
})
