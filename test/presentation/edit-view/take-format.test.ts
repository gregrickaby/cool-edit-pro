import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Session, type RecordResult } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import { audio, settle, transport, worklets } from './transport-fakes.ts'

const stereo: SampleFormat = { sampleRate: 48000, bits: 32, channels: 2 }
const mono: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }

test('a new take keeps the channels fixed at Record when the mode and mic change during the wait', async () => {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `file-${++n}`,
    () => n,
  )
  const session = new Session({
    store,
    files: {
      decode: async () => {
        throw new Error('unused')
      },
      download: () => {},
    },
    runChain: async (data) => data.map((c) => c.slice()),
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: stereo,
  })
  await session.create('A', { format: mono, data: [new Float32Array(100)] })

  let result: RecordResult | undefined
  const t = transport({
    editor: session.editor,
    recordFormat: (mode) => session.recordFormat(mode),
    live: {
      arm: (mode) => session.startTake(mode),
      disarm: () => session.endTake(),
      start: () => {},
      push: () => {},
      end: () => session.endTake(),
    },
    recorded: async (chunks, mode) => {
      result = await session.finishRecording(chunks, mode)
    },
  })
  t.setRecordMode('new')
  t.toggleRecord()
  await settle()
  audio.release()
  await settle()
  t.setDevice('b')
  t.setRecordMode('insert')
  audio.reject(new Error('The first mic is busy.'))
  await settle()
  audio.grant()
  await settle()

  const node = worklets.nodes.at(-1)
  assert.ok(node)
  // The worklet sends one array per channel the mic was opened with.
  const channels = audio.askedChannels.at(-1) ?? 0
  node.send({ peaks: [0.5], samples: Array.from({ length: channels }, () => new Float32Array(10).fill(0.5)) })
  worklets.onStop = (stopping, id) => stopping.send({ stopped: id })
  t.stop()
  await settle()

  assert.ok(result?.kind === 'created')
  assert.equal(result.audio.data.length, result.audio.format.channels)
  const stored = await store.get(result.id)
  assert.ok(stored)
  assert.equal(stored.audio.data.length, stored.audio.format.channels)
})
