import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createPendingWrites, type PendingWrites } from '../../../src/application/pending-writes.ts'
import { createBatchController, type BatchControllerDeps } from '../../../src/presentation/scripts/batch-controller.ts'
import type { BatchRequest } from '../../../src/presentation/scripts/batch-dialog.ts'

const noop = () => {}

/** Holds whoever calls `wait` until the test calls `release`. `reached` resolves once they are there. */
function gate() {
  let arrive: () => void = noop
  let release: () => void = noop
  const reached = new Promise<void>((r) => (arrive = r))
  const released = new Promise<void>((r) => (release = r))
  return {
    reached,
    release: () => release(),
    wait() {
      arrive()
      return released
    },
  }
}

/** A batch of one file through a script with no steps, saved as Opus into a folder. */
function batchRun(writes: PendingWrites, encode: () => Promise<void>, write: () => Promise<void>) {
  const status: string[] = []
  const importing: boolean[] = []
  const session = {
    busy: false,
    openId: null as string | null,
    files: [],
    editor: { audio: {} },
    importFile: async () => {
      importing.push(writes.pending)
      session.openId = 'temp'
      return { id: 'temp', opened: true }
    },
    removeFile: async () => {},
    open: async () => true,
  }
  const batch = createBatchController({
    session,
    scriptsSession: { title: '', pending: null, playing: false },
    sessionFiles: { write },
    scriptHostDeps: {
      alert: () => {},
      state: () => ({
        hasWave: true,
        hasSelection: false,
        rate: 48000,
        length: 1,
        selStart: 0,
        selLength: 0,
        cursor: 0,
      }),
    },
    multitrackShown: () => false,
    encode: async () => {
      await encode()
      return new Uint8Array([1])
    },
    stopPlayback: () => {},
    openProcessing: () => ({ progress: () => {}, close: () => {} }),
    fileOpened: () => {},
    render: () => {},
    refreshScripts: () => {},
    setStatus: (text: string) => void status.push(text),
    writes,
  } as unknown as BatchControllerDeps)
  const request = {
    script: { title: 'Fade', mode: 2, steps: [] },
    files: [{ name: 'x.wav', read: async () => new Uint8Array(1) }],
    template: '*.opus',
    format: { codec: 'opus' },
    folder: { name: 'Out' },
    overwrite: true,
  } as unknown as BatchRequest
  return { done: () => batch.start(request), status, importing }
}

test('a batch output is pending from its encoding until it is written', async () => {
  const writes = createPendingWrites()
  const encoding = gate()
  const writing = gate()
  const run = batchRun(
    writes,
    () => encoding.wait(),
    () => writing.wait(),
  )
  const done = run.done()
  await encoding.reached
  // Opening the source is not part of the output's write.
  assert.deepEqual(run.importing, [false])
  assert.equal(writes.pending, true)
  encoding.release()
  await writing.reached
  assert.equal(writes.pending, true)
  writing.release()
  await done
  assert.equal(writes.pending, false)
})

test('a batch output whose write fails leaves nothing pending', async () => {
  const writes = createPendingWrites()
  const samples: boolean[] = []
  const run = batchRun(
    writes,
    async () => {},
    async () => {
      samples.push(writes.pending)
      throw new Error('disk full')
    },
  )
  await run.done()
  assert.deepEqual(samples, [true])
  assert.ok(run.status.some((s) => s.includes('disk full')))
  assert.equal(writes.pending, false)
})
