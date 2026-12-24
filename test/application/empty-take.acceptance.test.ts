import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Session, type TakeMode } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import { TakeSaver } from '../../src/application/take-recovery.ts'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { memoryBackend, memoryTakeBackend } from '../../src/infrastructure/store.ts'
import { memoryTakeLocks } from '../../src/infrastructure/take-locks.ts'

const fmt: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format: fmt, data: [new Float32Array(samples)] })
const modes: readonly TakeMode[] = ['new', 'insert', 'tracks']

/** A store whose saves fail while `state.full` is set, a session on it, and a way to record a take with no blocks. */
function setup() {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const state = { full: false }
  const save = store.save.bind(store)
  store.save = async (rec) => {
    if (state.full) throw new DOMException('full', 'QuotaExceededError')
    return save(rec)
  }
  const session = new Session({
    store,
    files: { decode: async () => mono(), download: () => {} },
    runChain: async (data) => [...data],
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  const takes = memoryTakeBackend()
  const saver = new TakeSaver({
    takes,
    locks: memoryTakeLocks(),
    newId: () => 'take-1',
    now: () => 1000,
    onError: () => {},
  })
  const recordNothing = (mode: TakeMode) => {
    session.startTake(mode)
    saver.begin(fmt)
    return saver.settle(() => session.storeTake(() => session.finishRecording([], mode)))
  }
  /** Opens file `A` and leaves a delete of its first sample waiting to be saved. */
  const openEdited = async () => {
    const { id } = await session.create('A', mono(1, 2, 3))
    session.editor.select(0, 1)
    session.editor.delete()
    return id
  }
  return { session, store, state, takes, recordNothing, openEdited }
}

for (const mode of modes) {
  test(`an empty ${mode} take succeeds while the open file can't be saved, and the edit saves later`, async () => {
    const s = setup()
    const id = await s.openEdited()
    s.state.full = true

    assert.deepEqual(await s.recordNothing(mode), { kind: 'empty' })
    assert.deepEqual(
      (await s.store.list()).map((f) => f.id),
      [id],
    )
    assert.deepEqual(await s.takes.list(), [])

    s.state.full = false
    await s.session.flush()
    assert.deepEqual((await s.store.get(id))?.audio, mono(2, 3))
  })

  test(`an empty ${mode} take succeeds when the open file was deleted from the store`, async () => {
    const s = setup()
    const id = await s.openEdited()
    await s.store.remove(id)

    assert.deepEqual(await s.recordNothing(mode), { kind: 'empty' })
  })

  test(`an empty ${mode} take succeeds with no file open and stores nothing`, async () => {
    const s = setup()

    assert.deepEqual(await s.recordNothing(mode), { kind: 'empty' })
    assert.deepEqual(await s.store.list(), [])
  })
}
