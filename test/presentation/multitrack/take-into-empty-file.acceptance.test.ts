import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { Session } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { Channels, SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'

const format: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const stereo: SampleFormat = { sampleRate: 48000, bits: 32, channels: 2 }
const narrow: SampleFormat = { sampleRate: 22050, bits: 32, channels: 1 }
const monoTake = (): Channels => [new Float32Array([0.25, 0.5, 0.75])]
const stereoTake = (): Channels => [new Float32Array([0.25, 0.5]), new Float32Array([-0.25, -0.5])]

/** A real session with an empty file in `emptyFormat` open, and a multitrack with one armed track or none. */
async function emptyFileOpen(defaultFormat: SampleFormat, emptyFormat: SampleFormat, armed = true) {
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
    defaultFormat,
  })
  const { id: emptyId } = await session.newFile(emptyFormat)
  const multitrack = new Multitrack()
  multitrack.session.tracks[0].armed = armed
  const status: string[] = []
  const actions = createMultitrackActions({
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
  return { session, store, multitrack, actions, status, emptyId }
}

async function emptyFileLength(t: Awaited<ReturnType<typeof emptyFileOpen>>) {
  await t.session.flush()
  return (await t.store.get(t.emptyId))?.audio.data[0].length
}

test('a take recorded into tracks with an empty file open is its own file on the armed track', async () => {
  const t = await emptyFileOpen(format, format)

  const result = await t.actions.recordedIntoTracks([monoTake()])

  assert.equal(result.kind, 'created')
  assert.ok(result.kind === 'created')
  assert.notEqual(result.id, t.emptyId)
  assert.equal((await t.store.list()).length, 2)
  assert.deepEqual((await t.store.get(result.id))?.audio.data, monoTake())
  assert.deepEqual(
    t.multitrack.session.tracks[0].blocks.map((b) => b.source),
    [result.id],
  )
  assert.equal(await emptyFileLength(t), 0)
})

test('a multitrack take records in the default format, not the empty file’s', async () => {
  const t = await emptyFileOpen(stereo, narrow)

  assert.deepEqual(t.session.recordFormat('tracks'), stereo)

  const result = await t.actions.recordedIntoTracks([stereoTake()])
  assert.ok(result.kind === 'created', result.kind)
  assert.deepEqual((await t.store.get(result.id))?.audio.format, stereo)
})

test('a started multitrack take is not an insert take and keeps its format', async () => {
  const t = await emptyFileOpen(stereo, narrow)

  t.session.startTake('tracks')
  assert.equal(t.session.recordingTake, false)

  t.session.setDefaultFormat({ ...stereo, sampleRate: 44100 })
  const result = await t.actions.recordedIntoTracks([stereoTake()])
  assert.ok(result.kind === 'created', result.kind)
  assert.deepEqual((await t.store.get(result.id))?.audio.format, stereo)
})

test('with no armed track the take is still its own file and the empty file stays empty', async () => {
  const t = await emptyFileOpen(format, format, false)

  const result = await t.actions.recordedIntoTracks([monoTake()])

  assert.equal(result.kind, 'created')
  assert.ok(result.kind === 'created')
  assert.notEqual(result.id, t.emptyId)
  assert.deepEqual((await t.store.get(result.id))?.audio.data, monoTake())
  assert.equal(await emptyFileLength(t), 0)
  const last = t.status.at(-1) ?? ''
  assert.ok(last.includes(result.name), last)
  assert.ok(last.includes('No track is armed'), last)
})
