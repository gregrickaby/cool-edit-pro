// Which repo files the dev server (`serve.mjs`) sends: what the Pages deploy publishes, the service worker, and the
// source maps with the sources they point to.

import { relative, resolve, sep } from 'node:path'
import { isPublished } from './precache.ts'

/** True for a path (relative to the repo, forward slashes) that the dev server may send. */
export const servable = (path: string): boolean => {
  const parts = path.split('/')
  if (parts.some((p) => p.startsWith('.'))) return false
  if (isPublished(path) || path === 'sw.js') return true
  if (parts[0] === 'dist') return path.endsWith('.js.map')
  return parts[0] === 'src' && path.endsWith('.ts')
}

/**
 * The repo path, with forward slashes, that a request's pathname names under `root`. A trailing slash means its
 * index.html. A path outside `root` starts with `..`, which `servable` refuses. Throws URIError on a bad escape.
 */
export const requestPath = (pathname: string, root: string): string => {
  const decoded = decodeURIComponent(pathname)
  const rel = relative(root, resolve(root, `.${decoded}`))
    .split(sep)
    .join('/')
  return decoded.endsWith('/') ? `${rel}${rel ? '/' : ''}index.html` : rel
}
