import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { OpenResult, SaveManyOutcome, SaveOutcome } from '../../../src/application/disk-save.ts'
import { UnsavedFileError } from '../../../src/application/session.ts'
import type { CloseChoice } from '../../../src/presentation/edit-view/close-prompt.ts'
import { createFileCommands, type FileCommandsDeps } from '../../../src/presentation/edit-view/file-commands.ts'

interface Fakes {
  open?: { id: string; name: string } | null
  opened?: boolean
  deleted?: boolean
  deleteRejects?: boolean
  confirm?: boolean
  choice?: CloseChoice
  save?: SaveOutcome | Error
  saveSelection?: SaveOutcome | Error
  diskOpen?: OpenResult
  exportRejects?: boolean
  files?: { id: string; name: string }[]
  recording?: boolean
  saveCancels?: string
  saveThrows?: string
  many?: SaveManyOutcome
  removeThrows?: string
  /** An insert take starts while this file is being removed. */
  takeStartsRemoving?: string
  /** An insert take starts while the close prompt is up. */
  takeStarts?: boolean
  /** The open file is removed elsewhere while the close prompt is up, and another one opens. */
  goneWhileAsked?: boolean
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const status: string[] = []
  const open = f.open === undefined ? { id: 'a', name: 'Take 1' } : f.open
  const state = { openId: open?.id ?? null, recording: f.recording ?? false }
  let files = f.files ?? (open ? [open] : [])
  const deps = {
    session: {
      openFile: open,
      get openId() {
        return state.openId
      },
      open: async (id: string) => {
        log.push(`open ${id}`)
        if (f.opened ?? true) state.openId = id
        return f.opened ?? true
      },
      get files() {
        return files
      },
      get recordingTake() {
        return state.recording
      },
      removeFile: async (id: string) => {
        log.push(`remove ${id}`)
        if (f.removeThrows === id) throw new Error('quota')
        if (f.takeStartsRemoving === id) state.recording = true
        files = files.filter((x) => x.id !== id)
        if (state.openId === id) state.openId = null
      },
      deleteOpen: async () => {
        log.push('deleteOpen')
        if (f.deleteRejects) throw new Error('quota')
        return f.deleted ?? true
      },
      exportFile: async (id: string, raw: boolean) => {
        log.push(`export ${id} ${raw}`)
        if (f.exportRejects) throw new Error('no space')
      },
    },
    diskSaver: {
      open: async () => {
        log.push('diskOpen')
        return f.diskOpen ?? { kind: 'opened', name: 'song.wav' }
      },
      save: async (id: string, mode: string) => {
        log.push(`save ${id} ${mode}`)
        if (f.save instanceof Error) throw f.save
        return f.save ?? { kind: 'written', name: 'Take 1.wav' }
      },
      saveSelection: async () => {
        log.push('saveSelection')
        if (f.saveSelection instanceof Error) throw f.saveSelection
        return f.saveSelection ?? { kind: 'written', name: 'Take 1 selection.wav' }
      },
      saveMany: async (ids: string[]) => {
        log.push(`saveMany ${ids.join(',')}`)
        if (f.saveThrows) throw new Error('Must be handling a user gesture to show a file picker.')
        if (f.saveCancels) return { kind: 'cancelled' }
        return f.many ?? { kind: 'saved', written: 0, downloaded: 0, folder: { name: 'Out', count: ids.length } }
      },
      forget: (id: string) => void log.push(`forget ${id}`),
    },
    stopPlayback: () => void log.push('stop'),
    fileOpened: () => void log.push('fileOpened'),
    render: () => void log.push('render'),
    setStatus: (t: string) => void status.push(t),
    confirm: (text: string) => {
      log.push(`confirm ${text}`)
      return f.confirm ?? true
    },
    askBeforeClose: async (name: string | readonly string[]) => {
      log.push(`ask ${String(name)}`)
      if (f.takeStarts) state.recording = true
      if (f.goneWhileAsked) {
        files = files.filter((x) => x.id !== open?.id)
        state.openId = files[0]?.id ?? null
      }
      return f.choice ?? 'discard'
    },
  }
  return { files: createFileCommands(deps as unknown as FileCommandsDeps), log, status }
}

test('open stops playback, opens the file and redraws', async () => {
  const s = setup()
  await s.files.open('b')
  assert.deepEqual(s.log, ['stop', 'open b', 'fileOpened', 'render'])
})

test('open still redraws when the file did not open', async () => {
  const s = setup({ opened: false })
  await s.files.open('b')
  assert.deepEqual(s.log, ['stop', 'open b', 'render'])
})

test('delete does nothing without an open file', async () => {
  const s = setup({ open: null })
  await s.files.deleteOpen()
  assert.deepEqual(s.log, [])
})

test('delete asks first, and stops when the answer is no', async () => {
  const s = setup({ confirm: false })
  await s.files.deleteOpen()
  assert.deepEqual(s.log, ["confirm Delete “Take 1”? This can't be undone."])
})

test('delete removes the file and forgets its disk handle', async () => {
  const s = setup()
  await s.files.deleteOpen()
  assert.deepEqual(s.log.slice(1), ['stop', 'deleteOpen', 'fileOpened', 'forget a', 'render'])
})

test('delete redraws and passes the error on when the file cannot be removed', async () => {
  const s = setup({ deleteRejects: true })
  await assert.rejects(s.files.deleteOpen(), /quota/)
  assert.deepEqual(s.log.slice(1), ['stop', 'deleteOpen', 'render'])
})

test('close does nothing without an open file, and stops on Cancel', async () => {
  const none = setup({ open: null })
  await none.files.closeOpen()
  assert.deepEqual(none.log, [])
  const cancelled = setup({ choice: 'cancel' })
  await cancelled.files.closeOpen()
  assert.deepEqual(cancelled.log, ['ask Take 1'])
})

test('close without saving removes the file', async () => {
  const s = setup()
  await s.files.closeOpen()
  assert.deepEqual(s.log, ['ask Take 1', 'stop', 'remove a', 'forget a', 'render'])
})

test('close saves first, and keeps the file when the save is cancelled', async () => {
  const saved = setup({ choice: 'save' })
  await saved.files.closeOpen()
  assert.deepEqual(saved.log, ['ask Take 1', 'stop', 'save a save', 'remove a', 'forget a', 'render'])
  const kept = setup({ choice: 'save', save: { kind: 'cancelled' } })
  await kept.files.closeOpen()
  assert.deepEqual(kept.log, ['ask Take 1', 'stop', 'save a save'])
})

test('a named file already gone is no error, and the open file stays', async () => {
  const s = setup({ files: three, goneWhileAsked: true })
  await s.files.closeOpen()
  assert.deepEqual(s.log, ['ask Take 1', 'stop', 'remove a', 'forget a', 'render'])
  assert.deepEqual(s.status, [])
})

test('a failed save closes nothing', async () => {
  const s = setup({ choice: 'save', save: new Error('denied') })
  await s.files.closeOpen()
  assert.deepEqual(s.log, ['ask Take 1', 'stop', 'save a save'])
  assert.deepEqual(s.status, ['Save failed: denied'])
})

test('an insert recording started behind the prompt closes nothing and says so', async () => {
  for (const choice of ['discard', 'save'] as const) {
    const s = setup({ choice, takeStarts: true })
    await s.files.closeOpen()
    assert.deepEqual(s.log, ['ask Take 1'])
    assert.deepEqual(s.status, ['Stop recording before closing files.'])
  }
})

test('an insert recording started during the save closes nothing', async () => {
  const log: string[] = []
  const status: string[] = []
  const session = { openFile: { id: 'a', name: 'Take 1' }, openId: 'a', recordingTake: false }
  const files = createFileCommands({
    session,
    diskSaver: {
      save: async () => {
        session.recordingTake = true
        return { kind: 'written', name: 'Take 1.wav' }
      },
    },
    stopPlayback: () => {},
    render: () => void log.push('render'),
    setStatus: (t: string) => void status.push(t),
    askBeforeClose: async () => 'save',
  } as unknown as FileCommandsDeps)
  await files.closeOpen()
  assert.deepEqual(log, [])
  assert.equal(status.at(-1), 'Stop recording before closing files.')
})

/** File commands closing the open file B of files B and C, over a session that can fail to open the next one. */
function closingB(o: { openRejects?: Error; save?: Promise<void> } = {}) {
  const log: string[] = []
  const session = {
    files: [
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
    ],
    openId: 'b' as string | null,
    recordingTake: false,
    get openFile() {
      return session.files.find((f) => f.id === session.openId)
    },
    open: async (id: string) => {
      if (o.openRejects) throw o.openRejects
      session.openId = id
      return true
    },
    removeFile: async (id: string) => {
      log.push(`remove ${id}`)
      session.files = session.files.filter((f) => f.id !== id)
      if (session.openId === id) session.openId = null
    },
  }
  const files = createFileCommands({
    session,
    diskSaver: {
      save: async (id: string) => {
        log.push(`save ${id}`)
        await o.save
        return { kind: 'written', name: 'B.wav' }
      },
      forget: (id: string) => void log.push(`forget ${id}`),
    },
    stopPlayback: () => {},
    fileOpened: () => void log.push('fileOpened'),
    render: () => void log.push('render'),
    setStatus: () => {},
    askBeforeClose: async () => (o.save ? 'save' : 'discard'),
  } as unknown as FileCommandsDeps)
  return { files, session, log }
}

test('close still redraws when the next file cannot be opened', async () => {
  const error = new Error('The file could not be read.')
  const s = closingB({ openRejects: error })
  await assert.rejects(s.files.closeOpen(), (e) => e === error)
  assert.deepEqual(s.log, ['remove b', 'forget b', 'render'])
})

test('a file opened while the save is pending stays open when the named one closes', async () => {
  let saved!: () => void
  const s = closingB({ save: new Promise<void>((resolve) => (saved = resolve)) })
  const closing = s.files.closeOpen()
  await new Promise((r) => setTimeout(r))
  assert.deepEqual(s.log, ['save b'])
  s.session.openId = 'c'
  saved()
  await closing
  assert.deepEqual(s.log, ['save b', 'remove b', 'forget b', 'render'])
  assert.deepEqual(
    s.session.files.map((f) => f.id),
    ['c'],
  )
  assert.equal(s.session.openId, 'c')
})

test('import opens a file from disk and reports it, or does nothing when cancelled', async () => {
  const s = setup()
  await s.files.openFromDisk()
  assert.deepEqual(s.log, ['stop', 'diskOpen', 'fileOpened', 'render'])
  assert.deepEqual(s.status, ['Opened “song.wav”.'])
  const none = setup({ diskOpen: { kind: 'cancelled' } })
  await none.files.openFromDisk()
  assert.deepEqual(none.log, ['stop', 'diskOpen'])
})

test('import says a file it could not open was added to the Files tab', async () => {
  const s = setup({ diskOpen: { kind: 'added', name: 'song' } })
  await s.files.openFromDisk()
  assert.deepEqual(s.log, ['stop', 'diskOpen', 'render'])
  assert.deepEqual(s.status, ['Added “song” to the Files tab.'])
})

test('save reports a write or a download, and resolves what happened', async () => {
  const written = setup()
  assert.equal(await written.files.save('save'), 'written')
  assert.deepEqual(written.status, ['Saved “Take 1.wav” to disk.'])
  const downloaded = setup({ save: { kind: 'downloaded', name: 'Take 1.wav' } })
  assert.equal(await downloaded.files.save('save-as'), 'downloaded')
  assert.deepEqual(downloaded.status, ['Downloaded “Take 1.wav”.'])
})

test('save without an open file, or after a failure, resolves cancelled', async () => {
  assert.equal(await setup({ open: null }).files.save('save'), 'cancelled')
  const failed = setup({ save: new Error('denied') })
  assert.equal(await failed.files.save('save'), 'cancelled')
  assert.deepEqual(failed.status, ['Save failed: denied'])
})

test('save selection reports a write or a download, and resolves what happened', async () => {
  const written = setup()
  assert.equal(await written.files.saveSelection(), 'written')
  assert.deepEqual(written.status, ['Saved “Take 1 selection.wav” to disk.'])
  const downloaded = setup({ saveSelection: { kind: 'downloaded', name: 'Take 1 selection.wav' } })
  assert.equal(await downloaded.files.saveSelection(), 'downloaded')
  assert.deepEqual(downloaded.status, ['Downloaded “Take 1 selection.wav”.'])
})

test('save selection resolves cancelled, and reports a failure', async () => {
  const cancelled = setup({ saveSelection: { kind: 'cancelled' } })
  assert.equal(await cancelled.files.saveSelection(), 'cancelled')
  assert.deepEqual(cancelled.status, [])
  const failed = setup({ saveSelection: new Error('disk is full') })
  assert.equal(await failed.files.saveSelection(), 'cancelled')
  assert.deepEqual(failed.status, ['Save failed: disk is full'])
})

test('export runs on the open file and shows a failure', async () => {
  const s = setup({ exportRejects: true })
  s.files.exportOpen(true)
  await new Promise((r) => setTimeout(r))
  assert.deepEqual(s.log, ['export a true'])
  assert.deepEqual(s.status, ['Export failed: no space'])
  const none = setup({ open: null })
  none.files.exportOpen(false)
  assert.deepEqual(none.log, [])
})

const three = [
  { id: 'a', name: 'Take 1' },
  { id: 'b', name: 'Take 2' },
  { id: 'c', name: 'Take 3' },
]

test('closing one selected file is Close File', async () => {
  const s = setup({ files: three })
  await s.files.closeFiles(['a'])
  assert.deepEqual(s.log, ['ask Take 1', 'stop', 'remove a', 'forget a', 'open b', 'fileOpened', 'render'])
})

test('with nothing selected, Close File closes the open file', async () => {
  const s = setup({ files: three })
  await s.files.closeFiles([])
  assert.deepEqual(s.log, ['ask Take 1', 'stop', 'remove a', 'forget a', 'open b', 'fileOpened', 'render'])
})

test('closing several files asks once, then removes each and opens the first file left', async () => {
  const s = setup({ files: three })
  await s.files.closeFiles(['a', 'b'])
  assert.deepEqual(s.log, [
    'ask Take 1,Take 2',
    'stop',
    'remove a',
    'forget a',
    'remove b',
    'forget b',
    'open c',
    'fileOpened',
    'render',
  ])
})

test('closing several files that leave the open one keeps it open', async () => {
  const s = setup({ files: three })
  await s.files.closeFiles(['b', 'c'])
  assert.deepEqual(s.log, ['ask Take 2,Take 3', 'stop', 'remove b', 'forget b', 'remove c', 'forget c', 'render'])
})

test('Cancel on the prompt for several files closes nothing', async () => {
  const s = setup({ files: three, choice: 'cancel' })
  await s.files.closeFiles(['a', 'b'])
  assert.deepEqual(s.log, ['ask Take 1,Take 2'])
})

test('Yes saves every file first, reports it, and closes none when the save is cancelled', async () => {
  const saved = setup({ files: three, choice: 'save' })
  await saved.files.closeFiles(['b', 'c'])
  assert.deepEqual(saved.log, [
    'ask Take 2,Take 3',
    'stop',
    'saveMany b,c',
    'remove b',
    'forget b',
    'remove c',
    'forget c',
    'render',
  ])
  assert.equal(saved.status.at(-1), 'Saved 2 to “Out”.')
  const kept = setup({ files: three, choice: 'save', saveCancels: 'c' })
  await kept.files.closeFiles(['b', 'c'])
  assert.deepEqual(kept.log, ['ask Take 2,Take 3', 'stop', 'saveMany b,c'])
  assert.equal(kept.status.at(-1), 'Nothing was closed.')
})

test('the status counts saves to disk and downloads', async () => {
  const s = setup({ files: three, choice: 'save', many: { kind: 'saved', written: 1, downloaded: 2, folder: null } })
  await s.files.closeFiles(['a', 'b', 'c'])
  assert.equal(s.status.at(-1), 'Saved 1 to disk, downloaded 2.')
  const both = setup({
    files: three,
    choice: 'save',
    many: { kind: 'saved', written: 1, downloaded: 0, folder: { name: 'Takes', count: 2 } },
  })
  await both.files.closeFiles(['a', 'b', 'c'])
  assert.equal(both.status.at(-1), 'Saved 2 to “Takes”, saved 1 to disk.')
  const d = setup({ files: three, choice: 'save', many: { kind: 'saved', written: 0, downloaded: 2, folder: null } })
  await d.files.closeFiles(['b', 'c'])
  assert.equal(d.status.at(-1), 'Downloaded 2.')
})

test('closing several files skips ids that are gone, and waits while a take records', async () => {
  const gone = setup({ files: three })
  await gone.files.closeFiles(['x', 'y'])
  assert.deepEqual(gone.log, [])
  const rec = setup({ files: three, recording: true })
  await rec.files.closeFiles(['b', 'c'])
  assert.deepEqual(rec.log, [])
  assert.deepEqual(rec.status, ['Stop recording before closing files.'])
})

test('a save that fails keeps its reason and closes nothing', async () => {
  const s = setup({ files: three, choice: 'save', saveThrows: 'c' })
  await s.files.closeFiles(['b', 'c'])
  assert.deepEqual(s.log, ['ask Take 2,Take 3', 'stop', 'saveMany b,c'])
  assert.equal(
    s.status.at(-1),
    'Save failed: Must be handling a user gesture to show a file picker. Nothing was closed.',
  )
})

test('the list redraws even when a remove fails partway', async () => {
  const s = setup({ files: three, removeThrows: 'c' })
  await assert.rejects(s.files.closeFiles(['b', 'c']), /quota/)
  assert.deepEqual(s.log, ['ask Take 2,Take 3', 'stop', 'remove b', 'forget b', 'remove c', 'render'])
})

test('an insert recording started while one file is removed stops the close there', async () => {
  const s = setup({ files: three, takeStartsRemoving: 'b' })
  await s.files.closeFiles(['b', 'c'])
  assert.deepEqual(s.log, ['ask Take 2,Take 3', 'stop', 'remove b', 'forget b', 'render'])
  assert.deepEqual(s.status, ['Stop recording before closing files.'])
})

/** File commands over a session with files `a` and `b` whose `open` rejects with `error`. */
function failingOpen(error: Error) {
  const deps = {
    session: {
      openFile: { id: 'a', name: 'Intro' },
      files: [
        { id: 'a', name: 'Intro' },
        { id: 'b', name: 'Outro' },
      ],
      open: async () => {
        throw error
      },
    },
    stopPlayback: () => {},
  }
  return createFileCommands(deps as unknown as FileCommandsDeps)
}

test('a file that cannot open while the open one is unsaved names both', async () => {
  const files = failingOpen(new UnsavedFileError('Intro', new Error('full')))
  await assert.rejects(files.open('b'), { message: 'Couldn’t open “Outro”: “Intro” isn’t saved.' })
})

test('a file that cannot open for another reason keeps its own error', async () => {
  const error = new Error('The file could not be read.')
  await assert.rejects(failingOpen(error).open('b'), (e) => e === error)
})
