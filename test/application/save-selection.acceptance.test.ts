import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DiskSaver } from '../../src/application/disk-save.ts'
import type { DiskFile, DiskFiles, DiskPick, DiskSaveResult } from '../../src/application/ports.ts'
import { Session } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'

const format: SampleFormat = { sampleRate: 44100, bits: 16, channels: 2 }

function stereo(left: readonly number[], right: readonly number[]): Audio {
  return { format, data: [new Float32Array(left), new Float32Array(right)] }
}

const fileAudio = () => stereo([1, 2, 3, 4, 5, 6, 7, 8], [11, 12, 13, 14, 15, 16, 17, 18])

interface SaveAsCall {
  suggestedName: string
  audio: Audio
}

function setup(
  opts: {
    pick?: DiskPick | null
    saveAs?: (suggestedName: string, audio: Audio) => Promise<DiskSaveResult | null>
  } = {},
) {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const session = new Session({
    store,
    files: { decode: async () => fileAudio(), download: () => {} },
    runChain: async (data) => [...data],
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: format,
  })
  const calls: SaveAsCall[] = []
  const written: { file: DiskFile; audio: Audio }[] = []
  const disk: DiskFiles = {
    pick: async () => opts.pick ?? null,
    write: async (file, audio) => void written.push({ file, audio }),
    saveAs: async (suggestedName, audio) => {
      calls.push({ suggestedName, audio })
      if (opts.saveAs) return opts.saveAs(suggestedName, audio)
      return { kind: 'disk', file: { name: suggestedName } }
    },
    canSaveToFolder: false,
    saveToFolder: async () => null,
  }
  const saver = new DiskSaver(disk, session, 1000)
  return { session, saver, calls, written }
}

test('saveSelection writes exactly the selected samples with the file format', async () => {
  const { session, saver, calls } = setup()
  await session.create('take', fileAudio())
  session.editor.select(2, 6)
  assert.deepEqual(await saver.saveSelection(), { kind: 'written', name: 'take selection.wav' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.suggestedName, 'take selection.wav')
  assert.deepEqual(calls[0]?.audio.format, format)
  assert.equal(calls[0]?.audio.data.length, 2)
  assert.deepEqual(Array.from(calls[0]?.audio.data[0] ?? []), [3, 4, 5, 6])
  assert.deepEqual(Array.from(calls[0]?.audio.data[1] ?? []), [13, 14, 15, 16])
})

test('saveSelection handles the first sample, the last sample and the whole file', async () => {
  const { session, saver, calls } = setup()
  await session.create('take', fileAudio())
  session.editor.select(0, 1)
  await saver.saveSelection()
  session.editor.select(7, 8)
  await saver.saveSelection()
  session.editor.select(0, 8)
  await saver.saveSelection()
  assert.deepEqual(
    calls.map((c) => c.audio.data.map((ch) => ch.length)),
    [
      [1, 1],
      [1, 1],
      [8, 8],
    ],
  )
  assert.deepEqual(Array.from(calls[0]?.audio.data[0] ?? []), [1])
  assert.deepEqual(Array.from(calls[0]?.audio.data[1] ?? []), [11])
  assert.deepEqual(Array.from(calls[1]?.audio.data[0] ?? []), [8])
  assert.deepEqual(Array.from(calls[1]?.audio.data[1] ?? []), [18])
  assert.deepEqual(Array.from(calls[2]?.audio.data[0] ?? []), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(Array.from(calls[2]?.audio.data[1] ?? []), [11, 12, 13, 14, 15, 16, 17, 18])
})

test('saveSelection includes an edit that is not saved yet', async () => {
  const { session, saver, calls } = setup()
  await session.create('take', stereo([1, 2, 3, 4, 5, 6], [11, 12, 13, 14, 15, 16]))
  session.editor.select(1, 3)
  session.editor.delete()
  session.editor.select(0, 3)
  assert.equal(session.savePending, true)
  await saver.saveSelection()
  assert.deepEqual(Array.from(calls[0]?.audio.data[0] ?? []), [1, 4, 5])
  assert.deepEqual(Array.from(calls[0]?.audio.data[1] ?? []), [11, 14, 15])
})

test('saveSelection saves only the edited channel when one channel is chosen', async () => {
  const { session, saver, calls } = setup()
  await session.create('take', stereo([1, 2, 3, 4], [11, 12, 13, 14]))
  session.editor.select(1, 3)
  session.editor.setChannel('left')
  await saver.saveSelection()
  session.editor.setChannel('right')
  await saver.saveSelection()
  assert.deepEqual(calls[0]?.audio.format, { sampleRate: 44100, bits: 16, channels: 1 })
  assert.deepEqual(
    calls[0]?.audio.data.map((ch) => Array.from(ch)),
    [[2, 3]],
  )
  assert.deepEqual(calls[1]?.audio.format, { sampleRate: 44100, bits: 16, channels: 1 })
  assert.deepEqual(
    calls[1]?.audio.data.map((ch) => Array.from(ch)),
    [[12, 13]],
  )
})

test('saveSelection leaves the open file, its undo and its dirty state alone', async () => {
  const { session, saver } = setup()
  await session.create('take', fileAudio())
  session.editor.select(1, 2)
  session.editor.delete()
  session.editor.select(4, 6)
  session.editor.copy()
  session.editor.select(1, 3)
  const data = session.editor.data.map((ch) => Array.from(ch))
  const selection = session.editor.selection
  const clipboard = session.editor.clipboard
  assert.ok(clipboard)
  assert.equal(session.editor.canUndo, true)
  assert.equal(session.savePending, true)
  await saver.saveSelection()
  assert.deepEqual(
    session.editor.data.map((ch) => Array.from(ch)),
    data,
  )
  assert.deepEqual(session.editor.selection, selection)
  assert.equal(session.editor.clipboard, clipboard)
  assert.equal(session.editor.canUndo, true)
  assert.equal(session.savePending, true)
})

test('a later Save still writes to the target the open file had before', async () => {
  const { session, saver, calls, written } = setup({
    pick: { name: 'take.wav', bytes: new Uint8Array(1), file: { name: 'take.wav' }, exact: true },
  })
  assert.deepEqual(await saver.open(), { kind: 'opened', name: 'take' })
  const open = session.openFile
  assert.ok(open)
  session.editor.select(1, 3)
  await saver.saveSelection()
  assert.equal(calls.length, 1)
  assert.deepEqual(await saver.save(open.id, 'save'), { kind: 'written', name: 'take.wav' })
  assert.equal(calls.length, 1)
  assert.equal(written[0]?.file.name, 'take.wav')
})

test('a later Save with no target asks for the file, not the selection', async () => {
  const { session, saver, calls } = setup()
  const meta = await session.create('take', fileAudio())
  session.editor.select(1, 3)
  await saver.saveSelection()
  assert.deepEqual(await saver.save(meta.id, 'save'), { kind: 'written', name: 'take.wav' })
  assert.deepEqual(
    calls.map((c) => c.suggestedName),
    ['take selection.wav', 'take.wav'],
  )
  assert.deepEqual(
    calls[1]?.audio.data.map((ch) => ch.length),
    [8, 8],
  )
})

test('changing the selection after saveSelection is called does not change the saved audio', async () => {
  const { session, saver, calls } = setup()
  await session.create('take', fileAudio())
  session.editor.select(1, 3)
  const pending = saver.saveSelection()
  session.editor.select(5, 7)
  session.editor.select(0, 2)
  session.editor.delete()
  await pending
  assert.deepEqual(Array.from(calls[0]?.audio.data[0] ?? []), [2, 3])
  assert.deepEqual(Array.from(calls[0]?.audio.data[1] ?? []), [12, 13])
})

test('the suggested name is the file name with selection.wav', async () => {
  const plain = setup()
  await plain.session.create('take', fileAudio())
  plain.session.editor.select(0, 2)
  await plain.saver.saveSelection()
  assert.equal(plain.calls[0]?.suggestedName, 'take selection.wav')
  const withWav = setup()
  await withWav.session.create('take.wav', fileAudio())
  withWav.session.editor.select(0, 2)
  await withWav.saver.saveSelection()
  assert.equal(withWav.calls[0]?.suggestedName, 'take selection.wav')
})

test('saveSelection cancels with no selection and calls nothing on disk', async () => {
  const { session, saver, calls, written } = setup()
  await session.create('take', fileAudio())
  session.editor.setCursor(2)
  assert.deepEqual(await saver.saveSelection(), { kind: 'cancelled' })
  assert.deepEqual(calls, [])
  assert.deepEqual(written, [])
})

test('saveSelection cancels with no open file and calls nothing on disk', async () => {
  const { saver, calls, written } = setup()
  assert.deepEqual(await saver.saveSelection(), { kind: 'cancelled' })
  assert.deepEqual(calls, [])
  assert.deepEqual(written, [])
})

test('a cancelled save dialog cancels the selection save', async () => {
  const { session, saver, calls } = setup({ saveAs: async () => null })
  await session.create('take', fileAudio())
  session.editor.select(0, 2)
  assert.deepEqual(await saver.saveSelection(), { kind: 'cancelled' })
  assert.equal(calls.length, 1)
})

test('a save dialog that rejects makes saveSelection reject with the same error', async () => {
  const error = new Error('disk is full')
  const { session, saver } = setup({
    saveAs: async () => {
      throw error
    },
  })
  await session.create('take', fileAudio())
  session.editor.select(0, 2)
  await assert.rejects(saver.saveSelection(), (e) => e === error)
})

test('a download result reports the downloaded name', async () => {
  const { session, saver } = setup({
    saveAs: async () => ({ kind: 'download', name: 'other.wav' }),
  })
  await session.create('take', fileAudio())
  session.editor.select(0, 2)
  assert.deepEqual(await saver.saveSelection(), { kind: 'downloaded', name: 'other.wav' })
})

test('a disk save reports the name the user picked', async () => {
  const { session, saver } = setup({
    saveAs: async () => ({ kind: 'disk', file: { name: 'picked.wav' } }),
  })
  await session.create('take', fileAudio())
  session.editor.select(0, 2)
  assert.deepEqual(await saver.saveSelection(), { kind: 'written', name: 'picked.wav' })
})
