import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import { SKIP_WAITING } from '../../src/presentation/offline.ts'
import { contentHash, isPublished, precacheEntries, serviceWorker, versionHash } from '../../tools/precache.ts'

test('publishes the deployed files and skips source maps and dot files', () => {
  assert.equal(isPublished('index.html'), true)
  assert.equal(isPublished('dist/main.js'), true)
  assert.equal(isPublished('help/echo.html'), true)
  assert.equal(isPublished('icons/icon-192.png'), true)
  assert.equal(isPublished('dist/main.js.map'), false)
  assert.equal(isPublished('dist/.DS_Store'), false)
  assert.equal(isPublished('src/main.ts'), false)
  assert.equal(isPublished('README.md'), false)
  assert.equal(isPublished('sw.js'), false)
})

test('content hash is 16 hex digits of sha-256', () => {
  assert.equal(contentHash(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea')
})

test('entries are sorted, use forward slashes, and carry their hashes', () => {
  const files = new Map([
    ['styles.css', new TextEncoder().encode('b')],
    ['dist\\main.js', new TextEncoder().encode('a')],
    ['dist/main.js.map', new TextEncoder().encode('x')],
  ])
  const entries = precacheEntries(files)
  assert.deepEqual(
    entries.map((e) => e.url),
    ['dist/main.js', 'styles.css'],
  )
  assert.equal(entries[0].revision, contentHash(new TextEncoder().encode('a')))
})

test('the version changes when any file changes', () => {
  const a = [{ url: 'index.html', revision: '1' }]
  const b = [{ url: 'index.html', revision: '2' }]
  assert.match(versionHash(a), /^[0-9a-f]{16}$/)
  assert.equal(versionHash(a), versionHash([{ url: 'index.html', revision: '1' }]))
  assert.notEqual(versionHash(a), versionHash(b))
})

test('the service worker embeds the manifest and the versioned cache name', () => {
  const entries = [{ url: 'index.html', revision: 'abc' }]
  const sw = serviceWorker(entries)
  assert.match(sw, new RegExp(`cool-edit-pro-${versionHash(entries)}`))
  assert.match(sw, /"url":"index\.html"/)
  assert.doesNotMatch(sw, /importScripts|eval\(/)
})

const SCOPE = 'https://user.github.io/cool-edit-pro/'

/** Runs the generated worker with a fake `self` and answers one message with these window URLs open. */
async function skipsWith(data: unknown, openUrls: string[]): Promise<boolean> {
  const handlers = new Map<string, (event: unknown) => void>()
  let skipped = false
  const self = {
    registration: { scope: SCOPE },
    addEventListener: (type: string, fn: (event: unknown) => void) => handlers.set(type, fn),
    skipWaiting: () => {
      skipped = true
      return Promise.resolve()
    },
    clients: {
      matchAll: (o: { type?: string; includeUncontrolled?: boolean }) =>
        // Without includeUncontrolled a waiting worker sees no pages, since it controls none.
        Promise.resolve(o.type === 'window' && o.includeUncontrolled ? openUrls.map((url) => ({ url })) : []),
    },
  }
  runInNewContext(serviceWorker([{ url: 'index.html', revision: 'abc' }]), { self, URL })
  let wait: Promise<unknown> = Promise.resolve()
  handlers.get('message')?.({ data, waitUntil: (p: Promise<unknown>) => (wait = p) })
  await wait
  return skipped
}

test('the service worker takes over when the one open page of the app asks', async () => {
  assert.equal(await skipsWith(SKIP_WAITING, [`${SCOPE}`]), true)
  assert.equal(await skipsWith(SKIP_WAITING, [`${SCOPE}`, 'https://user.github.io/other-app/']), true)
})

test('the service worker keeps waiting while another page of the app is open, or for other messages', async () => {
  assert.equal(await skipsWith(SKIP_WAITING, [`${SCOPE}`, `${SCOPE}help/echo.html`]), false)
  assert.equal(await skipsWith('hello', [`${SCOPE}`]), false)
})
