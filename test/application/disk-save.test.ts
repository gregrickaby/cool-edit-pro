import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DiskSaver, isWavName } from '../../src/application/disk-save.ts'
import type { DiskFile, DiskFiles, DiskPick, DiskSaveResult } from '../../src/application/ports.ts'
import type { Audio } from '../../src/domain/audio.ts'

const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array([0.5])] }

function setup(opts: { pick?: DiskPick | null; saveAs?: DiskSaveResult | null } = {}) {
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
  }
  const session = {
    openId: null as string | null,
    importFile: async (name: string, bytes: ArrayBuffer) => {
      log.push(`import ${name} ${bytes.byteLength}`)
      session.openId = 'id-1'
      return name.replace(/\.[^.]+$/, '')
    },
    savedAudio: async (id: string) => (id === 'id-1' ? { name: 'Take 1', audio } : null),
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
