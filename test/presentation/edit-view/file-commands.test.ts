import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { OpenResult, SaveOutcome } from '../../../src/application/disk-save.ts'
import type { CloseChoice } from '../../../src/presentation/edit-view/close-prompt.ts'
import { createFileCommands, type FileCommandsDeps } from '../../../src/presentation/edit-view/file-commands.ts'

interface Fakes {
  open?: { id: string; name: string } | null
  opened?: boolean
  deleted?: boolean
  confirm?: boolean
  choice?: CloseChoice
  save?: SaveOutcome | Error
  diskOpen?: OpenResult
  exportRejects?: boolean
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const status: string[] = []
  const open = f.open === undefined ? { id: 'a', name: 'Take 1' } : f.open
  const deps = {
    session: {
      openFile: open,
      openId: open?.id ?? null,
      open: async (id: string) => {
        log.push(`open ${id}`)
        return f.opened ?? true
      },
      deleteOpen: async () => {
        log.push('deleteOpen')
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
    askBeforeClose: async (name: string) => {
      log.push(`ask ${name}`)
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
  assert.deepEqual(s.log, ['ask Take 1', 'stop', 'deleteOpen', 'fileOpened', 'forget a', 'render'])
})

test('close saves first, and keeps the file when the save is cancelled', async () => {
  const saved = setup({ choice: 'save' })
  await saved.files.closeOpen()
  assert.deepEqual(saved.log, ['ask Take 1', 'stop', 'save a save', 'deleteOpen', 'fileOpened', 'forget a', 'render'])
  const kept = setup({ choice: 'save', save: { kind: 'cancelled' } })
  await kept.files.closeOpen()
  assert.deepEqual(kept.log, ['ask Take 1', 'stop', 'save a save'])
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
