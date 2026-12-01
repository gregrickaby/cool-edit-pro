import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BATCH_ALWAYS_DISABLED,
  BATCH_ID,
  BATCH_MAX_FILES,
  addSources,
  batchEnabled,
  batchFormats,
  batchStatus,
  capText,
  folderText,
  formatRows,
  removeRows,
  scriptLineText,
  sourceRows,
  type BatchState,
} from '../../../src/presentation/scripts/batch-model.ts'

const file = (name: string) => ({ name })
const state = (over: Partial<BatchState> = {}): BatchState => ({
  files: 0,
  selectedRows: 0,
  folders: true,
  folderPicked: false,
  ...over,
})

test('the script line names the script', () => {
  assert.equal(scriptLineText('Clean up'), 'The script “Clean up” runs on each file in the list.')
})

test('Change Options, Disable Undo and Open Raw PCM As stay greyed', () => {
  assert.deepEqual(BATCH_ALWAYS_DISABLED, [BATCH_ID.changeOptions, BATCH_ID.disableUndo, BATCH_ID.openRaw])
})

test('the list shows the file names', () => {
  assert.deepEqual(sourceRows([file('a.mp3'), file('b.wav')]), ['a.mp3', 'b.wav'])
})

test('added files go after the ones listed, up to the cap', () => {
  assert.equal(BATCH_MAX_FILES, 1000)
  const first = addSources([file('a')], [file('b'), file('c')], 3)
  assert.deepEqual(first, { files: [file('a'), file('b'), file('c')], dropped: 0 })
  const over = addSources(first.files, [file('d'), file('e')], 3)
  assert.deepEqual(over, { files: first.files, dropped: 2 })
  assert.equal(capText(2, 3), 'The list holds 3 files at most, so 2 were not added.')
  assert.equal(capText(1, 1000), 'The list holds 1000 files at most, so 1 was not added.')
})

test('Remove drops the selected rows', () => {
  const files = [file('a'), file('b'), file('c'), file('d')]
  assert.deepEqual(removeRows(files, [1, 3]), [file('a'), file('c')])
  assert.deepEqual(removeRows(files, []), files)
})

test('Begin needs files and a folder, or no folder support', () => {
  assert.equal(batchEnabled(state()).begin, false)
  assert.equal(batchEnabled(state({ files: 2 })).begin, false)
  assert.equal(batchEnabled(state({ files: 2, folderPicked: true })).begin, true)
  assert.equal(batchEnabled(state({ files: 2, folders: false })).begin, true)
  assert.equal(batchEnabled(state({ folders: false })).begin, false)
})

test('Remove needs a selected row, Scan List files, and Browse folder support', () => {
  assert.equal(batchEnabled(state({ files: 2 })).remove, false)
  assert.equal(batchEnabled(state({ files: 2, selectedRows: 1 })).remove, true)
  assert.equal(batchEnabled(state()).scan, false)
  assert.equal(batchEnabled(state({ files: 1 })).scan, true)
  assert.equal(batchEnabled(state()).browse, true)
  assert.equal(batchEnabled(state({ folders: false })).browse, false)
})

test('the Folder field shows the folder, or Downloads without folder support', () => {
  assert.equal(folderText(null, true), '')
  assert.equal(folderText('Out', true), 'Out')
  assert.equal(folderText(null, false), 'Downloads')
})

test('the formats are WAV, then the encoders the browser has', () => {
  assert.deepEqual(
    batchFormats([]).map((f) => f.ext),
    ['wav'],
  )
  assert.deepEqual(
    batchFormats(['mp3', 'flac', 'aac', 'opus']).map((f) => [f.codec, f.ext]),
    [
      [null, 'wav'],
      ['opus', 'opus'],
      ['aac', 'm4a'],
      ['flac', 'flac'],
      ['mp3', 'mp3'],
    ],
  )
  assert.deepEqual(
    batchFormats(['flac']).map((f) => f.ext),
    ['wav', 'flac'],
  )
})

test('Scan List gives one row per source format with its count, and one per file it could not read', () => {
  const stereo = { sampleRate: 44100, bits: 16, channels: 2 } as const
  const mono = { sampleRate: 48000, bits: 32, channels: 1 } as const
  const rows = formatRows([
    { name: 'a.wav', format: stereo },
    { name: 'b.mp3', format: null },
    { name: 'c.wav', format: mono },
    { name: 'd.wav', format: stereo },
  ])
  assert.deepEqual(rows, [
    '44100 Hz, Stereo, 16-bit: 2 files',
    '48000 Hz, Mono, 32-bit float: 1 file',
    'Can’t read b.mp3',
  ])
})

test('the status counts the saved, skipped and failed files, with the reasons', () => {
  assert.equal(
    batchStatus({ saved: ['a.wav'], skipped: [], failed: [], unclosed: [] }, false),
    'Batch done: 1 saved, 0 skipped, 0 failed.',
  )
  assert.equal(
    batchStatus(
      { saved: ['a.wav', 'b.wav'], skipped: ['c.mp3'], failed: [{ name: 'd.mp3', reason: 'Bad.' }], unclosed: [] },
      false,
    ),
    'Batch done: 2 saved, 1 skipped, 1 failed (d.mp3: Bad).',
  )
  assert.equal(
    batchStatus({ saved: [], skipped: [], failed: [], unclosed: [] }, true),
    'Batch cancelled: 0 saved, 0 skipped, 0 failed.',
  )
})

test('the status names the first three failures and counts the rest', () => {
  const failed = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, reason: 'Bad.' }))
  assert.equal(
    batchStatus({ saved: [], skipped: [], failed, unclosed: [] }, false),
    'Batch done: 0 saved, 0 skipped, 5 failed (a: Bad; b: Bad; c: Bad; and 2 more).',
  )
})

test('the status names the files left open apart from the failures', () => {
  assert.equal(
    batchStatus({ saved: ['a.wav', 'b.wav'], skipped: [], failed: [], unclosed: ['a.mp3'] }, false),
    'Batch done: 2 saved, 0 skipped, 0 failed. 1 left open: a.mp3.',
  )
})
