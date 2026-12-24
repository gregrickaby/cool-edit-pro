import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DiskSaver } from '../../../src/application/disk-save.ts'
import { Session } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { Audio, SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import type { CloseChoice } from '../../../src/presentation/edit-view/close-prompt.ts'
import { createFileCommands } from '../../../src/presentation/edit-view/file-commands.ts'

const format: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format, data: [new Float32Array(samples)] })
const refusal = 'Stop recording before closing files.'

/** File commands over a real session and disk saver, with two files. `onAsk` runs while the close prompt is up. */
async function setup(choice: CloseChoice, onAsk: (session: Session) => void = () => {}) {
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
    defaultFormat: format,
  })
  const disk = new DiskSaver(
    {
      pick: async () => null,
      write: async () => {},
      saveAs: async (name) => ({ kind: 'disk', file: { name } }),
      canSaveToFolder: false,
      saveToFolder: async () => null,
    },
    session,
    1024,
  )
  const seen = { forgot: [] as string[], stopped: 0, rendered: 0, status: [] as string[] }
  const forget = disk.forget.bind(disk)
  disk.forget = (id) => {
    seen.forgot.push(id)
    forget(id)
  }
  const commands = createFileCommands({
    session,
    diskSaver: disk,
    stopPlayback: () => void seen.stopped++,
    fileOpened: () => {},
    render: () => void seen.rendered++,
    setStatus: (text) => void seen.status.push(text),
    confirm: () => true,
    askBeforeClose: async () => {
      onAsk(session)
      return choice
    },
  })
  const first = await session.create('One', mono(0.25))
  const second = await session.create('Two', mono(0.5))
  return { session, store, disk, commands, seen, ids: [first.id, second.id] }
}

async function fileNames(store: Store) {
  return (await store.list()).map((f) => f.name).toSorted()
}

test('closing files removes nothing when an insert take starts behind the prompt', async () => {
  const t = await setup('discard', (session) => session.startTake('insert'))

  await t.commands.closeFiles(t.ids)

  assert.deepEqual(
    {
      files: await fileNames(t.store),
      forgot: t.seen.forgot,
      stopped: t.seen.stopped,
      status: t.seen.status.at(-1),
    },
    { files: ['One', 'Two'], forgot: [], stopped: 0, status: refusal },
  )
})

test('closing files removes nothing when an insert take starts while they save', async () => {
  const t = await setup('save')
  const saveMany = t.disk.saveMany.bind(t.disk)
  t.disk.saveMany = async (ids) => {
    const result = await saveMany(ids)
    t.session.startTake('insert')
    return result
  }

  await t.commands.closeFiles(t.ids)

  assert.deepEqual(
    { files: await fileNames(t.store), forgot: t.seen.forgot, status: t.seen.status.at(-1) },
    { files: ['One', 'Two'], forgot: [], status: refusal },
  )
})

test('close redraws and passes the error on when the file cannot be removed', async () => {
  const t = await setup('discard')
  const error = new Error('remove failed')
  t.store.remove = async () => {
    throw error
  }
  t.seen.rendered = 0

  await assert.rejects(t.commands.closeOpen(), (e) => e === error)
  assert.equal(t.seen.rendered, 1)
})
