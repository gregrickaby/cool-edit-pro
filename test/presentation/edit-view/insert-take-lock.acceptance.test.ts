import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Session, type RecordMode, type RecordResult } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { Audio, SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import { audio, ready, settle, transport, worklets } from './transport-fakes.ts'

const formatA: SampleFormat = { sampleRate: 22050, bits: 32, channels: 1 }
const formatB: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const lengthA = 22050
const lengthB = 100
const takeSamples = 22050

const filled = (format: SampleFormat, length: number, value: number): Audio => ({
  format,
  data: [new Float32Array(length).fill(value)],
})

/** The samples as `[value, count]` runs. */
function runs(samples: Float32Array): [number, number][] {
  const out: [number, number][] = []
  for (const v of samples) {
    const last = out.at(-1)
    if (last && last[0] === v) last[1]++
    else out.push([v, 1])
  }
  return out
}

async function grant() {
  audio.grant()
  await settle()
}

const noop = () => {}

function deferred() {
  let resolve: () => void = noop
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

/** A transport over a real session in insert mode, with file A (22050 Hz) open and file B (48000 Hz) stored. */
async function setup(samplesInA = lengthA) {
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
    defaultFormat: formatB,
  })
  const a = (await session.create('A', filled(formatA, samplesInA, 0.25))).id
  const b = (await session.create('B', filled(formatB, lengthB, 0.75))).id
  await session.open(a)

  const status: string[] = []
  let result: RecordResult | undefined
  const ended = deferred()
  const live = {
    arm: (mode: RecordMode) => session.startTake(mode),
    disarm: () => session.endTake(),
    start: () => {},
    push: () => {},
    end: () => {
      session.endTake()
      ended.resolve()
    },
  }
  const t = transport({
    editor: session.editor,
    recordFormat: (mode) => session.recordFormat(mode),
    status: (message) => void status.push(message),
    live,
    recorded: async (chunks, mode) => {
      result = await session.finishRecording(chunks, mode)
    },
  })
  t.setRecordMode('insert')

  /** Presses Record and leaves the mic prompt open. */
  const press = async () => {
    t.toggleRecord()
    await settle()
    audio.release()
    await settle()
  }
  /** Records one second of blocks at 22050 Hz, then presses Stop and waits for the take to be kept. */
  const recordAndStop = async () => {
    assert.equal(t.recording, true)
    const node = worklets.nodes.at(-1)
    assert.ok(node)
    for (let i = 0; i < 10; i++) node.send({ peaks: [0.5], samples: [new Float32Array(takeSamples / 10).fill(0.5)] })
    worklets.onStop = (stopping, id) => stopping.send({ stopped: id })
    t.stop()
    await ended.promise
    await settle()
  }

  return { session, store, t, a, b, status, press, recordAndStop, result: () => result }
}

type Setup = Awaited<ReturnType<typeof setup>>

/** Checks that the take is in file A at `at`, replacing `replaced` samples, and that file B is unchanged. */
async function assertTakeInA(s: Setup, at: number, replaced = 0, samplesInA = lengthA) {
  const expected = new Float32Array(samplesInA - replaced + takeSamples).fill(0.25)
  expected.fill(0.5, at, at + takeSamples)
  assert.equal(s.session.openId, s.a)
  assert.deepEqual(runs(s.session.editor.data[0]), runs(expected))
  const result = s.result()
  assert.ok(result?.kind === 'inserted' || result?.kind === 'filled')
  assert.deepEqual(
    { kind: result.kind, id: result.id, sampleRate: result.sampleRate, lengthSamples: result.lengthSamples },
    { kind: samplesInA ? 'inserted' : 'filled', id: s.a, sampleRate: 22050, lengthSamples: takeSamples },
  )
  const stored = await s.store.get(s.b)
  assert.ok(stored)
  assert.deepEqual(stored.audio.format, formatB)
  assert.deepEqual(runs(stored.audio.data[0]), [[0.75, lengthB]])
}

async function assertOpenRefused(s: Setup) {
  assert.equal(await s.session.open(s.b), false, 'file B opened while Record waited for the mic')
  assert.equal(s.session.openId, s.a)
}

async function assertOpens(s: Setup, id: string) {
  assert.equal(await s.session.open(id), true)
  assert.equal(s.session.openId, id)
}

test('opening another file while the mic prompt is open is refused, and the take lands in the open file', async () => {
  const s = await setup()
  await s.press()

  await assertOpenRefused(s)

  await grant()
  await s.recordAndStop()
  await assertTakeInA(s, 0)
})

test('the insert take is locked as soon as Record is pressed, before the mic is granted', async () => {
  const s = await setup()

  s.t.toggleRecord()

  assert.equal(s.session.recordingTake, true)
  s.t.stop()
})

test('moving the cursor during the wait leaves the take where the cursor was at Record', async () => {
  const s = await setup()
  s.session.editor.setCursor(1000)
  await s.press()

  s.session.editor.setCursor(5000)

  await grant()
  await s.recordAndStop()
  await assertTakeInA(s, 1000)
})

test('changing the selection during the wait leaves the take replacing the selection made before Record', async () => {
  const s = await setup()
  s.session.editor.select(1000, 2000)
  await s.press()

  s.session.editor.select(3000, 9000)

  await grant()
  await s.recordAndStop()
  await assertTakeInA(s, 1000, 1000)
})

test('Stop during the wait releases the take, and another file opens', async () => {
  const s = await setup()
  await s.press()
  assert.equal(s.session.recordingTake, true)

  s.t.stop()

  assert.equal(s.session.recordingTake, false)
  await assertOpens(s, s.b)
  await grant()
  assert.equal(s.t.recording, false)
  assert.equal(s.session.recordingTake, false)
})

test('a refused mic prompt releases the take, and another file opens', async () => {
  const s = await setup()
  await s.press()
  assert.equal(s.session.recordingTake, true)

  audio.reject(new Error('Permission denied'))
  await settle()

  assert.equal(s.session.recordingTake, false)
  await assertOpens(s, s.b)
})

test('a mic that opens at another sample rate releases the take, and another file opens', async () => {
  const s = await setup()
  await assertOpens(s, s.b)
  await ready(s.t)
  s.t.toggleMonitor()
  await settle()
  await assertOpens(s, s.a)
  s.t.toggleRecord()
  await settle()
  assert.equal(s.session.recordingTake, true)

  await grant()

  assert.equal(s.status.at(-1), 'The mic opened at another sample rate. Press Record again.')
  assert.equal(s.session.recordingTake, false)
  await assertOpens(s, s.b)
})

test('a cancelled Record press does not release the take of the next press', async () => {
  const s = await setup()
  await s.press()
  s.t.toggleRecord()
  s.t.toggleRecord()
  await settle()
  assert.equal(s.session.recordingTake, true)

  await grant()

  assert.equal(s.session.recordingTake, true)
  await s.recordAndStop()
  await assertTakeInA(s, 0)
})

const boundaries = [
  { name: 'a zero-length file', samplesInA: 0, cursor: 0 },
  { name: 'the first sample', samplesInA: lengthA, cursor: 0 },
  { name: 'the last sample', samplesInA: lengthA, cursor: lengthA - 1 },
]

for (const { name, samplesInA, cursor } of boundaries) {
  test(`a take at ${name} stays there after a file open is tried during the wait`, async () => {
    const s = await setup(samplesInA)
    s.session.editor.setCursor(cursor)
    await s.press()

    await assertOpenRefused(s)

    await grant()
    await s.recordAndStop()
    await assertTakeInA(s, cursor, 0, samplesInA)
  })
}
