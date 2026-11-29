import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { HandleLike } from '../../src/infrastructure/disk-files.ts'
import {
  createSessionFiles,
  type DirHandleLike,
  type SessionFallback,
  type SessionHost,
} from '../../src/infrastructure/session-files.ts'

const abort = () => Object.assign(new Error('cancelled'), { name: 'AbortError' })

function fileHandle(name: string, content = new Uint8Array([1, 2, 3])) {
  const state = { written: null as ArrayBuffer | null, closed: false, aborted: false, fail: false }
  const handle: HandleLike = {
    name,
    getFile: async () => ({ size: content.length, arrayBuffer: async () => content.slice().buffer as ArrayBuffer }),
    createWritable: async () => ({
      write: async (d) => {
        if (state.fail) throw new Error('disk full')
        state.written = d
      },
      close: async () => {
        state.closed = true
      },
      abort: async () => {
        state.aborted = true
      },
    }),
  }
  return { handle, state }
}

function fakeDir(name: string, names: Record<string, 'file' | 'directory'>) {
  const created: { name: string; create?: boolean }[] = []
  const handles = new Map<string, ReturnType<typeof fileHandle>>()
  const dir: DirHandleLike = {
    name,
    async *entries() {
      for (const [n, kind] of Object.entries(names)) yield [n, { kind }]
    },
    getFileHandle: async (n, options) => {
      created.push({ name: n, create: options?.create })
      let h = handles.get(n)
      if (!h) handles.set(n, (h = fileHandle(n)))
      return h.handle
    },
  }
  return { dir, created, handles }
}

function fallback() {
  const log: string[] = []
  const fb: SessionFallback = {
    pickAll: async () => [
      { name: 'a.ses', bytes: new Uint8Array([1]) },
      { name: 'b.wav', bytes: new Uint8Array([2]) },
    ],
    download: (n) => log.push(`download ${n}`),
  }
  return { fb, log }
}

test('without the API, pickSes uses the picked files and save downloads', async () => {
  const { fb, log } = fallback()
  const files = createSessionFiles({}, fb)
  assert.equal(files.folders, false)
  const pick = await files.pickSes(100, 1000)
  assert.equal(pick?.name, 'a.ses')
  assert.deepEqual(
    pick?.extras.map((e) => e.name),
    ['b.wav'],
  )
  assert.equal(await files.openFolder(undefined, true), null)
  files.download('x.ses', new Uint8Array())
  assert.deepEqual(log, ['download x.ses'])
})

test('fallback pickSes caps the picked files at the wave limit and the .ses at its own', async () => {
  let asked = 0
  const fb: SessionFallback = {
    pickAll: async (max) => {
      asked = max
      return [{ name: 'a.ses', bytes: new Uint8Array(20) }]
    },
    download: () => {},
  }
  const files = createSessionFiles({}, fb)
  await files.pickSes(50, 1000)
  assert.equal(asked, 1000)
  await assert.rejects(files.pickSes(10, 1000), /too large/)
})

test('fallback pickSes refuses a pick with no .ses', async () => {
  const fb: SessionFallback = { pickAll: async () => [{ name: 'b.wav', bytes: new Uint8Array() }], download: () => {} }
  await assert.rejects(createSessionFiles({}, fb).pickSes(100, 1000), /\.ses/)
})

test('pickSes reads the file, keeps its handle, and treats abort as cancel', async () => {
  const { handle } = fileHandle('Song.ses')
  const host: SessionHost = {
    showOpenFilePicker: async () => [handle],
    showDirectoryPicker: async () => fakeDir('d', {}).dir,
  }
  const files = createSessionFiles(host, fallback().fb)
  const pick = await files.pickSes(100, 1000)
  assert.equal(pick?.token, handle)
  assert.deepEqual([...pick!.bytes], [1, 2, 3])
  await assert.rejects(files.pickSes(2, 1000), /too large/)
  host.showOpenFilePicker = async () => {
    throw abort()
  }
  assert.equal(await files.pickSes(100, 1000), null)
})

test('openFolder passes the mode and startIn, and treats abort as cancel', async () => {
  const seen: unknown[] = []
  const d = fakeDir('Songs', {})
  const host: SessionHost = {
    showOpenFilePicker: async () => [],
    showDirectoryPicker: async (o) => {
      seen.push(o)
      return d.dir
    },
  }
  const files = createSessionFiles(host, fallback().fb)
  const folder = await files.openFolder('H', false)
  assert.equal(folder?.name, 'Songs')
  await files.openFolder(undefined, true)
  assert.deepEqual(seen, [{ mode: 'read', startIn: 'H' }, { mode: 'readwrite' }])
  host.showDirectoryPicker = async () => {
    throw abort()
  }
  assert.equal(await files.openFolder(undefined, true), null)
})

test('list returns file names only, read caps the size, and write creates and aborts on failure', async () => {
  const d = fakeDir('Songs', { 'a.wav': 'file', sub: 'directory', 'b.ses': 'file' })
  const host: SessionHost = { showOpenFilePicker: async () => [], showDirectoryPicker: async () => d.dir }
  const files = createSessionFiles(host, fallback().fb)
  const folder = (await files.openFolder(undefined, true))!
  assert.deepEqual(await files.list(folder), ['a.wav', 'b.ses'])
  assert.deepEqual([...(await files.read(folder, 'a.wav', 10))], [1, 2, 3])
  await assert.rejects(files.read(folder, 'a.wav', 2), /too large/)
  await files.write(folder, 'new.wav', new Uint8Array([5, 6]))
  const h = d.handles.get('new.wav')!
  assert.deepEqual([...new Uint8Array(h.state.written!)], [5, 6])
  assert.ok(h.state.closed)
  assert.deepEqual(d.created.at(-1), { name: 'new.wav', create: true })
  h.state.fail = true
  await assert.rejects(files.write(folder, 'new.wav', new Uint8Array([1])), /disk full/)
  assert.ok(h.state.aborted)
})
