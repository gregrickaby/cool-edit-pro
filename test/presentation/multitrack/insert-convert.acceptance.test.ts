import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import type { ConformRunner } from '../../../src/application/ports.ts'
import type { Audio, Channels } from '../../../src/domain/audio.ts'
import { conformSource } from '../../../src/domain/multitrack.ts'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'

const RATE = 48000
const NO_ROOM = 'No track has room for this file.'

const audio = (sampleRate: number, frames = 4410): Audio => ({
  format: { sampleRate, bits: 32, channels: 2 },
  data: [0.031, 0.047].map((step) => Float32Array.from({ length: frames }, (_, i) => Math.sin(i * step) * 0.5)),
})

const convert: ConformRunner = async (input, sampleRate) => conformSource(input, sampleRate)

interface Dialog {
  title: string
  cancel: () => void
  progress: number[]
  closed: boolean
}

// The actions over a real multitrack store, with the file "a" open in the Edit View. `run` stands in for the
// conversion.
function setup(f: { file?: Audio; run?: ConformRunner } = {}) {
  const multitrack = new Multitrack()
  const file = f.file ?? audio(44100)
  const status: string[] = []
  const dialogs: Dialog[] = []
  const conversions = { count: 0, busy: [] as boolean[] }
  let busy = false
  const session = {
    openFile: { id: 'a', name: 'Take 1' },
    get openId() {
      return this.openFile.id
    },
    get busy() {
      return busy
    },
    hold: () => {
      if (busy) return null
      busy = true
      return () => void (busy = false)
    },
  }
  let started!: () => void
  const converting = new Promise<void>((resolve) => (started = resolve))
  const runConform: ConformRunner = (input, sampleRate, signal, onProgress) => {
    conversions.count++
    conversions.busy.push(session.busy)
    started()
    return (f.run ?? convert)(input, sampleRate, signal, onProgress)
  }
  const actions = createMultitrackActions({
    multitrack,
    session,
    runConform,
    transport: { recording: false, arming: false },
    editAudio: () => file,
    stopPlayback: () => {},
    busy: <T>(work: () => Promise<T>) => work(),
    openProcessing: (title: string, cancel: () => void) => {
      const dialog: Dialog = { title, cancel, progress: [], closed: false }
      dialogs.push(dialog)
      return {
        progress: (fraction: number) => void dialog.progress.push(fraction),
        close: () => void (dialog.closed = true),
      }
    },
    render: () => {},
    updateButtons: () => {},
    updateTrackControls: () => {},
    scheduleSave: () => {},
    showMultitrack: () => {},
    fileOpened: () => {},
    setStatus: (text: string) => void status.push(text),
    openFileById: async (id: string) => {
      session.openFile = { id, name: 'Take 1' }
    },
  } as unknown as MultitrackActionsDeps)
  return { actions, multitrack, session, file, status, dialogs, conversions, converting }
}

type Harness = ReturnType<typeof setup>

const blocks = (m: Multitrack) => m.session.tracks.flatMap((t) => t.blocks)

function nothingAdded(m: Multitrack) {
  assert.deepEqual(blocks(m), [])
  assert.deepEqual(m.sources(), [])
}

function place(m: Multitrack, track: number, cursor: number) {
  m.currentTrack = track
  m.cursor = cursor
}

function placedAt(m: Multitrack, track: number, cursor: number) {
  assert.deepEqual({ track: m.currentTrack, cursor: m.cursor }, { track, cursor })
}

function sameChannels(actual: Channels | undefined, expected: Channels) {
  assert.ok(actual)
  assert.deepEqual(actual, expected)
}

// A conversion that ends only when its signal aborts, as the worker's does.
const untilAborted: ConformRunner = (_input, _sampleRate, signal) =>
  new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))

// A conversion that pays no attention to its signal and ends when `finish` is called.
function late() {
  let finish!: () => void
  const released = new Promise<void>((resolve) => (finish = resolve))
  const run: ConformRunner = async (input, sampleRate) => {
    await released
    return conformSource(input, sampleRate)
  }
  return { run, finish }
}

// Waits for the conversion to start, or for the insert to end without one.
async function underWay(t: Harness, running: unknown) {
  await Promise.race([t.converting, running])
  assert.equal(t.conversions.count, 1, 'the conversion runner was not called')
}

test('a file at another rate is converted by the runner and inserted, with a progress dialog', async () => {
  const t = setup({
    run: async (input, sampleRate, _signal, onProgress) => {
      onProgress?.(0.5)
      onProgress?.(1)
      return conformSource(input, sampleRate)
    },
  })
  const expected = conformSource(t.file, RATE)

  assert.equal(await t.actions.insertOpenFile(), true)

  assert.equal(t.conversions.count, 1)
  assert.deepEqual(t.conversions.busy, [true])
  const [block, ...others] = blocks(t.multitrack)
  assert.deepEqual(others, [])
  assert.equal(block.length, expected[0].length)
  sameChannels(t.multitrack.sourceChannels(block.source), expected)
  assert.equal(t.dialogs.length, 1)
  assert.equal(t.dialogs[0].title, 'Insert in Multitrack')
  assert.deepEqual(t.dialogs[0].progress, [0.5, 1])
  assert.equal(t.dialogs[0].closed, true)
  assert.equal(t.session.busy, false)
})

test('Cancel during the conversion of the open file adds nothing', async () => {
  const t = setup({ run: untilAborted })
  place(t.multitrack, 1, 123)

  const running = t.actions.insertOpenFile()
  await underWay(t, running)
  t.dialogs[0].cancel()

  assert.equal(await running, false)
  nothingAdded(t.multitrack)
  placedAt(t.multitrack, 1, 123)
  assert.equal(t.session.busy, false)
  assert.equal(t.dialogs[0].closed, true)
  assert.ok(!t.status.some((s) => s.startsWith('Insert failed') || s === NO_ROOM), t.status.join(' | '))
})

test('Cancel during the conversion of a dropped file adds nothing and puts the cursor back', async () => {
  const t = setup({ run: untilAborted })
  place(t.multitrack, 1, 123)

  const running = t.actions.insertFileAt('a', 3, 9000)
  await underWay(t, running)
  t.dialogs[0].cancel()
  await running

  nothingAdded(t.multitrack)
  placedAt(t.multitrack, 1, 123)
  assert.equal(t.session.busy, false)
  assert.equal(t.dialogs[0].closed, true)
  assert.ok(!t.status.some((s) => s.startsWith('Insert failed') || s === NO_ROOM), t.status.join(' | '))
})

test('a conversion that finishes after Cancel is thrown away', async () => {
  const conversion = late()
  const t = setup({ run: conversion.run })

  const running = t.actions.insertOpenFile()
  await underWay(t, running)
  t.dialogs[0].cancel()
  conversion.finish()

  assert.equal(await running, false)
  nothingAdded(t.multitrack)
  assert.equal(t.session.busy, false)
  assert.equal(t.dialogs[0].closed, true)
})

// Puts a block at frame 0 on every track.
function fill(m: Multitrack) {
  m.session.tracks.forEach((_, i) => {
    place(m, i, 0)
    assert.ok(m.insert('full', 'Full', audio(RATE, 10000)))
  })
}

test('with every track full at the cursor, nothing is converted', async () => {
  const t = setup()
  fill(t.multitrack)
  place(t.multitrack, 0, 0)
  const before = blocks(t.multitrack).length

  assert.equal(await t.actions.insertOpenFile(), false)

  assert.equal(t.status.at(-1), NO_ROOM)
  assert.equal(t.conversions.count, 0)
  assert.deepEqual(t.dialogs, [])
  assert.equal(blocks(t.multitrack).length, before)
  assert.equal(t.session.busy, false)
})

test('a file dropped where every track is full is not converted, and the cursor goes back', async () => {
  const t = setup()
  fill(t.multitrack)
  place(t.multitrack, 3, 20000)
  const before = blocks(t.multitrack).length

  await t.actions.insertFileAt('a', 0, 100)

  assert.equal(t.status.at(-1), NO_ROOM)
  assert.equal(t.conversions.count, 0)
  assert.deepEqual(t.dialogs, [])
  assert.equal(blocks(t.multitrack).length, before)
  placedAt(t.multitrack, 3, 20000)
  assert.equal(t.session.busy, false)
})

const outOfMemory: ConformRunner = async () => {
  throw new Error('out of memory')
}

function failedCleanly(t: Harness) {
  assert.equal(t.conversions.count, 1)
  assert.equal(t.status.at(-1), 'Insert failed: out of memory')
  nothingAdded(t.multitrack)
  assert.equal(t.session.busy, false)
  assert.equal(t.dialogs.length, 1)
  assert.equal(t.dialogs[0].closed, true)
}

test('a failed conversion says why and adds nothing', async () => {
  const t = setup({ run: outOfMemory })

  assert.equal(await t.actions.insertOpenFile(), false)

  failedCleanly(t)
})

test('a failed conversion of a dropped file puts the cursor back', async () => {
  const t = setup({ run: outOfMemory })
  place(t.multitrack, 1, 123)

  await t.actions.insertFileAt('a', 3, 9000)

  failedCleanly(t)
  placedAt(t.multitrack, 1, 123)
})

test('a file at the session rate is inserted with no conversion and no dialog', async () => {
  const t = setup({ file: audio(RATE) })

  assert.equal(await t.actions.insertOpenFile(), true)

  assert.equal(t.conversions.count, 0)
  assert.deepEqual(t.dialogs, [])
  const [block] = blocks(t.multitrack)
  sameChannels(t.multitrack.sourceChannels(block.source), t.file.data)
  assert.equal(t.session.busy, false)
})

test('inserting a converted file again makes a second source', async () => {
  const t = setup()

  assert.equal(await t.actions.insertOpenFile(), true)
  assert.equal(await t.actions.insertOpenFile(), true)

  assert.equal(t.conversions.count, 2)
  const keys = blocks(t.multitrack).map((b) => b.source)
  assert.equal(keys.length, 2)
  assert.notEqual(keys[0], keys[1])
  assert.ok(
    keys.some((k) => k.endsWith('#2')),
    keys.join(', '),
  )
})

test('while another command holds the session, nothing is converted or inserted', async () => {
  const t = setup()
  const release = t.session.hold()
  assert.ok(release)

  assert.equal(await t.actions.insertOpenFile(), false)

  assert.equal(t.conversions.count, 0)
  nothingAdded(t.multitrack)
  assert.equal(t.session.busy, true)
})

test('closing the session before the conversion ends adds nothing', async () => {
  const conversion = late()
  const t = setup({ run: conversion.run })

  const running = t.actions.insertOpenFile()
  await underWay(t, running)
  t.multitrack.close()
  conversion.finish()

  assert.equal(await running, false)
  nothingAdded(t.multitrack)
  assert.equal(t.session.busy, false)
  assert.equal(t.dialogs[0].closed, true)
})
