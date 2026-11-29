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
  const head: Fake[] = []
  const body: Fake[] = []
  const hide = new Set<() => void>()
  const pipDoc = {
    title: '',
    head: { append: (e: Fake) => head.push(e) },
    body: { style: {} as Record<string, string>, append: (e: Fake) => body.push(e) },
    documentElement: { style: { setProperty: (n: string, v: string) => (props[n] = v) } },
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
  const source = {
    querySelectorAll: () => [{ href: 'https://x/styles.css' }],
    documentElement: {
      style: { length: 3, item: (i: number) => names[i], getPropertyValue: (n: string) => values[n] },
    },
  } as unknown as Document
  const el = { getBoundingClientRect: () => ({ width: 300.5, height: 200 }) } as unknown as HTMLElement
  return { log, props, head, body, hide, pipDoc, host, asked, source, el }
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
