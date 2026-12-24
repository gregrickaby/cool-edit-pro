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
const named = mono(0.25, 0.5, 0.75)
const other = mono(-0.125, -0.375)

/** File commands over a real session and disk saver. `onAsk` runs while the close prompt is up. */
function setup(choice: CloseChoice, onAsk: (session: Session) => Promise<unknown> = async () => {}) {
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
  const written: Float32Array[][] = []
  const keep = (audio: Audio) => void written.push(audio.data.map((c) => c.slice()))
  const disk = new DiskSaver(
    {
      pick: async () => null,
      write: async (_file, audio) => keep(audio),
      saveAs: async (name, audio) => {
        keep(audio)
        return { kind: 'disk', file: { name } }
      },
      canSaveToFolder: false,
      saveToFolder: async () => null,
    },
    session,
    1024,
  )
  const commands = createFileCommands({
    session,
    diskSaver: disk,
    stopPlayback: () => {},
    fileOpened: () => {},
    render: () => {},
    setStatus: () => {},
    confirm: () => true,
    askBeforeClose: async () => {
      await onAsk(session)
      return choice
    },
  })
  return { session, store, commands, written }
}

/** Closes the open file while another one, "Take", opens during the prompt. */
async function closeWhileAnotherOpens(choice: CloseChoice) {
  const t = setup(choice, (session) => session.create('Take', other))
  const first = await t.session.create('Named', named)
  await t.commands.closeOpen()
  return { ...t, first }
}

async function assertOnlyNamedRemoved({ session, store, first }: Awaited<ReturnType<typeof closeWhileAnotherOpens>>) {
  const files = await store.list()
  assert.deepEqual(
    files.map((f) => f.name),
    ['Take'],
  )
  assert.equal(await store.get(first.id), undefined)
  assert.deepEqual((await store.get(files[0].id))?.audio.data, other.data)
  assert.deepEqual(
    session.files.map((f) => f.name),
    ['Take'],
  )
  assert.equal(session.openId, files[0].id)
  assert.deepEqual(session.editor.audio.data, other.data)
}

test('No closes only the file the prompt named when another file opens meanwhile', async () => {
  const t = await closeWhileAnotherOpens('discard')
  await assertOnlyNamedRemoved(t)
  assert.deepEqual(t.written, [])
})

test('Yes saves and closes the file the prompt named when another file opens meanwhile', async () => {
  const t = await closeWhileAnotherOpens('save')
  assert.deepEqual(t.written, [named.data])
  await assertOnlyNamedRemoved(t)
})

test('No removes the open file and opens the next one', async () => {
  const t = setup('discard')
  const next = await t.session.create('Other', other)
  const first = await t.session.create('Named', named)
  await t.commands.closeOpen()
  assert.equal(await t.store.get(first.id), undefined)
  assert.deepEqual(
    t.session.files.map((f) => f.id),
    [next.id],
  )
  assert.equal(t.session.openId, next.id)
  assert.deepEqual(t.session.editor.audio.data, other.data)
  assert.deepEqual(t.written, [])
})
