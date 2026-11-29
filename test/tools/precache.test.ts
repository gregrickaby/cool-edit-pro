import { test } from 'node:test'
import assert from 'node:assert/strict'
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
