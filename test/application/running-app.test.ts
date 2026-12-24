import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runningApp, scriptsBusy, Work, type RunningAppDeps } from '../../src/application/running-app.ts'

const deps = (changes: Partial<RunningAppDeps> = {}): RunningAppDeps => ({
  recording: () => false,
  busy: () => false,
  savers: [],
  ...changes,
})

const yes = () => true
const noop = () => {}
const saver = (waiting: boolean) => ({ pending: () => waiting, flush: async () => {} })

test('the app says why it can’t move, a take first', () => {
  assert.equal(runningApp(deps()).refusal(), null)
  assert.equal(runningApp(deps({ busy: yes })).refusal(), 'busy')
  assert.equal(runningApp(deps({ busy: yes, recording: yes })).refusal(), 'recording')
})

test('a script playing, being recorded or not yet added to a collection is busy', () => {
  const idle = { playing: false, pending: null }
  assert.equal(scriptsBusy({ active: false }, idle), false)
  assert.equal(scriptsBusy({ active: false }, { ...idle, playing: true }), true)
  assert.equal(scriptsBusy({ active: true }, idle), true)
  assert.equal(scriptsBusy({ active: false }, { ...idle, pending: {} }), true)
})

test('anything a saver has waiting is pending', () => {
  assert.equal(runningApp(deps({ savers: [saver(false), saver(false)] })).pending(), false)
  assert.equal(runningApp(deps({ savers: [saver(false), saver(true)] })).pending(), true)
})

test('a failed save rejects only after the other saves finish', async () => {
  let finish: () => void = noop
  const events: string[] = []
  const app = runningApp(
    deps({
      savers: [
        { pending: () => true, flush: () => Promise.reject(new Error('full')) },
        { pending: () => true, flush: () => new Promise<void>((resolve) => (finish = resolve)) },
      ],
    }),
  )
  const flushed = app.flush().catch((e: unknown) => void events.push((e as Error).message))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(events, [])
  finish()
  await flushed
  assert.deepEqual(events, ['full'])
})

test('tracked commands count as running until they settle', async () => {
  const work = new Work()
  let fail: (e: Error) => void = noop
  const commands = work.trackAll({
    save: () => new Promise<void>((_, reject) => (fail = reject)),
    twice: (n: number) => n * 2,
  })
  assert.equal(commands.twice(2), 4)
  assert.equal(work.running, false)
  const saving = commands.save()
  assert.equal(work.running, true)
  fail(new Error('no'))
  await assert.rejects(saving, { message: 'no' })
  assert.equal(work.running, false)
})

test('run counts its work before it starts and until it settles', async () => {
  const work = new Work()
  const seen: boolean[] = []
  let finish: (n: number) => void = noop
  const running = work.run(() => {
    seen.push(work.running)
    return new Promise<number>((resolve) => (finish = resolve))
  })
  assert.deepEqual(seen, [true])
  assert.equal(work.running, true)
  finish(7)
  assert.equal(await running, 7)
  assert.equal(work.running, false)
  const error = new Error('no')
  await assert.rejects(
    work.run((): Promise<void> => {
      throw error
    }),
    (e) => e === error,
  )
  assert.equal(work.running, false)
})
