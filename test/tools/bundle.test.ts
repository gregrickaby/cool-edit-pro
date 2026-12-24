import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const read = (path: string): string => readFileSync(path, 'utf8')

/** The files `npm run bundle` writes, from its entry points: `out=src/x.ts` or `src/dir/x.ts` under `--outbase=src`. */
const bundleOutputs = (): Set<string> => {
  const script: string = JSON.parse(read('package.json')).scripts.bundle
  const entries = script.split(/\s+/).filter((t) => !t.startsWith('-') && t.endsWith('.ts'))
  return new Set(
    entries.map((e) => {
      const [out, src] = e.includes('=') ? e.split('=') : [e.replace(/^src\//, '').replace(/\.ts$/, ''), e]
      assert.ok(src.startsWith('src/'), `${src} is under src/`)
      return `dist/${out}.js`
    }),
  )
}

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : []
  })

const match = (text: string, re: RegExp, what: string): string => {
  const m = re.exec(text)
  assert.ok(m, `found ${what}`)
  return m[1]
}

test('the bundle writes into public/dist, which the deploy publishes', () => {
  const script: string = JSON.parse(read('package.json')).scripts.bundle
  assert.match(script, /^rm -rf public\/dist && /)
  assert.match(script, / --outdir=public\/dist(\s|$)/)
})

test('the bundle has an entry point for every script the pages load by URL', () => {
  const outputs = bundleOutputs()
  const loaded = [
    match(read('public/index.html'), /<script type="module" src="([^"]+)"/, 'the page script'),
    match(read('src/main.ts'), /workletUrl: '([^']+)'/, 'the worklet URL'),
    'dist/' + match(read('tools/build-help.ts'), /src="\.\.\/dist\/([^"]+)"/, 'the help search script'),
    // The worker URL resolves from the bundled start.js at the root of dist/.
    'dist/' +
      match(
        read('src/infrastructure/worker-chain.ts'),
        /new URL\('\.\/([^']+)', import\.meta\.url\)/,
        'the worker URL',
      ),
  ]
  for (const url of loaded) assert.ok(outputs.has(url), `${url} is a bundle output`)
})

test('every worker and worklet in src is one this test checks', () => {
  const text = sourceFiles('src').map(read).join('\n')
  assert.equal(text.match(/new Worker\(/g)?.length, 1, 'one new Worker(); add a new one to the bundle and this test')
  assert.equal(text.match(/addModule\(/g)?.length, 1, 'one addModule(); add a new one to the bundle and this test')
})
