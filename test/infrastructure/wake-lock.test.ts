import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ScreenWakeLock, type WakeLockHost } from '../../src/infrastructure/wake-lock.ts'

function fakeHost(supported = true) {
  const listeners: (() => void)[] = []
  const log: string[] = []
  const host: WakeLockHost & { visible: boolean; fire: () => void; log: string[]; released: () => void } = {
    visible: true,
    log,
    released: () => {},
    isVisible() {
      return this.visible
    },
    onVisibilityChange(fn) {
      listeners.push(fn)
    },
    fire() {
      for (const fn of listeners) fn()
    },
    request: supported
      ? async () => {
          log.push('request')
          return {
            release: async () => {
              log.push('release')
            },
            onRelease: (fn: () => void) => {
              host.released = fn
            },
          }
        }
      : undefined,
  }
  return host
}

const settle = () => new Promise((r) => setTimeout(r, 0))

test('holding takes the screen lock once, and letting go releases it', async () => {
  const host = fakeHost()
  const lock = new ScreenWakeLock(host)
  lock.hold(true)
  lock.hold(true)
  await settle()
  assert.deepEqual(host.log, ['request'])
  lock.hold(false)
  await settle()
  assert.deepEqual(host.log, ['request', 'release'])
})

test('a lock let go before its request ends is released when it arrives', async () => {
  const host = fakeHost()
  const lock = new ScreenWakeLock(host)
  lock.hold(true)
  lock.hold(false)
  await settle()
  assert.deepEqual(host.log, ['request', 'release'])
})

test('the lock is taken again when the page shows after the browser dropped it', async () => {
  const host = fakeHost()
  const lock = new ScreenWakeLock(host)
  lock.hold(true)
  await settle()
  host.visible = false
  host.released()
  host.fire()
  await settle()
  assert.deepEqual(host.log, ['request'])
  host.visible = true
  host.fire()
  await settle()
  assert.deepEqual(host.log, ['request', 'request'])
})

test('a hidden page waits to take the lock until it shows, and not at all once let go', async () => {
  const host = fakeHost()
  host.visible = false
  const lock = new ScreenWakeLock(host)
  lock.hold(true)
  await settle()
  assert.deepEqual(host.log, [])
  lock.hold(false)
  host.visible = true
  host.fire()
  await settle()
  assert.deepEqual(host.log, [])
})

test('a browser without the lock, or one that refuses it, does nothing', async () => {
  const lock = new ScreenWakeLock(fakeHost(false))
  lock.hold(true)
  lock.hold(false)
  const host = fakeHost()
  host.request = () => Promise.reject(new Error('NotAllowedError'))
  const refused = new ScreenWakeLock(host)
  refused.hold(true)
  await settle()
  refused.hold(false)
  await settle()
})
