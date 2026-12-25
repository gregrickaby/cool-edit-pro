import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTION_NAMES,
  canGenerate,
  canRunEffects,
  enabledActions,
  type ActionState,
} from '../../src/application/actions.ts'

const idle: ActionState = {
  busy: false,
  recording: false,
  hasAudio: false,
  hasSelection: false,
  fileOpen: false,
  hasClipboard: false,
  canUndo: false,
  canRedo: false,
  stereo: false,
}

const on = (s: ActionState) =>
  Object.entries(enabledActions(s))
    .filter(([, v]) => v)
    .map(([k]) => k)
    .toSorted()

test('every action has an enabled state', () => {
  assert.deepEqual(Object.keys(enabledActions(idle)).toSorted(), [...ACTION_NAMES].toSorted())
})

test('with no file, only new, import, scripts, help, the view switch and the transport are enabled', () => {
  assert.deepEqual(on(idle), ['help-contents', 'help-search', 'import', 'new', 'rec', 'scripts', 'stop', 'toggle-view'])
  assert.equal(enabledActions({ ...idle, busy: true }).scripts, false)
})

test('an insert take blocks edits, effects, Undo and file changes, but not selecting, zooming or the transport', () => {
  const ready: ActionState = {
    ...idle,
    hasAudio: true,
    hasSelection: true,
    fileOpen: true,
    hasClipboard: true,
    canUndo: true,
    canRedo: true,
    stereo: true,
  }
  const rec = enabledActions({ ...ready, recording: true })
  for (const name of [
    'undo',
    'redo',
    'cut',
    'paste',
    'delete',
    'silence',
    'invert',
    'reverse',
    'trim',
    'new',
    'import',
    'delete-file',
    'close-file',
    'adjust-rate',
    'edit-tempo',
    'convert-type',
    'generate-silence',
    'scripts',
    'toggle-view',
    'insert-multitrack',
  ] as const)
    assert.equal(rec[name], false, name)
  for (const name of [
    'copy',
    'select-all',
    'zoom-in',
    'zoom-sel',
    'go-start',
    'stop',
    'rec',
    'edit-left',
    'save-selection',
  ] as const)
    assert.equal(rec[name], true, name)
  assert.equal(canRunEffects({ ...ready, recording: true }), false)
  assert.equal(canGenerate({ ...ready, recording: true }), false)
})

test('Insert in Multitrack needs audio and no running effect', () => {
  assert.equal(enabledActions(idle)['insert-multitrack'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true })['insert-multitrack'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true, hasAudio: true })['insert-multitrack'], true)
  assert.equal(enabledActions({ ...idle, fileOpen: true, hasAudio: true, busy: true })['insert-multitrack'], false)
})

test('an open file with audio enables view, effects, playback and file actions', () => {
  const s = on({ ...idle, hasAudio: true, fileOpen: true })
  for (const name of [
    'select-all',
    'zoom-fit',
    'play',
    'pause',
    'play-end',
    'play-loop',
    'rewind',
    'ff',
    'zoom-v-in',
    'zoom-v-out',
    'export',
    'export-raw',
    'delete-file',
    'close-file',
  ])
    assert.ok(s.includes(name), name)
  for (const name of ['cut', 'copy', 'trim', 'zoom-sel', 'zoom-left', 'zoom-right', 'paste', 'undo', 'redo'])
    assert.ok(!s.includes(name), name)
})

test('Invert and Reverse need audio, not a selection', () => {
  const s = on({ ...idle, hasAudio: true, fileOpen: true })
  assert.ok(s.includes('invert'))
  assert.ok(s.includes('reverse'))
  assert.ok(!on(idle).includes('invert'))
  assert.ok(!on(idle).includes('reverse'))
})

test('a selection enables the edit actions', () => {
  const s = on({ ...idle, hasAudio: true, fileOpen: true, hasSelection: true })
  for (const name of ['cut', 'copy', 'delete', 'silence', 'trim', 'zoom-sel', 'zoom-left', 'zoom-right'])
    assert.ok(s.includes(name), name)
})

test('save-selection needs an open file with a selection, and is off while busy', () => {
  assert.equal(enabledActions(idle)['save-selection'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true })['save-selection'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true, hasSelection: true })['save-selection'], true)
  assert.equal(enabledActions({ ...idle, fileOpen: true, hasSelection: true, busy: true })['save-selection'], false)
})

test('paste needs a clipboard and an open file', () => {
  assert.equal(enabledActions({ ...idle, hasClipboard: true }).paste, false)
  assert.equal(enabledActions({ ...idle, hasClipboard: true, fileOpen: true }).paste, true)
})

test('undo and redo follow the history', () => {
  const e = enabledActions({ ...idle, canUndo: true })
  assert.equal(e.undo, true)
  assert.equal(e.redo, false)
})

test('only help is enabled while busy', () => {
  const all = {
    busy: true,
    recording: false,
    hasAudio: true,
    hasSelection: true,
    fileOpen: true,
    hasClipboard: true,
    canUndo: true,
    canRedo: true,
    stereo: true,
  }
  assert.deepEqual(on(all), ['help-contents', 'help-search'])
})

test('effects and favorites run only on audio while nothing is processing', () => {
  assert.equal(canRunEffects(idle), false)
  assert.equal(canRunEffects({ ...idle, hasAudio: true }), true)
  assert.equal(canRunEffects({ ...idle, hasAudio: true, busy: true }), false)
})

test('the channel commands need stereo audio', () => {
  const edit = ['edit-both', 'edit-left', 'edit-right']
  const has = (s: ActionState) => edit.every((n) => on(s).includes(n))
  assert.equal(has({ ...idle, hasAudio: true, fileOpen: true }), false)
  assert.equal(has({ ...idle, hasAudio: true, fileOpen: true, stereo: true }), true)
  assert.equal(has({ ...idle, hasAudio: true, fileOpen: true, stereo: true, busy: true }), false)
})

test('convert-type needs an open file and no running effect', () => {
  assert.equal(enabledActions(idle)['convert-type'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true })['convert-type'], true)
  assert.equal(enabledActions({ ...idle, fileOpen: true, busy: true })['convert-type'], false)
})

test('generators need an open file, empty or not, and nothing processing', () => {
  assert.equal(canGenerate(idle), false)
  assert.equal(canGenerate({ ...idle, fileOpen: true }), true)
  assert.equal(canGenerate({ ...idle, fileOpen: true, busy: true }), false)
})

test('generate-silence needs an open file and no running effect, as generators do', () => {
  assert.equal(enabledActions(idle)['generate-silence'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true })['generate-silence'], true)
  assert.equal(enabledActions({ ...idle, fileOpen: true, busy: true })['generate-silence'], false)
})

test('the analysis windows need audio and no running effect', () => {
  for (const name of ['frequency-analysis', 'phase-analysis'] as const) {
    assert.equal(enabledActions({ ...idle, fileOpen: true })[name], false)
    assert.equal(enabledActions({ ...idle, fileOpen: true, hasAudio: true })[name], true)
    assert.equal(enabledActions({ ...idle, fileOpen: true, hasAudio: true, busy: true })[name], false)
  }
})

test('help-contents and help-search are always on', () => {
  assert.equal(enabledActions(idle)['help-contents'], true)
  assert.equal(enabledActions({ ...idle, busy: true })['help-contents'], true)
  assert.equal(enabledActions({ ...idle, busy: true })['help-search'], true)
})

test('edit-tempo needs an open file and no running effect', () => {
  assert.equal(enabledActions(idle)['edit-tempo'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true })['edit-tempo'], true)
  assert.equal(enabledActions({ ...idle, fileOpen: true, busy: true })['edit-tempo'], false)
})

test('adjust-rate needs an open file and no running effect', () => {
  assert.equal(enabledActions(idle)['adjust-rate'], false)
  assert.equal(enabledActions({ ...idle, fileOpen: true })['adjust-rate'], true)
  assert.equal(enabledActions({ ...idle, fileOpen: true, busy: true })['adjust-rate'], false)
})
