import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPopOutSlot, customProperties, popOutSize } from '../../src/presentation/pop-out-model.ts'

test('popOutSize rounds up and keeps a floor', () => {
  assert.deepEqual(popOutSize({ width: 400.2, height: 300.7 }), { width: 401, height: 301 })
  assert.deepEqual(popOutSize({ width: 0, height: 10 }), { width: 120, height: 120 })
  assert.deepEqual(popOutSize({ width: Number.NaN, height: 200 }), { width: 120, height: 200 })
})

test('customProperties keeps only the custom properties, in order', () => {
  const props = new Map([
    ['--wave', '#0f0'],
    ['color', 'red'],
    ['--cursor', '#fff'],
  ])
  const names = [...props.keys()]
  const style = {
    length: names.length,
    item: (i: number) => names[i],
    getPropertyValue: (n: string) => props.get(n) ?? '',
  }
  assert.deepEqual(customProperties(style), [
    ['--wave', '#0f0'],
    ['--cursor', '#fff'],
  ])
})

test('the slot moves the held window back in once, before the next one is held', () => {
  const slot = createPopOutSlot()
  const log: string[] = []
  const a = () => log.push('a')
  const b = () => log.push('b')
  slot.release()
  assert.deepEqual(log, [])
  slot.hold(a)
  assert.equal(slot.held, true)
  slot.release()
  slot.release()
  assert.deepEqual(log, ['a'])
  assert.equal(slot.held, false)
  slot.hold(a)
  slot.drop(b)
  assert.equal(slot.held, true)
  slot.drop(a)
  assert.equal(slot.held, false)
})
