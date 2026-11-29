import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBusy } from '../../src/presentation/busy.ts'

function fakeRoot() {
  const log: boolean[] = []
  return {
    log,
    root: { classList: { toggle: (name: string, on: boolean) => (assert.equal(name, 'busy'), log.push(on)) } },
  }
}

test('shows the busy cursor and lets it paint before the work starts', async () => {
  const { log, root } = fakeRoot()
  const order: string[] = []
  const busy = createBusy(root, async () => void order.push(`paint ${log.join()}`))
  const out = await busy(async () => (order.push('work'), 7))
  assert.equal(out, 7)
  assert.deepEqual(order, ['paint true', 'work'])
  assert.deepEqual(log, [true, false])
})

test('clears the busy cursor when the work fails', async () => {
  const { log, root } = fakeRoot()
  const busy = createBusy(root, async () => {})
  await assert.rejects(
    busy(async () => {
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.deepEqual(log, [true, false])
})

test('keeps the busy cursor until overlapping work has all finished', async () => {
  const { log, root } = fakeRoot()
  const busy = createBusy(root, async () => {})
  const done: Array<() => void> = []
  const first = busy(() => new Promise<void>((r) => done.push(r)))
  await busy(async () => {})
  assert.deepEqual(log, [true])
  await Promise.resolve()
  done[0]()
  await first
  assert.deepEqual(log, [true, false])
})
