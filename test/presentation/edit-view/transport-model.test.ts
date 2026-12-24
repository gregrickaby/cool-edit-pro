import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  overdubRange,
  playRange,
  streamChunk,
  needsResume,
  playheadAt,
  shuttleCursor,
  spaceBarAction,
  micErrorText,
  type PlayContext,
} from '../../../src/presentation/edit-view/transport-model.ts'

const ctx: PlayContext = { cursor: 300, selection: null, length: 1000, view: { start: 200, end: 600 } }

test('playRange: each play mode', () => {
  assert.deepEqual(playRange('view', ctx, false), { from: 200, to: 600 })
  assert.deepEqual(playRange('cursor-view', ctx, false), { from: 300, to: 600 })
  assert.deepEqual(playRange('cursor-file', ctx, false), { from: 300, to: 1000 })
  assert.deepEqual(playRange('entire', ctx, false), { from: 0, to: 1000 })
})

test('playRange: a cursor outside the view starts at the view start', () => {
  assert.deepEqual(playRange('cursor-view', { ...ctx, cursor: 900 }, false), { from: 200, to: 600 })
})

test('playRange: a cursor at the end plays the whole file', () => {
  assert.deepEqual(playRange('cursor-file', { ...ctx, cursor: 1000 }, false), { from: 0, to: 1000 })
})

test('playRange: the selection wins only when asked', () => {
  const withSel = { ...ctx, selection: { start: 50, end: 80 } }
  assert.deepEqual(playRange('cursor-file', withSel, true), { from: 50, to: 80 })
  assert.deepEqual(playRange('cursor-file', withSel, false), { from: 50, to: 1000 })
})

test('playRange: nothing to play returns null', () => {
  assert.equal(playRange('entire', { ...ctx, length: 0, view: { start: 0, end: 0 } }, true), null)
})

test('playheadAt: plays through once and stops at the end', () => {
  assert.equal(playheadAt(250, 100, 500, 0, false), 350)
  assert.equal(playheadAt(250, 100, 500, 100, false), 450)
  assert.equal(playheadAt(9999, 100, 500, 0, false), 500)
})

test('playheadAt: loops inside the range', () => {
  assert.equal(playheadAt(450, 100, 500, 0, true), 150)
  assert.equal(playheadAt(50, 100, 500, 380, true), 130)
})

test('shuttleCursor moves a tenth of the view and stays in the file', () => {
  assert.equal(shuttleCursor(500, 1, 400, 1000), 540)
  assert.equal(shuttleCursor(500, -1, 400, 1000), 460)
  assert.equal(shuttleCursor(10, -1, 400, 1000), 0)
  assert.equal(shuttleCursor(990, 1, 400, 1000), 1000)
  assert.equal(shuttleCursor(0, 1, 3, 1000), 1)
})

test('spaceBarAction: Space stops whatever is running, else plays', () => {
  const idle = { playing: false, paused: false, recording: false }
  assert.equal(spaceBarAction(idle), 'play')
  assert.equal(spaceBarAction({ ...idle, playing: true }), 'stop')
  assert.equal(spaceBarAction({ ...idle, paused: true }), 'stop')
  assert.equal(spaceBarAction({ ...idle, recording: true }), 'stop')
})

test('needsResume: a suspended or interrupted context resumes, a running or closed one does not', () => {
  assert.equal(needsResume('suspended'), true)
  assert.equal(needsResume('interrupted'), true)
  assert.equal(needsResume('running'), false)
  assert.equal(needsResume('closed'), false)
})

test('streamChunk reads up to a chunk from the position, stopping at the end', () => {
  assert.deepEqual(streamChunk(0, 0, 100, false, 40), { start: 0, frames: 40, next: 40 })
  assert.deepEqual(streamChunk(80, 0, 100, false, 40), { start: 80, frames: 20, next: 100 })
  assert.equal(streamChunk(100, 0, 100, false, 40), null)
})

test('streamChunk wraps a loop back to its start', () => {
  assert.deepEqual(streamChunk(90, 10, 100, true, 40), { start: 90, frames: 10, next: 10 })
  assert.deepEqual(streamChunk(100, 10, 100, true, 40), { start: 10, frames: 40, next: 50 })
  assert.equal(streamChunk(10, 10, 10, true, 40), null)
})

test('recording over a session plays it from the cursor to its end, or nothing past the end', () => {
  const session: PlayContext = { cursor: 100, selection: null, length: 500, view: { start: 0, end: 300 } }
  assert.deepEqual(overdubRange(session), { from: 100, to: 500, punch: false })
  assert.equal(overdubRange({ ...session, cursor: 500 }), null)
  assert.equal(overdubRange({ ...session, cursor: 0, length: 0 }), null)
})

test('recording over a session selection punches in: it plays just the selection, even past the session end', () => {
  const session: PlayContext = {
    cursor: 100,
    selection: { start: 200, end: 900 },
    length: 500,
    view: { start: 0, end: 300 },
  }
  assert.deepEqual(overdubRange(session), { from: 200, to: 900, punch: true })
})

const notConnected = 'The selected microphone is not connected. Pick another in Options > Device Order.'

test('micErrorText: a selected device that is gone says to pick another', () => {
  const error = Object.assign(new Error(''), { name: 'OverconstrainedError' })
  assert.equal(micErrorText(error), notConnected)
  assert.equal(micErrorText({ name: 'OverconstrainedError', message: '' }), notConnected)
})

test('micErrorText: an error keeps its message, else its name, and is never blank', () => {
  assert.equal(micErrorText(new Error('Permission denied')), 'Permission denied')
  assert.equal(micErrorText(Object.assign(new Error(''), { name: 'NotReadableError' })), 'NotReadableError')
  assert.equal(micErrorText(''), 'The microphone didn’t open.')
})
