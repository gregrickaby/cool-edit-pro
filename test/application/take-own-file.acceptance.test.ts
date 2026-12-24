import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import { TakeSaver } from '../../src/application/take-recovery.ts'
import type { Audio, Channels, SampleFormat } from '../../src/domain/audio.ts'
import { memoryBackend, memoryTakeBackend } from '../../src/infrastructure/store.ts'
import { memoryTakeLocks } from '../../src/infrastructure/take-locks.ts'

const fmt: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format: fmt, data: [new Float32Array(samples)] })
const block = (...samples: number[]): Channels => [new Float32Array(samples)]

/**
 * Records a take into the open file `A`. After the recording finishes and before `storeTake` goes on, `B` opens, which
 * stores A's edit, and the file `doomed` is deleted straight from the store.
 */
async function takeWhileAnotherOpens(doomed: 'A' | 'B') {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const session = new Session({
    store,
    files: { decode: async () => mono(), download: () => {} },
    runChain: async (data) => [...data],
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  const b = await session.create('B', mono(0.125))
  const a = await session.create('A', mono(1, 2, 3))

  const takes = memoryTakeBackend()
  const saver = new TakeSaver({
    takes,
    locks: memoryTakeLocks(),
    newId: () => 'take-1',
    now: () => 1000,
    onError: () => {},
  })
  session.startTake('insert')
  saver.begin(fmt)
  const chunk = block(0.25, 0.5)
  saver.push(chunk)
  const settled = saver.settle(() =>
    session.storeTake(async () => {
      const result = await session.finishRecording([chunk], 'insert')
      assert.equal(await session.open(b.id), true)
      await store.remove(doomed === 'A' ? a.id : b.id)
      return result
    }),
  )
  return { session, store, takes, settled, aId: a.id, bId: b.id }
}

test('a take stored in its own file succeeds when another file opens and is deleted meanwhile', async () => {
  const t = await takeWhileAnotherOpens('B')

  const result = await t.settled
  assert.equal(result.kind, 'inserted')
  assert.equal(t.session.openId, t.bId)
  assert.equal(await t.store.has(t.bId), false)
  assert.deepEqual((await t.store.get(t.aId))?.audio, mono(0.25, 0.5, 1, 2, 3))
  assert.deepEqual(await t.takes.list(), [])
  assert.deepEqual(await t.takes.chunks('take-1'), [])
})

test('a take whose own file is deleted while another file is open rejects', async () => {
  const t = await takeWhileAnotherOpens('A')

  await assert.rejects(t.settled, /deleted/)
  assert.equal(t.session.openId, t.bId)
  assert.equal(await t.store.has(t.aId), false)
  assert.equal((await t.takes.list()).length, 1)
})
