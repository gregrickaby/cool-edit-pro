import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DiskSaver, isWavName } from '../../src/application/disk-save.ts'
import { Session } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'
import type { DiskFile, DiskFiles, DiskPick, DiskSaveResult } from '../../src/application/ports.ts'
import type { Audio } from '../../src/domain/audio.ts'

const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array([0.5])] }

function setup(
  opts: {
    pick?: DiskPick | null
    saveAs?: DiskSaveResult | null
    folders?: boolean
    folder?: string | null
    selectionName?: string
  } = {},
) {
  const log: string[] = []
  const written: { file: DiskFile; audio: Audio }[] = []
  const disk: DiskFiles = {
    pick: async (max) => {
      log.push(`pick ${max}`)
      return opts.pick ?? null
    },
    write: async (file, a) => {
      log.push(`write ${file.name}`)
      written.push({ file, audio: a })
    },
    saveAs: async (name) => {
      log.push(`saveAs ${name}`)
      return opts.saveAs ?? null
    },
    canSaveToFolder: opts.folders ?? false,
    saveToFolder: async (files) => {
      log.push(`folder ${files.map((f) => f.name).join(',')}`)
      for (const f of files) if (!(await f.load())) throw new Error(`${f.name} is gone`)
      return opts.folder === undefined ? 'Out' : opts.folder
    },
  }
  const session = {
    openId: null as string | null,
    files: ['id-1', 'id-2', 'id-3'].map((id) => ({ id, name: `Take ${id.slice(3)}` })),
    importFile: async (name: string, bytes: ArrayBuffer) => {
      log.push(`import ${name} ${bytes.byteLength}`)
      session.openId = 'id-1'
      return { name: name.replace(/\.[^.]+$/, ''), id: 'id-1', opened: true }
    },
    savedAudio: async (id: string) => (id.startsWith('id-') ? { name: `Take ${id.slice(3)}`, audio } : null),
    selectionAudio: () => (opts.selectionName ? { name: opts.selectionName, audio } : null),
  }
  return { saver: new DiskSaver(disk, session, 1000), log, written }
}

const disk = (name: string): DiskFile => ({ name })

test('isWavName matches .wav in any case only', () => {
  assert.ok(isWavName('a.wav'))
  assert.ok(isWavName('A.WAV'))
  assert.ok(!isWavName('a.mp3'))
  assert.ok(!isWavName('wav'))
})

test('open cancelled imports nothing', async () => {
  const { saver, log } = setup({ pick: null })
  assert.deepEqual(await saver.open(), { kind: 'cancelled' })
  assert.deepEqual(log, ['pick 1000'])
})

test('open imports the bytes and remembers the disk file of a WAV', async () => {
  const { saver, log } = setup({
    pick: { name: 'a.wav', bytes: new Uint8Array([1, 2, 3]), file: disk('a.wav'), exact: true },
  })
  assert.deepEqual(await saver.open(), { kind: 'opened', name: 'a' })
  assert.deepEqual(log, ['pick 1000', 'import a.wav 3'])
  assert.equal(saver.sourceOf('id-1')?.name, 'a.wav')
})

test('open copies only the picked bytes out of a larger buffer', async () => {
  const big = new Uint8Array([9, 9, 1, 2, 9])
  const { saver, log } = setup({ pick: { name: 'a.wav', bytes: big.subarray(2, 4), file: null, exact: false } })
  await saver.open()
  assert.equal(log[1], 'import a.wav 2')
})

test('open remembers nothing without a disk file, or for a non-WAV', async () => {
  const a = setup({ pick: { name: 'a.wav', bytes: new Uint8Array(1), file: null, exact: false } })
  await a.saver.open()
  assert.equal(a.saver.sourceOf('id-1'), undefined)
  const b = setup({ pick: { name: 'a.mp3', bytes: new Uint8Array(1), file: disk('a.mp3'), exact: true } })
  await b.saver.open()
  assert.equal(b.saver.sourceOf('id-1'), undefined)
})

test('open remembers nothing for a WAV that would not save back as it was, such as 24-bit or 4 channels', async () => {
  const { saver } = setup({ pick: { name: 'a.wav', bytes: new Uint8Array(1), file: disk('a.wav'), exact: false } })
  await saver.open()
  assert.equal(saver.sourceOf('id-1'), undefined)
})

test('save writes back to the remembered file', async () => {
  const { saver, log, written } = setup({
    pick: { name: 'a.wav', bytes: new Uint8Array(1), file: disk('a.wav'), exact: true },
  })
  await saver.open()
  assert.deepEqual(await saver.save('id-1', 'save'), { kind: 'written', name: 'a.wav' })
  assert.deepEqual(log.slice(2), ['write a.wav'])
  assert.equal(written[0]?.audio, audio)
})

test('save with no remembered file asks like Save As and remembers the answer', async () => {
  const { saver, log } = setup({ saveAs: { kind: 'disk', file: disk('out.wav') } })
  assert.deepEqual(await saver.save('id-1', 'save'), { kind: 'written', name: 'out.wav' })
  assert.deepEqual(log, ['saveAs Take 1.wav'])
  await saver.save('id-1', 'save')
  assert.deepEqual(log, ['saveAs Take 1.wav', 'write out.wav'])
})

test('save as always asks and replaces the remembered file', async () => {
  const { saver, log } = setup({
    pick: { name: 'a.wav', bytes: new Uint8Array(1), file: disk('a.wav'), exact: true },
    saveAs: { kind: 'disk', file: disk('b.wav') },
  })
  await saver.open()
  assert.deepEqual(await saver.save('id-1', 'save-as'), { kind: 'written', name: 'b.wav' })
  assert.equal(log.at(-1), 'saveAs Take 1.wav')
  assert.equal(saver.sourceOf('id-1')?.name, 'b.wav')
})

test('save copy as asks and leaves the remembered file alone', async () => {
  const { saver } = setup({
    pick: { name: 'a.wav', bytes: new Uint8Array(1), file: disk('a.wav'), exact: true },
    saveAs: { kind: 'disk', file: disk('copy.wav') },
  })
  await saver.open()
  await saver.save('id-1', 'save-copy')
  assert.equal(saver.sourceOf('id-1')?.name, 'a.wav')
})

test('a cancelled save changes nothing', async () => {
  const { saver } = setup({ saveAs: null })
  assert.deepEqual(await saver.save('id-1', 'save-as'), { kind: 'cancelled' })
  assert.equal(saver.sourceOf('id-1'), undefined)
})

test('a download is reported as one and remembers nothing', async () => {
  const { saver } = setup({ saveAs: { kind: 'download', name: 'Take 1.wav' } })
  assert.deepEqual(await saver.save('id-1', 'save'), { kind: 'downloaded', name: 'Take 1.wav' })
  assert.equal(saver.sourceOf('id-1'), undefined)
})

test('save selection keeps the whole 200-byte base name before selection.wav', async () => {
  const base = 'a'.repeat(200)
  const name = `${base} selection.wav`
  const { saver, log } = setup({
    selectionName: `${base}.wav`,
    saveAs: { kind: 'download', name },
  })
  assert.deepEqual(await saver.saveSelection(), { kind: 'downloaded', name })
  assert.deepEqual(log, [`saveAs ${name}`])
})

test('save selection suggests Untitled selection.wav for a file named .', async () => {
  const name = 'Untitled selection.wav'
  const { saver, log } = setup({ selectionName: '.', saveAs: { kind: 'download', name } })
  assert.deepEqual(await saver.saveSelection(), { kind: 'downloaded', name })
  assert.deepEqual(log, [`saveAs ${name}`])
})

test('a save target that is not a WAV is not remembered', async () => {
  const { saver } = setup({ saveAs: { kind: 'disk', file: disk('out.txt') } })
  await saver.save('id-1', 'save-as')
  assert.equal(saver.sourceOf('id-1'), undefined)
})

test('a file that is gone is cancelled, and forget drops the source', async () => {
  const { saver } = setup({ saveAs: { kind: 'disk', file: disk('out.wav') } })
  assert.deepEqual(await saver.save('nope', 'save'), { kind: 'cancelled' })
  await saver.save('id-1', 'save')
  saver.forget('id-1')
  assert.equal(saver.sourceOf('id-1'), undefined)
})

test('a compressed Save As is never remembered as the Save target', async () => {
  const { saver, log } = setup({ saveAs: { kind: 'disk', file: disk('a.opus') } })
  await saver.open().catch(() => {})
  assert.deepEqual(await saver.save('id-1', 'save-as'), { kind: 'written', name: 'a.opus' })
  assert.equal(saver.sourceOf('id-1'), undefined)
  await saver.save('id-1', 'save')
  assert.equal(log.filter((l) => l.startsWith('saveAs')).length, 2)
  assert.ok(!log.some((l) => l.startsWith('write')))
})

test('save many writes back files with a disk file, and asks once for a folder for the rest', async () => {
  const { saver, log } = setup({
    folders: true,
    pick: { name: 'a.wav', bytes: new Uint8Array([1]), file: disk('a.wav'), exact: true },
  })
  await saver.open()
  log.length = 0
  assert.deepEqual(await saver.saveMany(['id-1', 'id-2', 'id-3']), {
    kind: 'saved',
    written: 1,
    downloaded: 0,
    folder: { name: 'Out', count: 2 },
  })
  assert.deepEqual(log, ['folder Take 2,Take 3', 'write a.wav'])
})

test('save many asks like Save for a single file with no disk file', async () => {
  const { saver, log } = setup({ folders: true, saveAs: { kind: 'disk', file: disk('x.wav') } })
  assert.deepEqual(await saver.saveMany(['id-1']), { kind: 'saved', written: 1, downloaded: 0, folder: null })
  assert.deepEqual(log, ['saveAs Take 1.wav'])
})

test('save many without folder access saves each like Save, which downloads', async () => {
  const { saver, log } = setup({ saveAs: { kind: 'download', name: 'x.wav' } })
  assert.deepEqual(await saver.saveMany(['id-1', 'id-2']), { kind: 'saved', written: 0, downloaded: 2, folder: null })
  assert.deepEqual(log, ['saveAs Take 1.wav', 'saveAs Take 2.wav'])
})

test('save many stops at a cancelled folder or save, and writes nothing after', async () => {
  const folder = setup({ folders: true, folder: null })
  assert.deepEqual(await folder.saver.saveMany(['id-1', 'id-2']), { kind: 'cancelled' })
  const each = setup({ saveAs: null })
  assert.deepEqual(await each.saver.saveMany(['id-1', 'id-2']), { kind: 'cancelled' })
  assert.deepEqual(each.log, ['saveAs Take 1.wav'])
})

test('save many fails when a file is gone', async () => {
  const { saver } = setup({ folders: true })
  await assert.rejects(saver.saveMany(['id-1', 'nope']), /gone/)
})

test('a file stored but not opened, as an insert take started, keeps its own disk file', async () => {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const session = new Session({
    store,
    files: { decode: async () => audio, download: () => {} },
    runChain: async (data) => [...data],
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: audio.format,
  })
  const a = await session.create('A', audio)
  const create = store.create.bind(store)
  store.create = async (name, data) => {
    session.startTake('insert')
    return create(name, data)
  }
  const written: string[] = []
  const saver = new DiskSaver(
    {
      pick: async () => ({ name: 'x.wav', bytes: new Uint8Array(1), file: disk('x.wav'), exact: true }),
      write: async (file) => void written.push(file.name),
      saveAs: async () => null,
      canSaveToFolder: false,
      saveToFolder: async () => null,
    },
    session,
    1000,
  )
  assert.deepEqual(await saver.open(), { kind: 'added', name: 'x' })
  assert.equal(session.openId, a.id)
  assert.equal(saver.sourceOf(a.id), undefined)
  session.endTake()
  await saver.save(a.id, 'save')
  assert.deepEqual(written, [])
  const added = session.files.find((f) => f.id !== a.id)
  assert.equal(added && saver.sourceOf(added.id)?.name, 'x.wav')
})
