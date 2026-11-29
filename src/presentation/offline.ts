// Registers the service worker that caches the app for offline use, except on this machine's dev server.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** True when the page should register the service worker. */
export const shouldRegisterWorker = (hostname: string, hasWorkers: boolean): boolean =>
  hasWorkers && !LOCAL_HOSTS.has(hostname)

export const registerOfflineWorker = (): void => {
  if (!shouldRegisterWorker(location.hostname, 'serviceWorker' in navigator)) return
  navigator.serviceWorker.register('sw.js').catch(() => undefined)
}
