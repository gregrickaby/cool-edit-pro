import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abortable } from '../../src/application/ports.ts'
import { broadcastTabChannel, webTabLock } from '../../src/infrastructure/tab-lock.ts'

/** A `LockManager` whose one request the test grants or rejects. */
function fakeLocks() {
  const seen: { name: string; signal: AbortSignal; grant: () => unknown; reject: (e: unknown) => void }[] = []
  const locks = {
    request: (name: string, options: LockOptions, callback: () => unknown) =>
      new Promise((resolve, reject) => {
        const signal = options.signal as AbortSignal
        signal.addEventListener('abort', () => reject(signal.reason))
        seen.push({
          name,
          signal,
          grant: () => {
            const held = callback()
            resolve(held)
            return held
          },
          reject,
        })
      }),
  }
  return { locks: locks as unknown as LockManager, seen }
}

test('without Web Locks there is no tab lock', () => {
  assert.equal(webTabLock(undefined), undefined)
})

test('a granted lock resolves true and is never let go', async () => {
  const { locks, seen } = fakeLocks()
  const taken = webTabLock(locks)!.take(abortable().signal)
  const held = seen[0].grant()
  assert.equal(await taken, true)
  assert.equal(seen[0].name, 'cool-edit-pro-tab')
  const settled = await Promise.race([
    Promise.resolve(held).then(() => true),
    new Promise((resolve) => setImmediate(() => resolve(false))),
  ])
  assert.equal(settled, false)
})

test('an abort resolves false, also one made before the request', async () => {
  const { locks, seen } = fakeLocks()
  const abort = abortable()
  const taken = webTabLock(locks)!.take(abort.signal)
  abort.abort()
  assert.equal(await taken, false)

  const early = abortable()
  early.abort()
  assert.equal(await webTabLock(locks)!.take(early.signal), false)
  assert.equal(seen.length, 1)
})

test('any other failure of the request rejects', async () => {
  const { locks, seen } = fakeLocks()
  const taken = webTabLock(locks)!.take(abortable().signal)
  seen[0].reject(new DOMException('no', 'SecurityError'))
  await assert.rejects(taken, { name: 'SecurityError' })
})

test('the channel posts to and hears from its named BroadcastChannel', () => {
  const posted: unknown[] = []
  let name = ''
  const fake: Pick<BroadcastChannel, 'postMessage' | 'onmessage'> = {
    postMessage: (message) => void posted.push(message),
    onmessage: null,
  }
  const channel = broadcastTabChannel((n) => {
    name = n
    return fake
  })
  const heard: unknown[] = []
  channel.onMessage((message) => void heard.push(message))
  channel.post('out')
  fake.onmessage?.call({} as BroadcastChannel, { data: 'in' } as MessageEvent)
  assert.equal(name, 'cool-edit-pro-tabs')
  assert.deepEqual(posted, ['out'])
  assert.deepEqual(heard, ['in'])
})
