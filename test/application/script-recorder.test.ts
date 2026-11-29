import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScriptRecorder, type RecorderState } from '../../src/application/script-recorder.ts'

const wave = (over: Partial<RecorderState>): RecorderState => ({
  rate: 48000,
  length: 1000,
  selStart: 0,
  selEnd: -1,
  cursor: 0,
  hasWave: true,
  ...over,
})

test('mode 4 positions are relative to the start selection', () => {
  const r = new ScriptRecorder()
  r.start('t', wave({ selStart: 100, selEnd: 299 }))
  assert.equal(r.mode, 4)
  r.record({ command: 'Cut', params: [] }, wave({ selStart: 150, selEnd: 199 }))
  const s = r.stop(['d'])
  assert.deepEqual(s.description, ['d'])
  assert.deepEqual(s.steps, [
    { selection: { from: 50, to: 99, scaled: 200, rate: 48000 }, command: 'Cut', params: [], extra: [] },
  ])
})

test('Selected is written only when the selection changes', () => {
  const r = new ScriptRecorder()
  const sel = wave({ selStart: 100, selEnd: 299 })
  r.start('t', sel)
  r.record({ command: 'Copy', params: [] }, sel)
  r.record({ command: 'Reverse', params: [] }, wave({ selStart: 120, selEnd: 299 }))
  r.record({ command: 'Silence', params: [] }, wave({ selStart: 120, selEnd: 299 }))
  const steps = r.stop().steps
  assert.deepEqual(
    steps.map((s) => s.selection !== undefined),
    [false, true, false],
  )
})

test('New and wave navigation never get Selected', () => {
  const r = new ScriptRecorder()
  r.start('t', wave({}))
  const moved = wave({ cursor: 50 })
  r.record({ command: 'New', params: ['1', '2'] }, moved)
  r.record({ command: 'Next Wave', params: [] }, moved)
  r.record({ command: 'Previous Wave', params: [] }, moved)
  const steps = r.stop().steps
  assert.equal(steps.length, 3)
  assert.ok(steps.every((s) => s.selection === undefined))
  assert.deepEqual(steps[0].params, ['1', '2'])
})

test('mode 2 is absolute and scaled to the file length, with none at the cursor', () => {
  const r = new ScriptRecorder()
  r.start('t', wave({}))
  assert.equal(r.mode, 2)
  r.record({ command: 'Paste', params: [] }, wave({ cursor: 400 }))
  r.record({ command: 'Trim', params: [] }, wave({ selStart: 10, selEnd: 19, length: 2000 }))
  assert.deepEqual(
    r.stop().steps.map((s) => s.selection),
    [
      { from: 400, scaled: 1000, rate: 48000 },
      { from: 10, to: 19, scaled: 2000, rate: 48000 },
    ],
  )
})

test('mode 1 has no scaled value, and no rate without a wave', () => {
  const r = new ScriptRecorder()
  r.start('t', wave({ hasWave: false }))
  assert.equal(r.mode, 1)
  r.record({ command: 'New', params: [] }, wave({ hasWave: false }))
  r.record({ command: 'Generate Silence', params: ['1'] }, wave({ cursor: 5 }))
  const steps = r.stop().steps
  assert.equal(steps[0].selection, undefined)
  assert.deepEqual(steps[1].selection, { from: 5, rate: 48000 })
})

test('a selection change with no command still writes a step; no change writes none', () => {
  const r = new ScriptRecorder()
  r.start('t', wave({}))
  r.record({ command: '', params: [] }, wave({}))
  r.record({ command: '', params: [] }, wave({ cursor: 9 }))
  assert.deepEqual(r.stop().steps, [
    { selection: { from: 9, scaled: 1000, rate: 48000 }, command: '', params: [], extra: [] },
  ])
})

test('record after stop is ignored', () => {
  const r = new ScriptRecorder()
  r.start('t', wave({}))
  r.stop()
  r.record({ command: 'Cut', params: [] }, wave({ cursor: 3 }))
  assert.equal(r.active, false)
})
