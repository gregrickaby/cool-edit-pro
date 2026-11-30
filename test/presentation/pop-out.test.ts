import { test } from 'node:test'
import assert from 'node:assert/strict'
import { popOut, popOutAvailable } from '../../src/presentation/pop-out.ts'
import type { PopOutHost } from '../../src/presentation/pop-out.ts'

interface Fake {
  [key: string]: unknown
}

function fakes() {
  const log: string[] = []
  const props: Record<string, string> = {}
  const attrs: Record<string, string> = {}
  const head: Fake[] = []
  const body: Fake[] = []
  const hide = new Set<() => void>()
  const pipDoc = {
    title: '',
    head: { append: (e: Fake) => head.push(e) },
    body: { style: {} as Record<string, string>, append: (e: Fake) => body.push(e) },
    documentElement: {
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
    },
    createElement: () => ({}) as Fake,
  }
  const pip = {
    document: pipDoc,
    addEventListener: (_t: string, fn: () => void) => hide.add(fn),
    removeEventListener: (_t: string, fn: () => void) => hide.delete(fn),
    close: () => log.push('close'),
  }
  const asked: unknown[] = []
  const host = {
    documentPictureInPicture: {
      requestWindow: async (o: unknown) => {
        asked.push(o)
        return pip
      },
    },
  } as unknown as PopOutHost
  const names = ['--wave', 'color', '--cursor']
  const values: Record<string, string> = { '--wave': '#0f0', color: 'red', '--cursor': '#fff' }
  const observers: { fn: () => void; target: unknown; options: unknown; disconnected: boolean }[] = []
  class FakeObserver {
    record: (typeof observers)[number]
    constructor(fn: () => void) {
      this.record = { fn, target: null, options: null, disconnected: false }
      observers.push(this.record)
    }
    observe(target: unknown, options: unknown) {
      this.record.target = target
      this.record.options = options
    }
    disconnect() {
      this.record.disconnected = true
    }
  }
  const sourceRoot = {
    getAttribute: (n: string) => sourceAttrs[n] ?? null,
    style: {
      get length() {
        return names.length
      },
      item: (i: number) => names[i],
      getPropertyValue: (n: string) => values[n],
    },
  }
  const sourceAttrs: Record<string, string> = { 'data-theme': 'dark' }
  const source = {
    querySelectorAll: () => [{ href: 'https://x/styles.css' }],
    documentElement: sourceRoot,
    defaultView: { MutationObserver: FakeObserver },
  } as unknown as Document
  const bare = { ...source, defaultView: null } as unknown as Document
  const el = { getBoundingClientRect: () => ({ width: 300.5, height: 200 }) } as unknown as HTMLElement
  return {
    attrs,
    sourceAttrs,
    observers,
    bare,
    sourceRoot,
    values,
    names,
    log,
    props,
    head,
    body,
    hide,
    pipDoc,
    host,
    asked,
    source,
    el,
  }
}

test('popOutAvailable needs requestWindow', () => {
  assert.equal(popOutAvailable({}), false)
  assert.equal(popOutAvailable(fakes().host), true)
})

test('popOut sizes the window, copies sheets and custom properties, and moves the element', async () => {
  const f = fakes()
  const p = await popOut(f.host, f.source, f.el, 'Mixers', () => f.log.push('hidden'))
  assert.ok(p)
  assert.deepEqual(f.asked, [{ width: 301, height: 200 }])
  assert.equal(f.pipDoc.title, 'Mixers')
  assert.equal(f.head.length, 1)
  assert.equal(f.head[0].href, 'https://x/styles.css')
  assert.equal(f.head[0].rel, 'stylesheet')
  assert.deepEqual(f.props, { '--wave': '#0f0', '--cursor': '#fff' })
  assert.deepEqual(f.attrs, { 'data-theme': 'dark' })
  assert.deepEqual(f.body, [f.el])
})

test('the user closing the window runs the hide callback once, and close() does not', async () => {
  const f = fakes()
  let hidden = 0
  const p = await popOut(f.host, f.source, f.el, 'A', () => hidden++)
  for (const fn of f.hide) fn()
  assert.equal(hidden, 1)
  assert.equal(f.hide.size, 0)
  const q = await popOut(f.host, f.source, f.el, 'B', () => hidden++)
  q?.close()
  assert.equal(f.hide.size, 0)
  assert.equal(hidden, 1)
  assert.deepEqual(f.log, ['close'])
  assert.ok(p)
})

test('popOut returns null without the API', async () => {
  const f = fakes()
  assert.equal(await popOut({}, f.source, f.el, 'A', () => {}), null)
})

test('the pop-out follows later theme changes and stops on pagehide', async () => {
  const f = fakes()
  await popOut(f.host, f.source, f.el, 'A', () => {})
  assert.equal(f.observers.length, 1)
  assert.equal(f.observers[0].target, f.sourceRoot)
  assert.deepEqual(f.observers[0].options, { attributes: true, attributeFilter: ['style', 'data-theme'] })
  delete f.sourceAttrs['data-theme']
  f.names.splice(0, f.names.length, '--wave')
  f.values['--wave'] = '#00f'
  f.observers[0].fn()
  assert.deepEqual(f.attrs, {})
  assert.deepEqual(f.props, { '--wave': '#00f' })
  for (const fn of f.hide) fn()
  assert.equal(f.observers[0].disconnected, true)
})

test('close() disconnects the observer', async () => {
  const f = fakes()
  const p = await popOut(f.host, f.source, f.el, 'A', () => {})
  p?.close()
  assert.equal(f.observers[0].disconnected, true)
})

test('popOut copies the theme without observing where MutationObserver is missing', async () => {
  const f = fakes()
  const p = await popOut(f.host, f.bare, f.el, 'A', () => {})
  assert.ok(p)
  assert.deepEqual(f.attrs, { 'data-theme': 'dark' })
  assert.equal(f.observers.length, 0)
  p.close()
})
