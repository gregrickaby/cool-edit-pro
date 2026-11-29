import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMeasuring } from '../../../src/presentation/dialogs/measure.ts'

const fakeRoot = (log: string[]) => ({
  classList: { toggle: (name: string, on: boolean) => log.push(`${name}:${on}`) },
})

test('sets busy, waits for the paint, runs the work, then clears busy', async () => {
  const log: string[] = []
  const measure = createMeasuring(fakeRoot(log), async () => {
    log.push('paint')
  })
  await measure(() => log.push('work'), assert.fail)
  assert.deepEqual(log, ['busy:true', 'paint', 'work', 'busy:false'])
})

test('the work does not run before the paint resolves', async () => {
  const log: string[] = []
  let painted!: () => void
  const measure = createMeasuring(fakeRoot(log), () => new Promise((r) => (painted = r)))
  const done = measure(() => log.push('work'), assert.fail)
  await Promise.resolve()
  assert.deepEqual(log, ['busy:true'])
  painted()
  await done
  assert.deepEqual(log, ['busy:true', 'work', 'busy:false'])
})

test('a throw in the work is reported, not rejected, and busy is cleared', async () => {
  const log: string[] = []
  const measure = createMeasuring(fakeRoot(log), async () => {})
  const failed: string[] = []
  await measure(
    () => {
      throw new Error('boom')
    },
    (message) => failed.push(message),
  )
  assert.deepEqual(failed, ['boom'])
  assert.deepEqual(log, ['busy:true', 'busy:false'])
})
