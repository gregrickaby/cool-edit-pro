import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBatchController, type BatchControllerDeps } from '../../../src/presentation/scripts/batch-controller.ts'
import { SCRIPT_EDIT_VIEW_ONLY } from '../../../src/presentation/scripts/scripts-model.ts'
import type { BatchRequest } from '../../../src/presentation/scripts/batch-dialog.ts'

function setup(over: { shown?: boolean; busy?: boolean; playing?: boolean } = {}) {
  const status: string[] = []
  let stopped = 0
  const scriptsSession = { title: '', pending: null, playing: over.playing ?? false }
  const deps = {
    session: { busy: over.busy ?? false },
    scriptsSession,
    multitrackShown: () => over.shown ?? false,
    stopPlayback: () => void stopped++,
    setStatus: (text: string) => void status.push(text),
  } as unknown as BatchControllerDeps
  return { batch: createBatchController(deps), status, scriptsSession, stopped: () => stopped }
}

const request = { script: { title: 'Fade' }, files: [], template: '' } as unknown as BatchRequest

test('start refuses in the Multitrack View', async () => {
  const t = setup({ shown: true })
  await t.batch.start(request)
  assert.deepEqual(t.status, [SCRIPT_EDIT_VIEW_ONLY])
  assert.equal(t.stopped(), 0)
})

test('start refuses while an effect is running', async () => {
  const t = setup({ busy: true })
  await t.batch.start(request)
  assert.deepEqual(t.status, ['Wait for the running effect or script.'])
  assert.equal(t.scriptsSession.playing, false)
})

test('start refuses while a script is playing, and leaves it playing', async () => {
  const t = setup({ playing: true })
  await t.batch.start(request)
  assert.deepEqual(t.status, ['Wait for the running effect or script.'])
  assert.equal(t.scriptsSession.playing, true)
})

test('abort with no batch running does nothing', () => {
  assert.doesNotThrow(() => setup().batch.abort())
})

function runSetup(opts: { openFails?: boolean } = {}) {
  const status: string[] = []
  const opened: string[] = []
  const calls: string[] = []
  let closedProcessing = 0
  const session = {
    busy: false,
    openId: 'before' as string | null,
    files: [{ id: 'first' }],
    open: async (id: string) => {
      if (opts.openFails) throw new Error('disk gone')
      opened.push(id)
      return true
    },
  }
  const scriptsSession = { title: '', pending: null, playing: false }
  const deps = {
    session,
    scriptsSession,
    sessionFiles: {},
    scriptHostDeps: { alert: () => {} },
    multitrackShown: () => false,
    stopPlayback: () => {},
    openProcessing: () => ({ progress: () => {}, close: () => void closedProcessing++ }),
    fileOpened: () => void calls.push('fileOpened'),
    render: () => void calls.push('render'),
    refreshScripts: () => void calls.push('refreshScripts'),
    setStatus: (text: string) => void status.push(text),
  } as unknown as BatchControllerDeps
  const empty = {
    script: { title: 'Fade', lines: [] },
    files: [],
    template: '*.wav',
    format: {},
    folder: null,
    overwrite: false,
  }
  return {
    batch: createBatchController(deps),
    request: empty as unknown as BatchRequest,
    status,
    opened,
    calls,
    scriptsSession,
    closed: () => closedProcessing,
  }
}

test('a finished batch closes its window, clears playing, and reopens the file that was open', async () => {
  const t = runSetup()
  await t.batch.start(t.request)
  assert.equal(t.closed(), 1)
  assert.equal(t.scriptsSession.playing, false)
  assert.deepEqual(t.opened, ['before'])
  assert.deepEqual(t.calls, ['refreshScripts', 'fileOpened', 'render', 'refreshScripts'])
})

test('a finished batch can be followed by another', async () => {
  const t = runSetup()
  await t.batch.start(t.request)
  t.status.length = 0
  await t.batch.start(t.request)
  assert.ok(!t.status.includes('Wait for the running effect or script.'))
  assert.equal(t.closed(), 2)
})

test('a failed reopen is reported and the batch still cleans up', async () => {
  const t = runSetup({ openFails: true })
  await t.batch.start(t.request)
  assert.ok(t.status.includes("Couldn't reopen the file: disk gone"))
  assert.equal(t.scriptsSession.playing, false)
  assert.equal(t.closed(), 1)
})

test('a file imported but not opened is not saved or closed in place of the open one', async () => {
  const log: string[] = []
  const session = {
    busy: false,
    openId: 'mine',
    files: [],
    editor: { audio: {} },
    importFile: async () => ({ name: 'x', id: 'new', opened: false }),
    removeFile: async (id: string) => void log.push(`remove ${id}`),
    open: async () => false,
  }
  const batch = createBatchController({
    session,
    scriptsSession: { title: '', pending: null, playing: false },
    sessionFiles: { download: (name: string) => void log.push(`download ${name}`) },
    scriptHostDeps: { alert: () => {} },
    multitrackShown: () => false,
    encodeWav: () => new Uint8Array(),
    stopPlayback: () => {},
    openProcessing: () => ({ progress: () => {}, close: () => {} }),
    fileOpened: () => {},
    render: () => {},
    refreshScripts: () => {},
    setStatus: () => {},
  } as unknown as BatchControllerDeps)
  await batch.start({
    script: { title: 'Fade', lines: [] },
    files: [{ name: 'x.wav', read: async () => new Uint8Array(1) }],
    template: '*.wav',
    format: {},
    folder: null,
    overwrite: false,
  } as unknown as BatchRequest)
  assert.deepEqual(log, [])
})
