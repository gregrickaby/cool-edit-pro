// The lock that lets one tab at a time run the app, and the channel its tabs talk over. Other sites share the origin on
// GitHub Pages, so both names start with the app's.

import type { TabChannel, TabLock } from '../application/ports.ts'

const LOCK_NAME = 'cool-edit-pro-tab'
const CHANNEL_NAME = 'cool-edit-pro-tabs'

/** Web Locks, which the browser frees when a page goes away. Undefined where the browser has none. */
export function webTabLock(locks: LockManager | undefined): TabLock | undefined {
  if (!locks) return undefined
  return {
    take: (signal) =>
      new Promise((resolve, reject) => {
        if (signal.aborted) return resolve(false)
        const abort = new AbortController()
        signal.addEventListener('abort', () => abort.abort())
        locks
          .request(LOCK_NAME, { signal: abort.signal }, () => {
            resolve(true)
            // Never settles, so the lock is held until the page is gone.
            return new Promise<never>(() => {})
          })
          .catch((e: unknown) => {
            if (abort.signal.aborted && (e as { name?: unknown }).name === 'AbortError') resolve(false)
            else reject(e)
          })
      }),
  }
}

/** A `BroadcastChannel` to the other tabs. `open` makes it, so tests can pass their own. */
export function broadcastTabChannel(
  open: (name: string) => Pick<BroadcastChannel, 'postMessage' | 'onmessage'> = (name) => new BroadcastChannel(name),
): TabChannel {
  const channel = open(CHANNEL_NAME)
  return {
    post: (message) => channel.postMessage(message),
    onMessage: (fn) => {
      channel.onmessage = (e: MessageEvent) => fn(e.data)
    },
  }
}
