// Registers the service worker that caches the app for offline use, except on this machine's dev server, and moves
// the page onto a new version of the app.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** The message a page sends a waiting service worker to make it take over. */
export const SKIP_WAITING = 'skip-waiting'
const READY = 'A new version is ready. Close the app’s other tabs, then reload to use it.'

/** True when the page should register the service worker. */
export const shouldRegisterWorker = (hostname: string, hasWorkers: boolean): boolean =>
  hasWorkers && !LOCAL_HOSTS.has(hostname)

/**
 * True when a new version is waiting as the page loads, an older one controls the page, and the page can reload
 * without losing anything. Without an older one, the page already runs the new version's files.
 */
export const updateOnLoad = (waiting: boolean, controlled: boolean, canReload: boolean): boolean =>
  waiting && controlled && canReload

/**
 * Registers the worker. Call it once the files and session have loaded. `canReload` is false while anything is unsaved or
 * recording. `status` tells the user when a new version is ready but the page can't switch to it yet.
 */
export const registerOfflineWorker = (status: (text: string) => void, canReload: () => boolean): void => {
  if (!shouldRegisterWorker(location.hostname, 'serviceWorker' in navigator)) return
  const workers = navigator.serviceWorker
  void workers.register('sw.js').then(followUpdates, () => undefined)

  function followUpdates(reg: ServiceWorkerRegistration): void {
    if (updateOnLoad(reg.waiting !== null, workers.controller !== null, canReload())) {
      // The worker takes over only when no other page is open, so the reload waits for that.
      workers.addEventListener('controllerchange', () => (canReload() ? location.reload() : status(READY)), {
        once: true,
      })
      reg.waiting?.postMessage(SKIP_WAITING)
      // Seen only when another page keeps the old version, since the reload clears it otherwise.
      status(READY)
      return
    }
    if (reg.waiting && workers.controller) status(READY)
    // Another page switched to the new version, which now serves this page's files too.
    workers.addEventListener('controllerchange', () => status(READY))
    const watch = (next: ServiceWorker | null) =>
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && workers.controller) status(READY)
      })
    watch(reg.installing)
    reg.addEventListener('updatefound', () => watch(reg.installing))
  }
}
