import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyRootTheme, createPopOutSlot, customProperties, popOutSize } from '../../src/presentation/pop-out-model.ts'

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

function fakeRoot(attrs: Record<string, string>, props: Record<string, string>) {
  return {
    getAttribute: (n: string) => attrs[n] ?? null,
    setAttribute: (n: string, v: string) => void (attrs[n] = v),
    removeAttribute: (n: string) => void delete attrs[n],
    style: {
      get length() {
        return Object.keys(props).length
      },
      item: (i: number) => Object.keys(props)[i],
      getPropertyValue: (n: string) => props[n] ?? '',
      setProperty: (n: string, v: string) => void (props[n] = v),
      removeProperty: (n: string) => void delete props[n],
    },
  }
}

test('copyRootTheme copies data-theme and custom properties', () => {
  const source = fakeRoot({ 'data-theme': 'dark' }, { '--wave': '#0f0', '--cursor': '#fff' })
  const targetAttrs: Record<string, string> = {}
  const targetProps: Record<string, string> = {}
  copyRootTheme(source, fakeRoot(targetAttrs, targetProps))
  assert.deepEqual(targetAttrs, { 'data-theme': 'dark' })
  assert.deepEqual(targetProps, { '--wave': '#0f0', '--cursor': '#fff' })
})

test('copyRootTheme removes data-theme and stale properties the source no longer has', () => {
  const source = fakeRoot({}, { '--wave': '#00f' })
  const targetAttrs: Record<string, string> = { 'data-theme': 'dark' }
  const targetProps: Record<string, string> = { '--wave': '#0f0', '--cursor': '#fff' }
  copyRootTheme(source, fakeRoot(targetAttrs, targetProps))
  assert.deepEqual(targetAttrs, {})
  assert.deepEqual(targetProps, { '--wave': '#00f' })
})
