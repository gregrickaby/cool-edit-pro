import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { Session } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { Audio, SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'

const format: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format, data: [new Float32Array(samples)] })

/** A multitrack with one block over a real session, where `afterCreate` runs before `session.create` returns. */
async function mixing(afterCreate: (session: Session) => Promise<unknown> = async () => {}) {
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
  const other = await session.create('Other', mono(-0.125))
  const source = await session.create('Intro', mono(0.25, 0.5))
  const multitrack = new Multitrack()
  assert.ok(multitrack.insert(source.id, source.name, mono(0.25, 0.5)))

  const create = session.create.bind(session)
  session.create = async (name, audio) => {
    const file = await create(name, audio)
    await afterCreate(session)
    return file
  }

  const seen = { fileOpened: 0, shown: [] as boolean[], status: [] as string[] }
  const actions = createMultitrackActions({
    multitrack,
    session,
    transport: { recording: false, arming: false },
    stopPlayback: () => {},
    renderTrackFx: async () => {},
    runMix: async () => mono(0.25, 0.5),
    busy: <T>(work: () => Promise<T>) => work(),
    openProcessing: () => ({ progress: () => {}, close: () => {} }),
    render: () => {},
    updateButtons: () => {},
    fileOpened: () => void seen.fileOpened++,
    showMultitrack: (on: boolean) => void seen.shown.push(on),
    setStatus: (text: string) => void seen.status.push(text),
  } as unknown as MultitrackActionsDeps)
  return { session, actions, seen, otherId: other.id }
}

test('a mixdown leaves a file opened meanwhile on screen and says it is in the Files tab', async () => {
  let otherId = ''
  const t = await mixing((session) => session.open(otherId))
  otherId = t.otherId

  await t.actions.mixDownToFile({})

  assert.equal(t.session.openId, t.otherId)
  assert.equal(t.seen.fileOpened, 0)
  assert.deepEqual(t.seen.shown, [])
  const last = t.seen.status.at(-1) ?? ''
  assert.ok(last.includes('Added “Mixdown” to the Files tab.'), last)
})

test('a mixdown that stays open is shown in the Edit View', async () => {
  const t = await mixing()

  await t.actions.mixDownToFile({})

  assert.equal(t.seen.fileOpened, 1)
  assert.deepEqual(t.seen.shown, [false])
  const last = t.seen.status.at(-1) ?? ''
  assert.ok(last.startsWith('Created “Mixdown”.'), last)
})
