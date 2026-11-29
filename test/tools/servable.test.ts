import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diskPath, requestPath, servable } from '../../tools/servable.ts'

test('the dev server serves the published files, the service worker, and the source maps with their sources', () => {
  for (const path of [
    'index.html',
    'styles.css',
    'sw.js',
    'dist/main.js',
    'dist/main.js.map',
    'help/echo.html',
    'icons/icon-192.png',
    'presets/rickaby.json',
    'src/main.ts',
    'src/presentation/transport.ts',
  ])
    assert.equal(servable(path), true, path)
})

test('the dev server refuses everything else in the repo', () => {
  for (const path of [
    'README.md',
    'AGENTS.md',
    'package.json',
    'serve.mjs',
    'docs/features.md',
    'test/fixtures/test-signal-48k.wav',
    'tools/precache.ts',
    'mcp/server.ts',
    'public/index.html',
    'node_modules/typescript/package.json',
    '.git/config',
    'src/.DS_Store',
    'src/notes.md',
    'dist/.DS_Store',
    '',
  ])
    assert.equal(servable(path), false, path)
})

test('requestPath turns a request into a repo path, and traversal into a path servable refuses', () => {
  const root = '/repo'
  assert.equal(requestPath('/', root), 'index.html')
  assert.equal(requestPath('/help/', root), 'help/index.html')
  assert.equal(requestPath('/dist/main.js', root), 'dist/main.js')
  assert.equal(requestPath('/src/main.ts/', root), 'src/main.ts/index.html')
  for (const pathname of ['/%2e%2e/package.json', '/..%2F.git/config', '/../../etc/passwd', '/dist/%2e%2e/%2e%2e/x'])
    assert.equal(servable(requestPath(pathname, root)), false, pathname)
  assert.throws(() => requestPath('/%E0%A4%A', root), URIError)
})

test('diskPath finds the sources in src/ and everything else in public/', () => {
  assert.equal(diskPath('index.html'), 'public/index.html')
  assert.equal(diskPath('dist/main.js'), 'public/dist/main.js')
  assert.equal(diskPath('help/index.html'), 'public/help/index.html')
  assert.equal(diskPath('src/main.ts'), 'src/main.ts')
  assert.equal(diskPath('srcx/main.ts'), 'public/srcx/main.ts')
})
