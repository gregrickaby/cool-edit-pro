import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { Session } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { Audio, Channels, SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'

const format: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format, data: [new Float32Array(samples)] })
const takeChannels = (...samples: number[]): Channels => [new Float32Array(samples)]

/** A real session with file `A` open, an edit waiting, and saves failing, plus a multitrack with one armed track or none. */
async function unsavedTracks(armed: boolean) {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `file-${++n}`,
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
  const { id } = await session.create('A', mono(1, 2, 3))
  session.editor.select(0, 1)
  session.editor.delete()
  state.full = true
  const multitrack = new Multitrack()
  multitrack.session.tracks[0].armed = armed
  return { session, multitrack, aId: id }
}

function actionsFor(session: Session, multitrack: Multitrack, status: string[]) {
  return createMultitrackActions({
    multitrack,
    session,
    editAudio: () => session.editor.audio,
    fileOpened: () => {},
    render: () => {},
    updateButtons: () => {},
    updateTrackControls: () => {},
    scheduleSave: () => {},
    setStatus: (text: string) => void status.push(text),
  } as unknown as MultitrackActionsDeps)
}

test('a take recorded while the open file cannot be saved goes on the armed track by its own id', async () => {
  const { session, multitrack, aId } = await unsavedTracks(true)
  const status: string[] = []
  const actions = actionsFor(session, multitrack, status)
  const chunk = takeChannels(0.25, 0.5)

  const result = await actions.recordedIntoTracks([chunk])
  const take = session.files.find((f) => f.name === 'Take 1')
  assert.ok(take)
  assert.deepEqual(result, {
    kind: 'stored',
    name: 'Take 1',
    id: take.id,
    audio: { format, data: chunk },
    reason: '“A” isn’t saved.',
  })
  assert.equal(multitrack.session.tracks.flatMap((t) => t.blocks).length, 1)
  const [placed] = multitrack.session.tracks[0].blocks
  assert.ok(placed)
  assert.equal(placed.source, take.id)
  assert.notEqual(placed.source, aId)
  assert.deepEqual(multitrack.sourceChannels(placed.source), chunk)
  assert.equal(session.openId, aId)
  const last = status.at(-1) ?? ''
  assert.ok(last.includes('“A” isn’t saved.'), last)
  assert.ok(last.includes(take.name), last)
})

test('a take recorded with no armed track while the open file cannot be saved is only listed', async () => {
  const { session, multitrack, aId } = await unsavedTracks(false)
  const status: string[] = []
  const actions = actionsFor(session, multitrack, status)
  const chunk = takeChannels(0.25, 0.5)

  const result = await actions.recordedIntoTracks([chunk])
  const take = session.files.find((f) => f.name === 'Take 1')
  assert.ok(take)
  assert.deepEqual(result, {
    kind: 'stored',
    name: 'Take 1',
    id: take.id,
    audio: { format, data: chunk },
    reason: '“A” isn’t saved.',
  })
  assert.equal(multitrack.session.tracks.flatMap((t) => t.blocks).length, 0)
  assert.ok(session.files.some((f) => f.id === take.id && f.name === take.name))
  assert.equal(session.openId, aId)
  const last = status.at(-1) ?? ''
  assert.ok(last.includes('“A” isn’t saved.'), last)
  assert.ok(last.includes(take.name), last)
})
