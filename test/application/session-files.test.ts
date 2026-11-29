import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Multitrack } from '../../src/application/multitrack.ts'
import type { SesPick, SessionFiles, SessionFolder } from '../../src/application/ports.ts'
import { SessionDisk, sesFileName } from '../../src/application/session-files.ts'
import type { Audio } from '../../src/domain/audio.ts'

const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array([0.5, -0.5])] }

/** A Multitrack with one block reading a file called Take.wav. */
function withBlock(): Multitrack {
  const m = new Multitrack()
  m.insert('f1', 'Take.wav', audio)
  return m
}

interface Opts {
  folders?: boolean
  ses?: SesPick | null
  folderFiles?: Record<string, Uint8Array> | null
  name?: string | null
  replace?: boolean
  addFileFails?: boolean
}

function setup(m: Multitrack, o: Opts = {}) {
  const log: string[] = []
  const written = new Map<string, Uint8Array>()
  const files: SessionFiles = {
    folders: o.folders ?? true,
    pickSes: async (max, waveMax) => {
      log.push(`pickSes ${max} ${waveMax}`)
      return o.ses ?? null
    },
    openFolder: async (startIn, writable) => {
      log.push(`openFolder ${String(startIn)} ${writable}`)
      return o.folderFiles === null ? null : { name: 'Songs' }
    },
    list: async () => Object.keys(o.folderFiles ?? {}),
    read: async (_f: SessionFolder, name: string, max: number) => {
      log.push(`read ${name} ${max}`)
      return (o.folderFiles ?? {})[name]!
    },
    write: async (_f, name, bytes) => {
      log.push(`write ${name}`)
      written.set(name, bytes)
    },
    download: (name) => log.push(`download ${name}`),
  }
  const disk = new SessionDisk({
    files,
    multitrack: m,
    decode: async (bytes) => {
      if (bytes.byteLength === 0) throw new Error('bad')
      return audio
    },
    encode: () => new Uint8Array([9]),
    askName: (d) => {
      log.push(`askName ${d}`)
      return o.name === undefined ? d : o.name
    },
    confirmReplace: (n) => {
      log.push(`confirm ${n}`)
      return o.replace ?? true
    },
    newId: (() => {
      let n = 0
      return () => `id-${n++}`
    })(),
    addFile: async (name) => {
      log.push(`addFile ${name}`)
      if (o.addFileFails) throw new Error('quota')
      return `file-${name}`
    },
    sesMaxBytes: 100,
    waveMaxBytes: 200,
  })
  return { disk, log, written }
}

/** A saved session's `.ses` bytes, naming Take.wav. */
function sesBytes(): Uint8Array {
  return withBlock().saveSession().ses
}

const wave = new Uint8Array([1, 2, 3])

test('sesFileName adds .ses and refuses an empty name', () => {
  assert.equal(sesFileName('Mix'), 'Mix.ses')
  assert.equal(sesFileName(' Mix.SES '), 'Mix.SES')
  assert.equal(sesFileName('  '), null)
  assert.equal(sesFileName(null), null)
})

test('open: a cancelled pick changes nothing', async () => {
  const { disk, log } = setup(new Multitrack())
  assert.deepEqual(await disk.open(), { kind: 'cancelled' })
  assert.deepEqual(log, ['pickSes 100 200'])
})

test('open: asks for the folder beside the .ses and reads only the waves it names, case aside', async () => {
  const m = new Multitrack()
  const { disk, log } = setup(m, {
    ses: { name: 'Song.ses', bytes: sesBytes(), token: 'T', extras: [] },
    folderFiles: { 'TAKE.WAV': wave, 'other.wav': wave },
  })
  const r = await disk.open()
  assert.deepEqual(r, { kind: 'opened', name: 'Song.ses', missing: [], folder: true })
  assert.deepEqual(log, ['pickSes 100 200', 'openFolder T false', 'read TAKE.WAV 200', 'addFile TAKE'])
  assert.equal(m.session.tracks[0]!.blocks.length, 1)
  assert.equal(m.session.tracks[0]!.blocks[0]!.source, 'file-TAKE')
})

test('open: cancelling the folder opens the session with its waves missing', async () => {
  const m = new Multitrack()
  const { disk } = setup(m, {
    ses: { name: 'Song.ses', bytes: sesBytes(), token: 'T', extras: [] },
    folderFiles: null,
  })
  const r = await disk.open()
  assert.deepEqual(r, { kind: 'opened', name: 'Song.ses', missing: ['Take.wav'], folder: false })
})

test('open: a wave that does not decode, or is absent, is missing', async () => {
  const { disk } = setup(new Multitrack(), {
    ses: { name: 'Song.ses', bytes: sesBytes(), token: 'T', extras: [] },
    folderFiles: { 'take.wav': new Uint8Array() },
  })
  const r = await disk.open()
  assert.equal(r.kind === 'opened' && r.missing.join(), 'Take.wav')
})

test('open: a bad .ses throws and leaves the session alone', async () => {
  const m = withBlock()
  const { disk } = setup(m, { ses: { name: 'x.ses', bytes: new Uint8Array(20), extras: [] } })
  await assert.rejects(disk.open())
  assert.equal(m.session.tracks[0]!.blocks.length, 1)
})

test('open: without folder access the waves picked with the .ses are used', async () => {
  const m = new Multitrack()
  const { disk, log } = setup(m, {
    folders: false,
    ses: { name: 'Song.ses', bytes: sesBytes(), extras: [{ name: 'take.wav', bytes: wave }] },
  })
  const r = await disk.open()
  assert.deepEqual(r, { kind: 'opened', name: 'Song.ses', missing: [], folder: false })
  assert.deepEqual(log, ['pickSes 100 200', 'addFile take'])
})

test('save: asks for the folder first, while the click still lets a picker open, then the name, and writes the waves and the .ses', async () => {
  const { disk, log, written } = setup(withBlock(), { name: 'Mix' })
  const r = await disk.save()
  assert.deepEqual(r, { kind: 'written', name: 'Mix.ses', folder: 'Songs', waves: 1 })
  assert.deepEqual(log, ['openFolder undefined true', 'askName Untitled.ses', 'write Take.wav', 'write Mix.ses'])
  assert.deepEqual([...written.keys()], ['Take.wav', 'Mix.ses'])
})

test('save: cancelling the name or the folder writes nothing', async () => {
  const a = setup(withBlock(), { name: '' })
  assert.deepEqual(await a.disk.save(), { kind: 'cancelled' })
  assert.deepEqual(a.log, ['openFolder undefined true', 'askName Untitled.ses'])
  const b = setup(withBlock(), { name: 'Mix', folderFiles: null })
  assert.deepEqual(await b.disk.save(), { kind: 'cancelled' })
  assert.deepEqual(b.log, ['openFolder undefined true'])
  assert.equal(b.written.size, 0)
})

test('save: waves avoid names already in the folder', async () => {
  const { disk, written } = setup(withBlock(), { name: 'Mix', folderFiles: { 'take.wav': wave } })
  await disk.save()
  assert.deepEqual([...written.keys()], ['Take (2).wav', 'Mix.ses'])
})

test('save: an existing .ses is replaced after a confirm, with same-named waves', async () => {
  const { disk, log, written } = setup(withBlock(), {
    name: 'Mix',
    folderFiles: { 'mix.ses': wave, 'Take.wav': wave },
  })
  await disk.save()
  assert.ok(log.includes('confirm Mix.ses'))
  assert.deepEqual([...written.keys()], ['Take.wav', 'Mix.ses'])
})

test('save: declining the replace writes nothing', async () => {
  const { disk, written } = setup(withBlock(), { name: 'Mix', folderFiles: { 'Mix.ses': wave }, replace: false })
  assert.deepEqual(await disk.save(), { kind: 'cancelled' })
  assert.equal(written.size, 0)
})

test('save: the name offered is the one last opened or saved', async () => {
  const m = new Multitrack()
  const { disk, log } = setup(m, {
    ses: { name: 'Song.ses', bytes: sesBytes(), token: 'T', extras: [] },
    folderFiles: { 'Take.wav': wave },
  })
  await disk.open()
  assert.equal(disk.name, 'Song.ses')
  assert.equal(m.sessionName, 'Song.ses')
  await disk.save()
  assert.ok(log.includes('askName Song.ses'))
})

test('save: the session keeps the name it was saved as, so a reload offers it again', async () => {
  const m = withBlock()
  await setup(m, { name: 'Mix' }).disk.save()
  assert.equal(m.sessionName, 'Mix.ses')
  assert.equal(setup(m).disk.name, 'Mix.ses')
})

test('save: without folder access it downloads the .ses and the waves', async () => {
  const { disk, log } = setup(withBlock(), { folders: false })
  assert.deepEqual(await disk.save(), { kind: 'downloaded', name: 'Untitled.ses', waves: 1 })
  assert.deepEqual(log, ['download Untitled.ses', 'download Take.wav'])
})

test('open: adds only the waves the .ses names to the Files list, not other picked files or missing ones', async () => {
  const { disk, log } = setup(new Multitrack(), {
    folders: false,
    ses: {
      name: 'Song.ses',
      bytes: sesBytes(),
      extras: [
        { name: 'Take.wav', bytes: wave },
        { name: 'Extra.wav', bytes: wave },
      ],
    },
  })
  await disk.open()
  assert.deepEqual(
    log.filter((l) => l.startsWith('addFile')),
    ['addFile Take'],
  )
})

test("open: a wave the Files list can't take still opens, unlinked, and is reported", async () => {
  const m = new Multitrack()
  const { disk } = setup(m, {
    ses: { name: 'Song.ses', bytes: sesBytes(), token: 'T', extras: [] },
    folderFiles: { 'Take.wav': wave },
    addFileFails: true,
  })
  const r = await disk.open()
  assert.deepEqual(r, { kind: 'opened', name: 'Song.ses', missing: [], folder: true, unlinked: ['Take.wav'] })
  assert.equal(m.session.tracks[0]!.blocks.length, 1)
})

test('open: two picked waves whose names differ only in case add one file', async () => {
  const { disk, log } = setup(new Multitrack(), {
    folders: false,
    ses: {
      name: 'Song.ses',
      bytes: sesBytes(),
      extras: [
        { name: 'Take.wav', bytes: wave },
        { name: 'take.wav', bytes: wave },
      ],
    },
  })
  await disk.open()
  assert.equal(log.filter((l) => l.startsWith('addFile')).length, 1)
})
