import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Multitrack } from '../../src/application/multitrack.ts'
import { createPendingWrites, type PendingWrites } from '../../src/application/pending-writes.ts'
import type { SessionFiles } from '../../src/application/ports.ts'
import { SessionDisk } from '../../src/application/session-files.ts'
import { Store } from '../../src/application/store.ts'
import type { Audio } from '../../src/domain/audio.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'

const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array([0.5, -0.5])] }
const empty: Audio = { format: audio.format, data: [new Float32Array(0)] }

const noop = () => {}

/** A promise the test settles itself. */
function deferred() {
  let resolve: () => void = noop
  let reject: (e: unknown) => void = noop
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Holds whoever calls `wait` until the test calls `release`. `reached` resolves once they are there. */
function gate() {
  const reached = deferred()
  const released = deferred()
  return {
    reached: reached.promise,
    release: released.resolve,
    wait() {
      reached.resolve()
      return released.promise
    },
  }
}

test('nothing is pending at first', () => {
  assert.equal(createPendingWrites().pending, false)
})

test('a tracked write is pending until it resolves, and its value comes back', async () => {
  const writes = createPendingWrites()
  const held = deferred()
  const tracked = writes.track(() => held.promise.then(() => 7))
  assert.equal(writes.pending, true)
  held.resolve()
  assert.equal(await tracked, 7)
  assert.equal(writes.pending, false)
})

test('a tracked write that rejects passes on its error and is no longer pending', async () => {
  const writes = createPendingWrites()
  const held = deferred()
  const error = new Error('disk full')
  const tracked = writes.track(() => held.promise)
  assert.equal(writes.pending, true)
  held.reject(error)
  await assert.rejects(tracked, (e) => e === error)
  assert.equal(writes.pending, false)
})

test('work that throws at once rejects and leaves nothing pending', async () => {
  const writes = createPendingWrites()
  const error = new Error('boom')
  const tracked = writes.track((): Promise<void> => {
    throw error
  })
  await assert.rejects(tracked, (e) => e === error)
  assert.equal(writes.pending, false)
})

test('with two writes, pending lasts until both are done', async () => {
  const writes = createPendingWrites()
  const first = deferred()
  const second = deferred()
  const a = writes.track(() => first.promise)
  const b = writes.track(() => second.promise)
  first.resolve()
  await a
  assert.equal(writes.pending, true)
  second.resolve()
  await b
  assert.equal(writes.pending, false)
})

function heldStore(writes: PendingWrites) {
  const backend = memoryBackend()
  const change = backend.change.bind(backend)
  const held = gate()
  let fail: Error | undefined
  backend.change = async (id, make) => {
    await held.wait()
    if (fail) throw fail
    return change(id, make)
  }
  const store = new Store(
    backend,
    () => 'id-1',
    () => 1,
    writes,
  )
  return { store, held, failWith: (e: Error) => void (fail = e) }
}

for (const [what, content] of [
  ['a file', audio],
  ['an empty file', empty],
] as const) {
  test(`creating ${what} is pending until storage has it`, async () => {
    const writes = createPendingWrites()
    const { store, held } = heldStore(writes)
    const created = store.create('Take 1', content)
    await held.reached
    assert.equal(writes.pending, true)
    held.release()
    await created
    assert.equal(writes.pending, false)
  })
}

test('a failed create passes on its error and leaves nothing pending', async () => {
  const writes = createPendingWrites()
  const { store, held, failWith } = heldStore(writes)
  const error = new Error('quota')
  failWith(error)
  const created = store.create('Take 1', audio)
  await held.reached
  assert.equal(writes.pending, true)
  held.release()
  await assert.rejects(created, (e) => e === error)
  assert.equal(writes.pending, false)
})

interface SessionOptions {
  folder?: boolean
  name?: string | null
  write?: (name: string) => Promise<void>
  sample?: () => void
}

/** A Save Session As of two waves, with `sample` run in every step before the writes. */
function sessionSave(writes: PendingWrites, o: SessionOptions = {}) {
  const sample = o.sample ?? (() => {})
  const multitrack = new Multitrack()
  multitrack.insert('f1', 'Take.wav', audio)
  multitrack.insert('f2', 'Other.wav', audio)
  const written: string[] = []
  const files: SessionFiles = {
    folders: true,
    pickSes: async () => null,
    openFolder: async () => {
      sample()
      return o.folder === false ? null : { name: 'Songs' }
    },
    list: async () => [],
    read: async () => new Uint8Array(),
    write: (_folder, name) => {
      written.push(name)
      return o.write?.(name) ?? Promise.resolve()
    },
    download: () => {},
  }
  const disk = new SessionDisk({
    files,
    multitrack,
    decode: async () => audio,
    encode: () => new Uint8Array([9]),
    askName: () => {
      sample()
      return o.name === undefined ? 'Mix' : o.name
    },
    confirmReplace: () => true,
    newId: () => 'id',
    addFile: async () => 'id',
    sesMaxBytes: 100,
    waveMaxBytes: 100,
    writes,
  })
  return { disk, written }
}

test('saving a session is pending from the first wave to the end of the .ses write', async () => {
  const writes = createPendingWrites()
  const ses = gate()
  const samples: boolean[] = []
  let watching = false
  let ticks = 0
  // Looks on every microtask, so a gap between two writes can't slip through.
  const watch = () => {
    if (!watching || ++ticks > 10_000) return
    samples.push(writes.pending)
    queueMicrotask(watch)
  }
  const { disk, written } = sessionSave(writes, {
    write: (name) => {
      samples.push(writes.pending)
      if (name.endsWith('.ses')) {
        watching = false
        return ses.wait()
      }
      if (!watching) {
        watching = true
        queueMicrotask(watch)
      }
      return Promise.resolve()
    },
  })
  const saved = disk.save()
  await ses.reached
  assert.equal(written.length, 3)
  assert.ok(samples.length > 3)
  assert.equal(samples.indexOf(false), -1)
  assert.equal(writes.pending, true)
  ses.release()
  await saved
  assert.equal(writes.pending, false)
})

test('a failed wave write leaves nothing pending', async () => {
  const writes = createPendingWrites()
  const samples: boolean[] = []
  const { disk, written } = sessionSave(writes, {
    write: async () => {
      samples.push(writes.pending)
      throw new Error('disk full')
    },
  })
  await assert.rejects(disk.save(), /disk full/)
  assert.equal(written.length, 1)
  assert.deepEqual(samples, [true])
  assert.equal(writes.pending, false)
})

for (const [what, cancel] of [
  ['the folder pick', { folder: false }],
  ['the name', { name: null }],
] as const) {
  test(`cancelling ${what} of a session save never makes anything pending`, async () => {
    const writes = createPendingWrites()
    const samples: boolean[] = []
    const { disk, written } = sessionSave(writes, { ...cancel, sample: () => void samples.push(writes.pending) })
    assert.deepEqual(await disk.save(), { kind: 'cancelled' })
    samples.push(writes.pending)
    assert.ok(samples.length > 1)
    assert.equal(samples.indexOf(true), -1)
    assert.equal(written.length, 0)
  })
}
