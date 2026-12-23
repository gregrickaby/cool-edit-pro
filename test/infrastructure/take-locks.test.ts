import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memoryTakeLocks, webTakeLocks } from '../../src/infrastructure/take-locks.ts'

/** Just `request` with `ifAvailable`: the lock is held until the callback's promise settles. */
function fakeLockManager() {
  const held = new Set<string>()
  const request = async (name: string, options: LockOptions, run: (lock: Lock | null) => unknown) => {
    assert.equal(options.ifAvailable, true)
    if (held.has(name)) return run(null)
    held.add(name)
    try {
      return await run({ name, mode: 'exclusive' })
    } finally {
      held.delete(name)
    }
  }
  return { held, locks: { request } as unknown as LockManager }
}

const released = () => new Promise((r) => setImmediate(r))

test('a web lock is held under a prefixed name until released', async () => {
  const { held, locks } = fakeLockManager()
  const takes = webTakeLocks(locks)
  const release = await takes.hold('a')
  assert.ok(release)
  assert.deepEqual([...held], ['cool-edit-pro-take:a'])
  assert.equal(await takes.hold('a'), null)
  release()
  release()
  await released()
  assert.deepEqual([...held], [])
  assert.ok(await takes.hold('a'))
})

test('without a lock manager no lock can be held', async () => {
  assert.equal(await webTakeLocks(undefined).hold('a'), null)
})

test('a rejected request rejects hold', async () => {
  const locks = { request: () => Promise.reject(new Error('denied')) } as unknown as LockManager
  await assert.rejects(webTakeLocks(locks).hold('a'), /denied/)
})

test('releasing a memory lock twice does not free the next holder', async () => {
  const takes = memoryTakeLocks()
  const first = await takes.hold('a')
  assert.ok(first)
  assert.equal(await takes.hold('a'), null)
  first()
  assert.ok(await takes.hold('a'))
  first()
  assert.equal(await takes.hold('a'), null)
})
