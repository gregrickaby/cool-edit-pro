// The Screen Wake Lock, which keeps the screen on while the app records or plays. Browsers without it, or that refuse
// it, leave the screen to its usual timeout.

/** A held lock: released by the app, or by the browser when the page hides. */
export interface WakeLockHandle {
  release: () => Promise<void>
  onRelease: (fn: () => void) => void
}

/** What the lock needs from the page. `request` is undefined where the browser has no Screen Wake Lock. */
export interface WakeLockHost {
  request: (() => Promise<WakeLockHandle>) | undefined
  isVisible: () => boolean
  onVisibilityChange: (fn: () => void) => void
}

export class ScreenWakeLock {
  #host: WakeLockHost
  #want = false
  #held: WakeLockHandle | null = null
  #pending = false

  constructor(host: WakeLockHost) {
    this.#host = host
    host.onVisibilityChange(() => this.#take())
  }

  /** Keeps the screen on while `on`, taking the lock again whenever the page shows; false lets it go. */
  hold(on: boolean): void {
    this.#want = on
    if (on) {
      this.#take()
      return
    }
    const held = this.#held
    this.#held = null
    held?.release().catch(() => {})
  }

  #took(handle: WakeLockHandle): void {
    this.#pending = false
    if (!this.#want) {
      handle.release().catch(() => {})
      return
    }
    this.#held = handle
    handle.onRelease(() => {
      if (this.#held === handle) this.#held = null
    })
  }

  #take(): void {
    const request = this.#host.request
    if (!request || !this.#want || this.#held || this.#pending || !this.#host.isVisible()) return
    this.#pending = true
    request()
      .then((handle) => this.#took(handle))
      .catch(() => {
        this.#pending = false
      })
  }
}

interface WakeLockSentinelLike {
  release: () => Promise<void>
  addEventListener: (type: 'release', fn: () => void) => void
}

/** The page's Screen Wake Lock, on `navigator.wakeLock` where the browser has it. */
export function browserWakeLockHost(doc: Document, nav: Navigator): WakeLockHost {
  const api = (nav as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } })
    .wakeLock
  return {
    request: api
      ? async () => {
          const sentinel = await api.request('screen')
          return {
            release: () => sentinel.release(),
            onRelease: (fn) => sentinel.addEventListener('release', fn),
          }
        }
      : undefined,
    isVisible: () => doc.visibilityState === 'visible',
    onVisibilityChange: (fn) => doc.addEventListener('visibilitychange', fn),
  }
}
