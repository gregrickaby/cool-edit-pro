// Static server for local use. `--watch` also runs `tsc --watch`.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { diskPath, requestPath, servable } from './tools/servable.ts'

const root = resolve(import.meta.dirname)
const port = Number(process.env.PORT) || 3000
// Only this machine can connect, unless HOST says otherwise (such as HOST=0.0.0.0 to test on a phone).
const host = process.env.HOST || '127.0.0.1'
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
  '.json': 'application/json',
  '.css': 'text/css; charset=utf-8',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

if (process.argv.includes('--watch')) {
  const tsc = spawn(
    process.execPath,
    [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'],
    { cwd: root, stdio: 'inherit' },
  )
  process.on('exit', () => tsc.kill())
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0))
}

createServer(async (req, res) => {
  let path
  try {
    path = requestPath(new URL(req.url ?? '/', 'http://x').pathname, root)
  } catch {
    res.writeHead(400).end()
    return
  }
  // Serve only the app's files, never the rest of the repo or anything outside it.
  if (!servable(path)) {
    res.writeHead(403).end()
    return
  }
  const file = join(root, diskPath(path))
  try {
    const body = await readFile(file)
    res.writeHead(200, {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    res.end(body)
  } catch {
    res.writeHead(404).end('Not found')
  }
}).listen(port, host, () => console.log(`Cool Edit Pro: http://localhost:${port}`))
