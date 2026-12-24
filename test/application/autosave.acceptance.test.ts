import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { processChain } from '../../src/domain/dsp.ts'
import type { AudioFiles } from '../../src/application/ports.ts'
import { Session } from '../../src/application/session.ts'
import { Store, autosaver } from '../../src/application/store.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'

const fmt: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...n: number[]): Audio => ({ format: fmt, data: [new Float32Array(n)] })
const ch0 = (a: Audio) => Array.from(a.data[0])

/** Lets every promise already under way finish, so a save that was just flushed starts. */
const started = () => new Promise((resolve) => setImmediate(resolve))

/** Timers that run only when the test fires them. */
function handTimers() {
  const waiting = new Map<number, () => void>()
  let n = 0
  return {
    set: (fn: () => void) => {
      waiting.set(++n, fn)
      return n
    },
    clear: (handle: unknown) => void waiting.delete(handle as number),
    get size() {
      return waiting.size
    },
    fire() {
      const due = [...waiting.values()]
      waiting.clear()
      for (const fn of due) fn()
    },
  }
}

/** Holds each call until the test releases or fails it, one at a time. */
function gate() {
  let held: { resolve: () => void; reject: (e: Error) => void } | undefined
  const take = () => {
    assert.ok(held, 'no save is running')
    const running = held
    held = undefined
    return running
  }
  return {
    wait: () => new Promise<void>((resolve, reject) => void (held = { resolve, reject })),
    release: () => take().resolve(),
    fail: () => take().reject(new Error('quota')),
  }
}

/** An autosaver whose running save waits until it is released or failed. */
function heldSaver(saveDone?: (pending: boolean) => void) {
  const began: number[] = []
  const saved: number[] = []
  const timers = handTimers()
  const { wait, release, fail } = gate()
  const a: ReturnType<typeof autosaver<number>> = autosaver(
    async (v: number) => {
      began.push(v)
      await wait()
      saved.push(v)
    },
    500,
    timers,
    { saved: () => saveDone?.(a.pending) },
  )
  const edit = (v: number) => {
    a.schedule(v)
    return track(a.flush())
  }
  return { a, began, saved, timers, release, fail, edit }
}

/** How a promise has settled so far. Handles a rejection from the start. */
function track(p: Promise<unknown>) {
  const t = { state: 'waiting' }
  void p.then(
    () => (t.state = 'resolved'),
    (e: Error) => (t.state = `rejected: ${e.message}`),
  )
  return t
}

const states = (...t: { state: string }[]) => t.map((x) => x.state)

test('flushes made while a save runs share one waiting save of the latest value', async () => {
  const pendingAfterSave: boolean[] = []
  const { a, began, saved, release, edit } = heldSaver((pending) => pendingAfterSave.push(pending))
  assert.equal(a.pending, false)
  const first = edit(1)
  assert.equal(a.pending, true)
  await started()
  const rest = [2, 3, 4, 5].map(edit)
  release()
  await started()
  assert.deepEqual(began, [1, 5])
  assert.deepEqual(saved, [1])
  assert.equal(first.state, 'resolved')
  assert.deepEqual(states(...rest), ['waiting', 'waiting', 'waiting', 'waiting'])
  assert.equal(a.pending, true)
  release()
  await started()
  assert.deepEqual(saved, [1, 5])
  assert.deepEqual(states(...rest), ['resolved', 'resolved', 'resolved', 'resolved'])
  assert.deepEqual(pendingAfterSave, [true, false])
  assert.equal(a.pending, false)
})

test('the waiting save stores a value scheduled without a flush and leaves no timer', async () => {
  const { a, began, saved, timers, release, edit } = heldSaver()
  const first = edit(1)
  await started()
  const second = edit(2)
  a.schedule(3)
  release()
  await started()
  assert.deepEqual(began, [1, 3])
  assert.equal(timers.size, 0)
  release()
  await started()
  assert.deepEqual(states(first, second), ['resolved', 'resolved'])
  assert.deepEqual(began, [1, 3])
  assert.deepEqual(saved, [1, 3])
  assert.equal(a.pending, false)
})

test('a failed save rejects its own flush, and the waiting save still stores the latest value', async () => {
  const { a, began, saved, release, fail, edit } = heldSaver()
  const first = edit(1)
  await started()
  const rest = [edit(2), edit(3)]
  fail()
  await started()
  assert.deepEqual(began, [1, 3])
  assert.equal(first.state, 'rejected: quota')
  release()
  await started()
  assert.deepEqual(states(...rest), ['resolved', 'resolved'])
  assert.deepEqual(saved, [3])
  assert.equal(a.pending, false)
})

test('a failed waiting save rejects every flush it took, and the next flush saves the value', async () => {
  const { a, began, saved, release, fail, edit } = heldSaver()
  const first = edit(1)
  await started()
  const rest = [edit(2), edit(3)]
  release()
  await started()
  assert.deepEqual(began, [1, 3])
  assert.equal(first.state, 'resolved')
  fail()
  await started()
  assert.deepEqual(states(...rest), ['rejected: quota', 'rejected: quota'])
  assert.equal(a.pending, true)
  const retry = track(a.flush())
  await started()
  release()
  await started()
  assert.equal(retry.state, 'resolved')
  assert.deepEqual(began, [1, 3, 3])
  assert.deepEqual(saved, [1, 3])
  assert.equal(a.pending, false)
})

test('cancel drops the waiting save and settles its flushes, and a later value is saved', async () => {
  const { a, began, saved, release, edit } = heldSaver()
  const flushes = [edit(1)]
  await started()
  flushes.push(edit(2), edit(3))
  const cancelled = track(a.cancel())
  release()
  await started()
  assert.deepEqual(began, [1])
  assert.deepEqual(states(...flushes, cancelled), ['resolved', 'resolved', 'resolved', 'resolved'])
  assert.equal(a.pending, false)
  const next = edit(4)
  await started()
  release()
  await started()
  assert.equal(next.state, 'resolved')
  assert.deepEqual(saved, [1, 4])
})

test('an edit made while the waiting save runs gets a save of its own', async () => {
  const { a, began, saved, release, edit } = heldSaver()
  const flushes = [edit(1)]
  await started()
  flushes.push(edit(2), edit(3))
  release()
  await started()
  assert.deepEqual(began, [1, 3])
  flushes.push(edit(4))
  release()
  await started()
  release()
  await started()
  assert.deepEqual(saved, [1, 3, 4])
  assert.deepEqual(states(...flushes), ['resolved', 'resolved', 'resolved', 'resolved'])
  assert.equal(a.pending, false)
})

test('a timer that fires while a save waits adds no save', async () => {
  const { a, began, saved, timers, release, edit } = heldSaver()
  const first = edit(1)
  await started()
  const second = edit(2)
  a.schedule(3)
  timers.fire()
  release()
  await started()
  assert.deepEqual(began, [1, 3])
  release()
  await started()
  assert.deepEqual(states(first, second), ['resolved', 'resolved'])
  assert.deepEqual(began, [1, 3])
  assert.deepEqual(saved, [1, 3])
  assert.equal(a.pending, false)
})

/**
 * A session with file A open, its first save held and two more edits flushed behind it. The second save is held too,
 * and any after that runs straight through.
 */
async function heldSession() {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const files: AudioFiles = {
    decode: async () => mono(),
    download: () => {},
  }
  const session = new Session({
    store,
    files,
    runChain: (data, sampleRate, steps) => processChain(data, sampleRate, steps, async (samples) => samples),
    timers: handTimers(),
    clock: () => 0,
    defaultFormat: fmt,
  })
  const b = await session.create('B', mono(0.5))
  const a = await session.create('A', mono(0.1, 0.2, 0.3, 0.4))
  const { wait, release } = gate()
  const save = store.save.bind(store)
  let saves = 0
  store.save = async (rec) => {
    if (++saves <= 2) await wait()
    return save(rec)
  }
  const edit = () => {
    session.editor.select(0, 1)
    session.editor.delete()
    return track(session.flush())
  }
  const flushes = [edit()]
  await started()
  flushes.push(edit(), edit())
  const lastEdit = ch0(session.editor.audio)
  return { session, store, a, b, release, flushes, lastEdit, saves: () => saves }
}

test('deleteOpen starts no save for the edits waiting behind a running one', async () => {
  const { session, store, a, release, saves } = await heldSession()
  assert.equal(saves(), 1)
  const deleted = track(session.deleteOpen())
  await started()
  release()
  await started()
  assert.equal(saves(), 1)
  assert.equal(deleted.state, 'resolved')
  assert.equal(await store.get(a.id), undefined)
  assert.deepEqual(
    (await store.list()).map((f) => f.name),
    ['B'],
  )
})

test('open waits for the one save that stores the last edit', async () => {
  const { session, store, a, b, release, flushes, lastEdit, saves } = await heldSession()
  const opened = track(session.open(b.id))
  await started()
  assert.equal(opened.state, 'waiting')
  release()
  await started()
  assert.equal(opened.state, 'waiting')
  release()
  await started()
  assert.equal(saves(), 2)
  assert.equal(opened.state, 'resolved')
  assert.equal(session.openId, b.id)
  assert.deepEqual(states(...flushes), ['resolved', 'resolved', 'resolved'])
  assert.deepEqual(ch0((await store.get(a.id))!.audio), lastEdit)
  assert.equal(await session.open(a.id), true)
  assert.deepEqual(ch0(session.editor.audio), lastEdit)
})
