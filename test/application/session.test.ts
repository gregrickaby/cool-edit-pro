import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Session,
  UnsavedFileError,
  exportFileName,
  nextTakeName,
  nextUntitledName,
  recordFormatFor,
} from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import { DEFAULT_CONVERT, type ConvertOptions } from '../../src/domain/convert.ts'
import {
  abortable,
  type AbortSignalLike,
  type AudioFiles,
  type ChainRunner,
  type MultiRunner,
} from '../../src/application/ports.ts'
import { processMulti, type MultiStep } from '../../src/domain/multi.ts'
import { bandSplitterDefaults } from '../../src/domain/effects/band-splitter.ts'
import { envelopeFollowerDefaults } from '../../src/domain/effects/envelope-follower.ts'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { processChain, type Convolver } from '../../src/domain/dsp.ts'
import { compressor, fftCurve, type EffectStep } from '../../src/domain/settings.ts'
import { dynamicDelayDefaults } from '../../src/domain/effects/dynamic-delay.ts'
import {
  applyPitchBender,
  pitchBenderDefaults,
  type PitchBenderSettings,
} from '../../src/domain/effects/pitch-bender.ts'
import { noiseDefaults, noiseFrames } from '../../src/domain/effects/noise.ts'
import { applyEcho, echoDefaults } from '../../src/domain/effects/echo.ts'
import { stretchDefaults } from '../../src/domain/effects/stretch.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'
import { crossfadeEdges } from '../../src/domain/edge-crossfade.ts'
import { LiveTake, liveLength, livePeaks } from '../../src/presentation/edit-view/live-take.ts'
import { liveChannels } from '../../src/presentation/edit-view/live-model.ts'
import { computePeaks } from '../../src/presentation/waveform.ts'
import { parametricEqualizerDefaults } from '../../src/domain/effects/parametric-equalizer.ts'

const SR = 48000
const fmt: SampleFormat = { sampleRate: SR, bits: 32, channels: 1 }
const mono = (...n: number[]): Audio => ({ format: fmt, data: [new Float32Array(n)] })
const fft: EffectStep = { effect: 'fft-filter', params: fftCurve }
const norm: EffectStep = {
  effect: 'normalize',
  params: { peakFraction: 0.5, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
}

function setup(defaultFormat: SampleFormat = fmt, seen?: (steps: readonly EffectStep[]) => void) {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const downloads: { name: string; channels: number[][]; format: SampleFormat }[] = []
  const decoded: { bytes: number; fallbackRate: number }[] = []
  const stereo44: Audio = {
    format: { sampleRate: 44100, bits: 16, channels: 2 },
    data: [new Float32Array([0.25, 0.5]), new Float32Array([-0.25, -0.5])],
  }
  const files: AudioFiles = {
    decode: async (bytes, fallbackRate) => {
      decoded.push({ bytes: bytes.byteLength, fallbackRate })
      return stereo44
    },
    download: (name, a) => downloads.push({ name, channels: a.data.map((c) => Array.from(c)), format: a.format }),
  }
  let convolves = 0
  const convolve: Convolver = async (samples) => {
    convolves++
    return samples
  }
  const runChain: ChainRunner = (data, sampleRate, steps) => {
    seen?.(steps)
    return processChain(data, sampleRate, steps, convolve)
  }
  // Autosave only runs on flush, so tests control when it happens.
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain, timers, clock: () => 0, defaultFormat })
  return { session, store, downloads, decoded, convolves: () => convolves }
}

test('nextTakeName skips names in use', () => {
  assert.equal(nextTakeName([]), 'Take 1')
  assert.equal(nextTakeName([{ name: 'Take 2' }, { name: 'Intro' }]), 'Take 3')
  assert.equal(nextTakeName([{ name: 'Take 3' }, { name: 'Intro' }]), 'Take 4')
})

test('exportFileName replaces characters file systems reject and marks the raw copy', () => {
  assert.equal(exportFileName('Take 1', false), 'Take 1.wav')
  assert.equal(exportFileName('a/b:c?', true), 'a-b-c--raw.wav')
})

test('create opens the new file and lists it', async () => {
  const { session } = setup()
  let changes = 0
  session.onFilesChanged = () => changes++
  const meta = await session.create('Intro', mono(1, 2, 3))
  assert.equal(session.openId, meta.id)
  assert.equal(session.openFile?.name, 'Intro')
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 2, 3])
  assert.deepEqual(
    session.files.map((f) => f.name),
    ['Intro'],
  )
  assert.ok(changes > 0)
})

test('addFile lists a new file without opening it', async () => {
  const { session } = setup()
  const a = await session.create('A', mono(1, 2))
  const id = await session.addFile('Wave', mono(3))
  assert.equal(session.openId, a.id)
  assert.equal(session.files.find((f) => f.id === id)?.name, 'Wave')
  assert.equal(session.files.length, 2)
})

test('addTake saves under the next free take name without opening the file', async () => {
  const { session, store } = setup()
  const a = await session.create('Take 2', mono(1, 2))
  assert.equal(await session.addTake(mono(3)), 'Take 3')
  assert.equal(await session.addTake(mono(4)), 'Take 4')
  assert.equal(session.openId, a.id)
  assert.equal((await store.list()).length, 3)
})

test('edits save to the open file and leave the raw copy alone', async () => {
  const { session, store } = setup()
  const meta = await session.create('A', mono(1, 2, 3))
  session.editor.select(0, 1)
  session.editor.delete()
  assert.equal(session.savePending, true)
  await session.flush()
  const rec = await store.get(meta.id)
  assert.deepEqual(Array.from(rec!.audio.data[0]), [2, 3])
  assert.deepEqual(Array.from(rec!.raw.data[0]), [1, 2, 3])
})

test('open saves the pending edit to the previous file first', async () => {
  const { session, store } = setup()
  const a = await session.create('A', mono(1, 2))
  const b = await session.create('B', mono(5))
  await session.open(a.id)
  session.editor.selectAll()
  session.editor.silence()
  assert.equal(await session.open(b.id), true)
  assert.deepEqual(Array.from((await store.get(a.id))!.audio.data[0]), [0, 0])
  assert.deepEqual(Array.from(session.editor.data[0]), [5])
  assert.equal(await session.open('missing'), false)
  assert.equal(session.openId, b.id)
})

test('export of the open file saves first, then downloads', async () => {
  const { session, downloads } = setup()
  const meta = await session.create('Take 1', mono(1, 2))
  session.editor.selectAll()
  session.editor.silence()
  await session.exportFile(meta.id, false)
  await session.exportFile(meta.id, true)
  assert.deepEqual(downloads, [
    { name: 'Take 1.wav', channels: [[0, 0]], format: fmt },
    { name: 'Take 1-raw.wav', channels: [[1, 2]], format: fmt },
  ])
  assert.equal(session.savePending, false)
})

test('deleteOpen removes the file and an edit pending for it', async () => {
  const { session, store } = setup()
  const meta = await session.create('A', mono(1, 2))
  session.editor.selectAll()
  session.editor.silence()
  await session.deleteOpen()
  assert.equal(session.openId, null)
  assert.equal(session.editor.length, 0)
  assert.equal(await store.get(meta.id), undefined)
  assert.deepEqual(session.files, [])
  assert.equal(session.savePending, false)
})

test('deleteOpen opens the first file left and returns whether it did', async () => {
  const { session } = setup()
  const a = await session.create('A', mono(1, 2))
  await session.create('B', mono(3))
  assert.equal(await session.deleteOpen(), true)
  assert.equal(session.openId, a.id)
  assert.equal(session.editor.length, 2)
  assert.equal(await session.deleteOpen(), false)
  assert.equal(session.openId, null)
})

test('deleteOpen redraws the list with nothing open and passes the store’s error on when it cannot remove', async () => {
  const { session, store } = setup()
  await session.create('A', mono(1, 2))
  const error = new Error('remove failed')
  store.remove = async () => {
    throw error
  }
  const drawn: (string | undefined)[] = []
  session.onFilesChanged = () => drawn.push(session.openFile?.id)
  await assert.rejects(session.deleteOpen(), (e) => e === error)
  assert.deepEqual(drawn, [undefined])
  assert.equal(session.editor.length, 0)
})

test('removeFile removes the open file and opens no other', async () => {
  const { session, store } = setup()
  await session.create('A', mono(1, 2))
  const b = await session.create('B', mono(3))
  session.editor.selectAll()
  session.editor.silence()
  await session.removeFile(b.id)
  assert.equal(session.openId, null)
  assert.equal(session.editor.length, 0)
  assert.equal(await store.get(b.id), undefined)
  assert.deepEqual(
    session.files.map((f) => f.name),
    ['A'],
  )
  await session.flush()
  assert.equal(await store.get(b.id), undefined)
})

test('removeFile redraws the list and passes the store’s error on when the open file cannot be removed', async () => {
  for (const listFails of [false, true]) {
    const { session, store } = setup()
    await session.create('A', mono(1))
    const id = session.openId!
    const error = new Error('remove failed')
    store.remove = async () => {
      throw error
    }
    if (listFails) {
      store.list = async () => {
        throw new Error('list failed')
      }
    }
    const drawn: (string | undefined)[] = []
    session.onFilesChanged = () => drawn.push(session.openFile?.id)
    await assert.rejects(session.removeFile(id), (e) => e === error)
    assert.deepEqual(drawn, listFails ? [] : [undefined])
  }
})

test('removeFile removes a file that is not open and leaves the open one', async () => {
  const { session, store } = setup()
  const a = await session.create('A', mono(1, 2))
  const b = await session.create('B', mono(3))
  await session.removeFile(a.id)
  assert.equal(session.openId, b.id)
  assert.equal(await store.get(a.id), undefined)
  assert.deepEqual(
    session.files.map((f) => f.name),
    ['B'],
  )
})

test('a new session starts empty in the default format', () => {
  const { session } = setup()
  assert.equal(session.editor.length, 0)
  assert.deepEqual(session.editor.format, fmt)
})

test('rename updates the list', async () => {
  const { session } = setup()
  const meta = await session.create('A', mono(1))
  await session.rename(meta.id, 'Intro')
  assert.equal(session.openFile?.name, 'Intro')
})

const stereoFmt: SampleFormat = { sampleRate: SR, bits: 32, channels: 2 }
const block = (...channels: number[][]) => channels.map((c) => new Float32Array(c))

test('recordFormatFor: insert takes the open file format, a new take takes the default', () => {
  const open: SampleFormat = { sampleRate: 44100, bits: 16, channels: 1 }
  assert.deepEqual(recordFormatFor('insert', open, stereoFmt), open)
  assert.deepEqual(recordFormatFor('new', open, stereoFmt), stereoFmt)
  assert.deepEqual(recordFormatFor('insert', null, stereoFmt), stereoFmt)
  assert.deepEqual(recordFormatFor('new', null, stereoFmt), stereoFmt)
})

test('a finished recording becomes a new take', async () => {
  const { session } = setup()
  assert.deepEqual(await session.finishRecording([], 'new'), { kind: 'empty' })
  assert.deepEqual(await session.finishRecording([block([]), block([])], 'new'), { kind: 'empty' })
  const r = await session.finishRecording([block([1]), block([2, 3])], 'new')
  assert.deepEqual(r, { kind: 'created', name: 'Take 1', id: 'id-1', audio: mono(1, 2, 3) })
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 2, 3])
  assert.deepEqual(await session.finishRecording([block([4])], 'new'), {
    kind: 'created',
    name: 'Take 2',
    id: 'id-2',
    audio: mono(4),
  })
})

test('a stereo take creates a stereo file', async () => {
  const { session } = setup(stereoFmt)
  const r = await session.finishRecording([block([1, 2], [-1, -2]), block([3], [-3])], 'new')
  const data = [new Float32Array([1, 2, 3]), new Float32Array([-1, -2, -3])]
  assert.deepEqual(r, { kind: 'created', name: 'Take 1', id: 'id-1', audio: { format: stereoFmt, data } })
  assert.deepEqual(session.editor.format, stereoFmt)
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 2, 3])
  assert.deepEqual(Array.from(session.editor.data[1]), [-1, -2, -3])
})

test('a new take records into the open file when it is empty, keeping its name and format', async () => {
  const { session } = setup(stereoFmt)
  const open: SampleFormat = { sampleRate: 44100, bits: 16, channels: 1 }
  const meta = await session.newFile(open)
  assert.deepEqual(session.recordFormat('new'), open)
  const r = await session.finishRecording([block([1, 2])], 'new')
  assert.deepEqual(r, { kind: 'filled', name: meta.name, lengthSamples: 2, id: meta.id, sampleRate: 44100 })
  assert.equal(session.files.length, 1)
  assert.equal(session.openFile?.name, meta.name)
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 2])
  assert.deepEqual(session.recordFormat('new'), stereoFmt)
})

test('insert mode records into the open file at the cursor', async () => {
  const { session } = setup()
  await session.create('A', mono(1, 2))
  session.editor.setCursor(1)
  const r = await session.finishRecording([block([9, 9])], 'insert')
  assert.deepEqual(r, { kind: 'inserted', lengthSamples: 2, id: session.openId, sampleRate: SR })
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 9, 9, 2])
  assert.equal(session.files.length, 1)
})

test('inserting a stereo clip into a mono file takes it down to mono', async () => {
  const { session } = setup(stereoFmt)
  await session.create('A', mono(1, 2))
  session.editor.setCursor(1)
  await session.finishRecording([block([4, 6], [2, 2])], 'insert')
  assert.equal(session.editor.data.length, 1)
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 3, 4, 2])
})

test('an insert take lands where it was when Record was pressed, whatever moves before Stop', async () => {
  const { session } = setup()
  await session.create('A', mono(1, 2, 3, 4))
  session.editor.select(1, 2)
  session.startTake('insert')
  session.editor.select(0, 4)
  session.editor.setCursor(3)
  const layout = session.liveLayout('new')
  assert.deepEqual(
    { at: layout.at, replaced: layout.replaced, lanes: layout.lanes },
    { at: 1, replaced: 1, lanes: [0] },
  )
  const r = await session.finishRecording([block([9, 9])], 'new')
  assert.deepEqual(r, { kind: 'inserted', lengthSamples: 2, id: session.openId, sampleRate: SR })
  assert.deepEqual(Array.from(session.editor.data[0]), [1, 9, 9, 3, 4])
  assert.equal(session.files.length, 1)
})

test('an insert take keeps the channel picked at Record', async () => {
  const { session } = setup(stereoFmt)
  await session.create('S', { format: stereoFmt, data: [new Float32Array([1, 2]), new Float32Array([3, 4])] })
  session.editor.setChannel('right')
  session.editor.setCursor(1)
  session.startTake('insert')
  session.editor.setChannel('both')
  await session.finishRecording([block([9], [9])], 'insert')
  assert.deepEqual(
    session.editor.data.map((c) => Array.from(c)),
    [
      [1, 0, 2],
      [3, 9, 4],
    ],
  )
})

test('a take started in new mode stays a new take', async () => {
  const { session } = setup()
  await session.create('A', mono(1, 2))
  session.startTake('new')
  const r = await session.finishRecording([block([9])], 'insert')
  assert.equal(r.kind, 'created')
  assert.deepEqual(Array.from(session.editor.data[0]), [9])
})

test('edits, Undo and file changes are blocked while an insert take records', async () => {
  const { session } = setup()
  const b = await session.create('B', mono(5))
  await session.create('A', mono(1, 2))
  assert.equal(session.actionState().recording, false)
  session.startTake('insert')
  assert.equal(session.actionState().recording, true)
  assert.equal(await session.open(b.id), false)
  await assert.rejects(session.create('C', mono(1)), /Stop recording/)
  assert.equal(session.files.length, 2)
  assert.equal(await session.runEffect([{ effect: 'dynamics', params: compressor }]), null)
  session.endTake()
  assert.equal(session.actionState().recording, false)
  session.startTake('insert')
  await session.finishRecording([block([9])], 'insert')
  assert.equal(session.actionState().recording, false)
})

test('a take started in new mode blocks nothing', async () => {
  const { session } = setup()
  await session.create('A', mono(1, 2))
  session.startTake('new')
  assert.equal(session.actionState().recording, false)
  session.endTake()
})

test('takeFormat is the format an insert take was started in, whatever the record mode says later', async () => {
  const { session } = setup()
  const low: SampleFormat = { ...fmt, sampleRate: 22050 }
  await session.create('A', { format: low, data: [new Float32Array([1, 2])] })
  assert.equal(session.takeFormat, null)
  session.startTake('insert')
  assert.notDeepEqual(session.recordFormat('new'), low)
  assert.deepEqual(session.takeFormat, low)
  session.endTake()
  assert.equal(session.takeFormat, null)
})

test('takeFormat is the format a new take was started in, after a file is opened', async () => {
  const { session } = setup()
  const low: SampleFormat = { ...fmt, sampleRate: 22050 }
  session.startTake('insert')
  await session.create('A', { format: low, data: [new Float32Array([1, 2])] })
  assert.deepEqual(session.recordFormat('insert'), low)
  assert.deepEqual(session.takeFormat, fmt)
  await session.finishRecording([block([9])], 'insert')
  assert.equal(session.takeFormat, null)
})

test('insert mode with no open file makes a new take', async () => {
  const { session } = setup()
  assert.deepEqual(await session.finishRecording([block([1])], 'insert'), {
    kind: 'created',
    name: 'Take 1',
    id: 'id-1',
    audio: mono(1),
  })
})

test('a tracks take with no file open is a new file in the default format', async () => {
  const { session } = setup(stereoFmt)
  assert.deepEqual(session.recordFormat('tracks'), stereoFmt)
  session.startTake('tracks')
  assert.equal(session.recordingTake, false)
  const r = await session.finishRecording([block([1], [2])], 'tracks')
  assert.equal(r.kind, 'created')
  assert.deepEqual(session.editor.format, stereoFmt)
})

test('a tracks take leaves an empty open file and one with audio alone', async () => {
  const open: SampleFormat = { sampleRate: 44100, bits: 16, channels: 1 }
  for (const audio of [{ format: open, data: [new Float32Array(0)] }, mono(1, 2)]) {
    const { session, store } = setup(stereoFmt)
    const first = await session.create('A', audio)
    assert.deepEqual(session.recordFormat('tracks'), stereoFmt)
    assert.deepEqual(session.liveLayout('tracks'), { file: [], at: 0, replaced: 0, lanes: [0, 1] })
    session.startTake('tracks')
    assert.equal(session.recordingTake, false)
    const r = await session.finishRecording([block([9], [9])], 'tracks')
    assert.ok(r.kind === 'created', r.kind)
    assert.notEqual(r.id, first.id)
    assert.deepEqual((await store.get(first.id))?.audio, audio)
  }
})

test('storeTake resolves an empty result when the open file was deleted elsewhere', async () => {
  const { session, store } = setup()
  const { id } = await session.create('A', mono(1))
  await store.remove(id)
  assert.deepEqual(await session.storeTake(() => session.finishRecording([], 'insert')), { kind: 'empty' })
})

test('storeTake names a filled file deleted after another one opened', async () => {
  const { session, store } = setup()
  const other = await session.create('B', mono(5))
  const meta = await session.newFile(fmt)
  const stored = session.storeTake(async () => {
    const result = await session.finishRecording([block([1])], 'new')
    await session.open(other.id)
    await store.remove(meta.id)
    return result
  })
  await assert.rejects(stored, { message: `The take “${meta.name}” was deleted before it finished saving.` })
})

test('storeTake reports an inserted take whose file was deleted after another one opened', async () => {
  const { session, store } = setup()
  const other = await session.create('B', mono(5))
  const a = await session.create('A', mono(1))
  const stored = session.storeTake(async () => {
    const result = await session.finishRecording([block([2])], 'insert')
    await session.open(other.id)
    await store.remove(a.id)
    return result
  })
  await assert.rejects(stored, { message: 'The file this take went into was deleted before it finished saving.' })
})

test('liveLayout: a new take when no file is open, or in new mode over a file with audio', async () => {
  const { session } = setup(stereoFmt)
  const fresh = { file: [], at: 0, replaced: 0, lanes: [0, 1] }
  assert.deepEqual(session.liveLayout('new'), fresh)
  assert.deepEqual(session.liveLayout('insert'), fresh)
  await session.create('A', mono(1, 2, 3))
  assert.deepEqual(session.liveLayout('new'), fresh)
})

test('liveLayout: an empty open file takes the take at 0 in its own format', async () => {
  const { session } = setup(stereoFmt)
  await session.newFile(fmt)
  const layout = session.liveLayout('new')
  assert.equal(layout.file.length, 1)
  assert.equal(layout.file[0].length, 0)
  assert.deepEqual(
    { at: layout.at, replaced: layout.replaced, lanes: layout.lanes },
    { at: 0, replaced: 0, lanes: [0] },
  )
})

test('liveLayout: insert mode starts at the cursor, or replaces the selection', async () => {
  const { session } = setup()
  await session.create('A', mono(1, 2, 3, 4))
  session.editor.setCursor(2)
  let layout = session.liveLayout('insert')
  assert.equal(layout.file, session.editor.data)
  assert.deepEqual(
    { at: layout.at, replaced: layout.replaced, lanes: layout.lanes },
    { at: 2, replaced: 0, lanes: [0] },
  )
  session.editor.select(1, 3)
  layout = session.liveLayout('insert')
  assert.deepEqual({ at: layout.at, replaced: layout.replaced }, { at: 1, replaced: 2 })
})

test('liveLayout: a 44.1 kHz stereo file follows its channel choice, and a new take its default format', async () => {
  const { session } = setup(fmt)
  const stereo44: SampleFormat = { sampleRate: 44100, bits: 16, channels: 2 }
  await session.create('B', { format: stereo44, data: [new Float32Array(5), new Float32Array(5)] })
  session.editor.setCursor(5)
  assert.deepEqual(session.liveLayout('insert').lanes, [0, 1])
  assert.equal(session.liveLayout('insert').at, 5)
  session.editor.setChannel('right')
  assert.deepEqual(session.liveLayout('insert').lanes, [1])
  assert.deepEqual(session.liveLayout('new'), { file: [], at: 0, replaced: 0, lanes: [0] })
})

test('importFile keeps the decoded format and names the file without its extension', async () => {
  const { session, decoded } = setup()
  const { name, id, opened } = await session.importFile('voice.take.mp3', new ArrayBuffer(8))
  assert.equal(name, 'voice.take')
  assert.equal(id, session.openId)
  assert.equal(opened, true)
  assert.deepEqual(decoded, [{ bytes: 8, fallbackRate: SR }])
  assert.equal(session.openFile?.name, 'voice.take')
  assert.deepEqual(session.editor.format, { sampleRate: 44100, bits: 16, channels: 2 })
  assert.deepEqual(Array.from(session.editor.data[0]), [0.25, 0.5])
  assert.deepEqual(Array.from(session.editor.data[1]), [-0.25, -0.5])
})

test('runEffect processes the selection with the injected convolver', async () => {
  const { session, convolves } = setup()
  await session.create('A', mono(0.1, 0.2, 0.4, 0.1))
  session.editor.select(1, 3)
  const p = session.runEffect([fft, norm])
  assert.equal(session.busy, true)
  assert.equal(session.actionState().busy, true)
  assert.notEqual(await p, null)
  assert.equal(session.busy, false)
  assert.equal(convolves(), 1)
  const out = Array.from(session.editor.data[0])
  assert.equal(out[0], Math.fround(0.1))
  assert.ok(Math.abs(out[2] - 0.5) < 1e-6)
  assert.equal(out[3], Math.fround(0.1))
})

const octaveDown: PitchBenderSettings = {
  ...pitchBenderDefaults,
  points: [
    { x: 0, y: 0 },
    { x: 2000, y: 0 },
  ],
  spline: false,
  rangeSemitones: 12,
}
const down: EffectStep = { effect: 'pitch-bender', params: octaveDown }
// Frames of output for 4 frames of input, an octave down.
const downFrames = applyPitchBender([new Float32Array(4)], octaveDown)[0].length

test('runEffect takes an output of a new length: the rest shifts, the output is selected, undo restores it', async () => {
  const { session } = setup()
  const n = downFrames
  await session.create('A', mono(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9))
  session.editor.select(2, 6)
  assert.ok(n > 4)
  assert.notEqual(await session.runEffect([down]), null)
  assert.equal(session.editor.length, 5 + n)
  assert.deepEqual(session.editor.selection, { start: 2, end: 2 + n })
  assert.deepEqual(Array.from(session.editor.data[0].slice(2 + n)), [0.7, 0.8, 0.9].map(Math.fround))
  session.editor.undo()
  assert.deepEqual(Array.from(session.editor.data[0]), [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map(Math.fround))
  assert.deepEqual(session.editor.selection, { start: 2, end: 6 })
})

test('preview returns an output of a new length, with the dry channel padded to it', async () => {
  const { session } = setup()
  const n = downFrames
  const st: SampleFormat = { sampleRate: SR, bits: 32, channels: 2 }
  await session.create('A', { format: st, data: [new Float32Array(4).fill(0.5), new Float32Array(4).fill(0.25)] })
  session.editor.setChannel('right')
  const out = await session.preview([down], 10)
  assert.equal(out?.[1].length, n)
  assert.deepEqual(Array.from(out?.[0] ?? []), [0.5, 0.5, 0.5, 0.5, ...Array.from({ length: n - 4 }, () => 0)])
  assert.equal(session.editor.length, 4)
})

test('runEffect runs Echo with Continue Beyond Selection up to the view end, over the frames there', async () => {
  const { session } = setup()
  const input = [0.5, 0.25, -0.5, 0.125, 0.75, 0.5, -0.25]
  const params = { ...echoDefaults, leftDelayMs: 0.02, rightDelayMs: 0.02, continueBeyondSelection: true }
  await session.create('A', mono(...input))
  session.editor.select(1, 3)
  assert.notEqual(await session.runEffect([{ effect: 'echo', params }], { viewEnd: 5 }), null)
  const want = [Float32Array.from(input.slice(1, 5))]
  applyEcho(want, params, SR, 2)
  assert.equal(session.editor.length, 7)
  assert.deepEqual(Array.from(session.editor.data[0]), [
    Math.fround(0.5),
    ...Array.from(want[0]),
    ...[0.5, -0.25].map(Math.fround),
  ])
  assert.deepEqual(session.editor.selection, { start: 1, end: 3 })
  session.editor.undo()
  assert.deepEqual(Array.from(session.editor.data[0]), input.map(Math.fround))
})

test('runEffect ignores the view end for Echo without Continue and for other chains', async () => {
  const { session } = setup()
  const input = [0.5, 0.25, -0.5, 0.125, 0.75]
  const params = { ...echoDefaults, leftDelayMs: 0.02, rightDelayMs: 0.02 }
  await session.create('A', mono(...input))
  session.editor.select(0, 3)
  await session.runEffect([{ effect: 'echo', params }], { viewEnd: 5 })
  assert.deepEqual(Array.from(session.editor.data[0].slice(3)), [0.125, 0.75].map(Math.fround))
  session.editor.undo()
  const on = { effect: 'echo', params: { ...params, continueBeyondSelection: true } } as const
  await session.runEffect([on, norm], { viewEnd: 5 })
  assert.deepEqual(Array.from(session.editor.data[0].slice(3)), [0.125, 0.75].map(Math.fround))
})

function gatedSession() {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  let release: (() => void) | undefined
  const gate = new Promise<void>((r) => (release = r))
  const runChain: ChainRunner = async (data) => {
    await gate
    return data.map((c) => c.map(() => 0.5))
  }
  const files: AudioFiles = { decode: async () => mono(), download: () => {} }
  const session = new Session({
    store,
    files,
    runChain,
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  return { session, store, release: () => release?.() }
}

test('opening, deleting or removing a file while an effect runs waits for it, so its result stays in its own file', async () => {
  for (const act of ['open', 'deleteOpen', 'removeFile'] as const) {
    const { session, store, release } = gatedSession()
    const a = await session.create('A', mono(0.1, 0.1))
    const b = await session.create('B', mono(0.9, 0.9))
    await session.open(a.id)
    session.editor.selectAll()
    const run = session.runEffect([norm])
    const next =
      act === 'open' ? session.open(b.id) : act === 'deleteOpen' ? session.deleteOpen() : session.removeFile(b.id)
    await new Promise((r) => setTimeout(r, 0))
    release()
    await run
    await next
    await session.flush()
    assert.deepEqual(
      Array.from((await store.get(b.id))?.audio.data[0] ?? []),
      act === 'removeFile' ? [] : [Math.fround(0.9), Math.fround(0.9)],
      act,
    )
    if (act !== 'deleteOpen') assert.deepEqual(Array.from((await store.get(a.id))!.audio.data[0]), [0.5, 0.5], act)
  }
})

test('an effect that started while another file was opening drops its result', async () => {
  const { session, store, release } = gatedSession()
  const a = await session.create('A', mono(0.1, 0.1))
  const b = await session.create('B', mono(0.9, 0.9))
  await session.open(a.id)
  session.editor.selectAll()
  const opening = session.open(b.id)
  const run = session.runEffect([norm])
  await opening
  release()
  assert.equal(await run, null)
  await session.flush()
  assert.deepEqual(Array.from((await store.get(b.id))!.audio.data[0]), [0.9, 0.9].map(Math.fround))
  assert.deepEqual(Array.from(session.editor.data[0]), [0.9, 0.9].map(Math.fround))
  assert.deepEqual(Array.from((await store.get(a.id))!.audio.data[0]), [0.1, 0.1].map(Math.fround))
})

test('files can still be deleted when saving fails, as when storage is full', async () => {
  const { session, store } = setup()
  const a = await session.create('A', mono(1))
  const b = await session.create('B', mono(2))
  const c = await session.create('C', mono(3))
  store.save = async () => {
    throw new Error('quota')
  }
  session.editor.selectAll()
  session.editor.silence()
  await session.removeFile(a.id)
  assert.equal(await store.get(a.id), undefined)
  assert.equal(await session.deleteOpen(), true)
  assert.equal(await store.get(c.id), undefined)
  assert.equal(session.openId, b.id)
})

test('runEffect does nothing while busy or with no audio', async () => {
  const { session } = setup()
  assert.equal(await session.runEffect([norm]), null)
  await session.create('A', mono(0.1))
  const first = session.runEffect([norm])
  assert.equal(await session.runEffect([norm]), null)
  await first
})

test('runEffect clears busy when the effect fails', async () => {
  const { session } = setup()
  await session.create('A', mono(0.1))
  await assert.rejects(session.runEffect([{ effect: 'fft-filter', params: null as never }]))
  assert.equal(session.busy, false)
})

test('actionState reflects the editor and the open file', async () => {
  const { session } = setup()
  assert.equal(session.actionState().fileOpen, false)
  await session.create('A', mono(1, 2))
  session.editor.select(0, 1)
  session.editor.copy()
  assert.deepEqual(session.actionState(), {
    busy: false,
    recording: false,
    hasAudio: true,
    hasSelection: true,
    fileOpen: true,
    hasClipboard: true,
    canUndo: false,
    canRedo: false,
    stereo: false,
  })
})

test('nextUntitledName takes the lowest number not in use, whatever other files there are', () => {
  assert.equal(nextUntitledName([]), 'Untitled 1')
  assert.equal(nextUntitledName([{ name: 'Take 1' }, { name: 'song' }]), 'Untitled 1')
  assert.equal(nextUntitledName([{ name: 'Untitled 1' }, { name: 'Untitled 2' }]), 'Untitled 3')
  assert.equal(nextUntitledName([{ name: 'Untitled 1' }, { name: 'Untitled 3' }]), 'Untitled 2')
})

test('newFile creates an empty file in the format, opens it and lists it', async () => {
  const { session, store } = setup()
  const format: SampleFormat = { sampleRate: 44100, bits: 16, channels: 2 }
  const meta = await session.newFile(format)
  assert.equal(meta.name, 'Untitled 1')
  assert.equal(session.openId, meta.id)
  assert.deepEqual(session.editor.format, format)
  assert.equal(session.editor.length, 0)
  assert.equal(session.editor.audio.data.length, 2)
  assert.deepEqual((await store.get(meta.id))?.audio.format, format)
  assert.equal((await session.newFile(format)).name, 'Untitled 2')
})

test('setDefaultFormat changes the format of new takes', () => {
  const { session } = setup()
  const format: SampleFormat = { sampleRate: 22050, bits: 8, channels: 1 }
  session.setDefaultFormat(format)
  assert.deepEqual(session.recordFormat('new'), format)
})

const convertTo = (o: Partial<ConvertOptions>): ConvertOptions => ({ ...DEFAULT_CONVERT, rate: SR, channels: 1, ...o })

test('convertSampleType replaces the whole file in one undo step and schedules a save', async () => {
  const { session, store } = setup()
  await session.create('A', mono(0.2, 0.4, 0.6))
  session.editor.select(0, 1)
  assert.equal(session.convertSampleType(convertTo({ channels: 2, leftMix: 1, rightMix: 0.5, bits: 16 })), true)
  const { format, data } = session.editor.audio
  assert.deepEqual(format, { sampleRate: SR, bits: 16, channels: 2 })
  assert.equal(data[0].length, 3)
  assert.equal(session.editor.canUndo, true)
  assert.equal(session.savePending, true)
  await session.flush()
  const saved = await store.get(session.openId!)
  assert.equal(saved?.audio.format.channels, 2)
  assert.equal(saved?.raw.format.channels, 1)
  session.editor.undo()
  assert.equal(session.editor.format.channels, 1)
  assert.equal(session.editor.format.bits, 32)
})

test('convertSampleType does nothing without an open file or while busy', async () => {
  const { session } = setup()
  assert.equal(session.convertSampleType(convertTo({ bits: 16 })), false)
  await session.create('A', mono(0.1))
  session.busy = true
  assert.equal(session.convertSampleType(convertTo({ bits: 16 })), false)
  assert.equal(session.editor.format.bits, 32)
})

test('convertSampleType resamples the file, and undo restores the old rate', async () => {
  const { session } = setup()
  await session.create('A', mono(0.1))
  const before = session.editor.length
  assert.equal(session.convertSampleType(convertTo({ rate: 44100 })), true)
  assert.equal(session.editor.format.sampleRate, 44100)
  assert.equal(session.editor.length, Math.floor((before * 44100) / 48000 + 0.2))
  session.editor.undo()
  assert.equal(session.editor.format.sampleRate, 48000)
  assert.equal(session.editor.length, before)
})

test('preview processes a copy of the selection and leaves the file and undo alone', async () => {
  const { session } = setup()
  await session.create('A', mono(0.1, 0.2, 0.4, 0.1))
  session.editor.select(1, 3)
  const out = await session.preview([norm], 10)
  assert.deepEqual(
    out?.map((c) => Array.from(c)),
    [[0.25, 0.5].map(Math.fround)],
  )
  assert.deepEqual(Array.from(session.editor.data[0]), [0.1, 0.2, 0.4, 0.1].map(Math.fround))
  assert.equal(session.editor.undo(), false)
  assert.equal(session.busy, false)
})

test('preview with no steps plays the selection as it is, and stops at maxSeconds', async () => {
  const { session } = setup({ sampleRate: 2, bits: 32, channels: 1 })
  await session.create('A', {
    format: { sampleRate: 2, bits: 32, channels: 1 },
    data: [new Float32Array([1, 2, 3, 4, 5])],
  })
  const out = await session.preview([], 1.5)
  assert.deepEqual(
    out?.map((c) => Array.from(c)),
    [[1, 2, 3]],
  )
})

test('preview processes only the edited channel and keeps the other one dry', async () => {
  const { session } = setup()
  const st: SampleFormat = { sampleRate: SR, bits: 32, channels: 2 }
  await session.create('A', { format: st, data: [new Float32Array([0.1, 0.2]), new Float32Array([0.1, 0.2])] })
  session.editor.setChannel('right')
  const out = await session.preview([norm], 10)
  assert.deepEqual(
    out?.map((c) => Array.from(c)),
    [[0.1, 0.2].map(Math.fround), [0.25, 0.5].map(Math.fround)],
  )
})

test('targetAudio copies every channel over the selection, or the whole file', async () => {
  const { session } = setup()
  await session.create('A', {
    format: { sampleRate: SR, bits: 32, channels: 2 },
    data: [new Float32Array([0.1, 0.2, 0.3]), new Float32Array([0.4, 0.5, 0.6])],
  })
  session.editor.setChannel('left')
  assert.deepEqual(
    session.targetAudio().map((c) => Array.from(c)),
    [[0.1, 0.2, 0.3].map(Math.fround), [0.4, 0.5, 0.6].map(Math.fround)],
  )
  session.editor.select(1, 3)
  const got = session.targetAudio()
  assert.deepEqual(
    got.map((c) => Array.from(c)),
    [[0.2, 0.3].map(Math.fround), [0.5, 0.6].map(Math.fround)],
  )
  got[0][0] = 9
  assert.equal(session.editor.data[0][1], Math.fround(0.2))
})

test('targetAudio is empty with no audio', () => {
  const { session } = setup()
  assert.equal(
    session.targetAudio().every((c) => c.length === 0),
    true,
  )
})

test('preview returns null with no audio', async () => {
  const { session } = setup()
  assert.equal(await session.preview([norm], 10), null)
})

test('a new preview aborts the one still running, which resolves to null', async () => {
  const store = new Store(
    memoryBackend(),
    () => 'id',
    () => 0,
  )
  const files: AudioFiles = { decode: async () => mono(0), download: () => {} }
  const signals: AbortSignalLike[] = []
  const runChain: ChainRunner = (data, _sr, _steps, signal) =>
    new Promise((resolve, reject) => {
      signals.push(signal!)
      if (signals.length === 1)
        signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      else resolve(data.map((c) => Float32Array.from(c)))
    })
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain, timers, clock: () => 0, defaultFormat: fmt })
  await session.create('A', mono(0.1, 0.2))
  const first = session.preview([norm], 10)
  const second = session.preview([norm], 10)
  assert.equal(signals[0].aborted, true)
  assert.equal(signals[1].aborted, false)
  assert.equal(await first, null)
  assert.deepEqual(Array.from((await second)![0]), Array.from(new Float32Array([0.1, 0.2])))
})

test('cancelPreview aborts the preview still running, which resolves to null', async () => {
  const store = new Store(
    memoryBackend(),
    () => 'id',
    () => 0,
  )
  const files: AudioFiles = { decode: async () => mono(0), download: () => {} }
  let seen: AbortSignalLike | null = null
  const runChain: ChainRunner = (_data, _sr, _steps, signal) =>
    new Promise((_resolve, reject) => {
      seen = signal!
      signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain, timers, clock: () => 0, defaultFormat: fmt })
  await session.create('A', mono(0.1, 0.2))
  const pending = session.preview([norm], 10)
  session.cancelPreview()
  assert.equal(seen!.aborted, true)
  assert.equal(await pending, null)
  session.cancelPreview()
})

const failingChain: ChainRunner = async () => {
  throw new Error('boom')
}

test('a preview error that is not an abort still rejects', async () => {
  const store = new Store(
    memoryBackend(),
    () => 'id',
    () => 0,
  )
  const files: AudioFiles = { decode: async () => mono(0), download: () => {} }
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain: failingChain, timers, clock: () => 0, defaultFormat: fmt })
  await session.create('A', mono(0.1, 0.2))
  await assert.rejects(session.preview([norm], 10), /boom/)
})

const hangingChain: ChainRunner = (_data, _sr, _steps, signal, onProgress) =>
  new Promise((resolve, reject) => {
    onProgress?.(0.5)
    signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })

test('a cancelled runEffect returns null and leaves the audio and undo history as they were', async () => {
  const store = new Store(
    memoryBackend(),
    () => 'id',
    () => 0,
  )
  const files: AudioFiles = { decode: async () => mono(0), download: () => {} }
  const progress: number[] = []
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain: hangingChain, timers, clock: () => 0, defaultFormat: fmt })
  await session.create('A', mono(0.1, 0.2))
  const canUndo = session.editor.canUndo
  const abort = abortable()
  const run = session.runEffect([norm], { signal: abort.signal, onProgress: (f) => progress.push(f) })
  abort.abort()
  assert.equal(await run, null)
  assert.deepEqual(progress, [0.5])
  assert.equal(session.busy, false)
  assert.equal(session.editor.canUndo, canUndo)
  assert.deepEqual(Array.from(session.editor.data[0]), Array.from(new Float32Array([0.1, 0.2])))
})

test('a run that finishes after its cancel still does not commit', async () => {
  const store = new Store(
    memoryBackend(),
    () => 'id',
    () => 0,
  )
  const files: AudioFiles = { decode: async () => mono(0), download: () => {} }
  const abort = abortable()
  const runChain: ChainRunner = async (data) => {
    abort.abort()
    return data.map(() => new Float32Array([1, 1]))
  }
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain, timers, clock: () => 0, defaultFormat: fmt })
  await session.create('A', mono(0.1, 0.2))
  const canUndo = session.editor.canUndo
  assert.equal(await session.runEffect([norm], { signal: abort.signal }), null)
  assert.equal(session.editor.canUndo, canUndo)
  assert.deepEqual(Array.from(session.editor.data[0]), Array.from(new Float32Array([0.1, 0.2])))
})

const noise: EffectStep = { effect: 'noise', params: { ...noiseDefaults, durationSeconds: 0.001 } }
const noiseN = noiseFrames(0.001, SR)

test('a generator inserts at the cursor with nothing selected, keeping every frame, and undo removes it', async () => {
  const { session } = setup()
  await session.create('A', mono(0.1, 0.2, 0.3))
  session.editor.setCursor(1)
  assert.notEqual(await session.runEffect([noise]), null)
  const d = Array.from(session.editor.data[0])
  assert.equal(d.length, 3 + noiseN)
  assert.deepEqual([d[0], ...d.slice(1 + noiseN)], [0.1, 0.2, 0.3].map(Math.fround))
  assert.deepEqual(session.editor.selection, { start: 1, end: 1 + noiseN })
  session.editor.undo()
  assert.deepEqual(Array.from(session.editor.data[0]), [0.1, 0.2, 0.3].map(Math.fround))
})

test('a generator replaces the selection, and runs on an open empty file', async () => {
  const { session } = setup()
  await session.create('A', mono(0.1, 0.2, 0.3, 0.4))
  session.editor.select(1, 3)
  assert.notEqual(await session.runEffect([noise]), null)
  assert.equal(session.editor.length, 2 + noiseN)
  assert.equal(session.editor.data[0][1 + noiseN], Math.fround(0.4))
  await session.create('B', mono())
  assert.notEqual(await session.runEffect([noise]), null)
  assert.equal(session.editor.length, noiseN)
})

test('adjustSampleRate relabels the rate without resampling and schedules a save', async () => {
  const { session, store } = setup()
  await session.create('A', mono(0.1, 0.2, 0.3))
  assert.equal(session.adjustSampleRate(24000), true)
  assert.equal(session.editor.format.sampleRate, 24000)
  assert.equal(session.editor.length, 3)
  assert.equal(session.savePending, true)
  await session.flush()
  assert.equal((await store.get(session.openId!))?.audio.format.sampleRate, 24000)
  session.editor.undo()
  assert.equal(session.editor.format.sampleRate, SR)
})

test('adjustSampleRate does nothing without an open file or while busy', async () => {
  const { session } = setup()
  assert.equal(session.adjustSampleRate(24000), false)
  await session.create('A', mono(0.1))
  session.busy = true
  assert.equal(session.adjustSampleRate(24000), false)
  assert.equal(session.editor.format.sampleRate, SR)
})

const bander: MultiStep = { effect: 'band-splitter', params: { ...bandSplitterDefaults, bands: 2 } }
const follower: MultiStep = { effect: 'envelope-follower', params: envelopeFollowerDefaults }
const tone = (n: number, k = 1) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.02 * k) * 0.5)

test('waveSources lists every file with the open one in its current format', async () => {
  const { session } = setup()
  await session.create('A', mono(0.1, 0.2))
  await session.create('B', { format: stereoFmt, data: block([0.1], [0.2]) })
  session.convertSampleType(convertTo({ channels: 1 }))
  assert.deepEqual(
    session
      .waveSources()
      .map((w) => [w.name, w.format.channels])
      .toSorted(),
    [
      ['A', 1],
      ['B', 1],
    ],
  )
})

test('runMulti writes each output wave as a new file in the first source format and keeps the open file', async () => {
  const { session, store } = setup()
  const a = await session.create('A', { format: { sampleRate: SR, bits: 16, channels: 1 }, data: [tone(500)] })
  const result = await session.runMulti(bander, [a.id], ['A low', 'A high'])
  assert.ok(result)
  assert.deepEqual(
    result.files.map((f) => f.name),
    ['A low', 'A high'],
  )
  const expected = processMulti([[tone(500)]], SR, bander)
  for (const [k, f] of result.files.entries()) {
    const rec = await store.get(f.id)
    assert.deepEqual(rec?.audio.format, { sampleRate: SR, bits: 16, channels: 1 })
    assert.deepEqual(Array.from(rec?.audio.data[0] ?? []), Array.from(expected[k][0]))
  }
  assert.equal(session.openId, a.id)
  assert.equal(session.files.length, 3)
  assert.equal(session.busy, false)
})

test('runMulti reads the open file with its unsaved edits and loads other files from the store', async () => {
  const { session, store } = setup()
  const b = await session.create('B', { format: fmt, data: [tone(300, 3)] })
  const a = await session.create('A', { format: fmt, data: [tone(300)] })
  session.editor.select(0, 100)
  session.editor.silence()
  const result = await session.runMulti(follower, [a.id, b.id], ['Out'])
  assert.ok(result)
  const edited = tone(300)
  edited.fill(0, 0, 100)
  const expected = processMulti([[edited], [tone(300, 3)]], SR, follower)
  const rec = await store.get(result.files[0].id)
  assert.deepEqual(Array.from(rec?.audio.data[0] ?? []), Array.from(expected[0][0]))
})

test('runMulti matches a shorter mono second source to a stereo first source', async () => {
  const { session, store } = setup()
  const a = await session.create('A', {
    format: { sampleRate: SR, bits: 16, channels: 2 },
    data: [tone(200), tone(200, 2)],
  })
  const b = await session.create('B', { format: fmt, data: [tone(50, 3)] })
  const result = await session.runMulti(follower, [a.id, b.id], ['Out'])
  assert.ok(result)
  const rec = await store.get(result.files[0].id)
  assert.deepEqual(rec?.audio.format, { sampleRate: SR, bits: 16, channels: 2 })
  assert.equal(rec?.audio.data[0].length, 200)
})

test('runMulti rejects sources of different sample rates and creates nothing', async () => {
  const { session } = setup()
  const a = await session.create('A', mono(0.1, 0.2))
  const b = await session.create('B', { format: { ...fmt, sampleRate: 44100 }, data: [new Float32Array(2)] })
  await assert.rejects(session.runMulti(follower, [a.id, b.id], ['Out']), /sample rate/)
  assert.equal(session.files.length, 2)
  assert.equal(session.busy, false)
})

test('runMulti returns null for a wrong source or output count, a missing file, or an empty first source', async () => {
  const { session } = setup()
  const a = await session.create('A', mono(0.1, 0.2))
  const e = await session.create('E', mono())
  assert.equal(await session.runMulti(follower, [a.id], ['Out']), null)
  assert.equal(await session.runMulti(bander, [a.id], ['Only one']), null)
  assert.equal(await session.runMulti(follower, [a.id, 'gone'], ['Out']), null)
  assert.equal(await session.runMulti(follower, [e.id, a.id], ['Out']), null)
  assert.equal(session.files.length, 2)
})

const hangingMulti: MultiRunner = (_inputs, _sr, _step, s) =>
  new Promise((_resolve, reject) =>
    s?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
  )

test('runMulti returns null when cancelled and creates nothing', async () => {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const files: AudioFiles = { decode: async () => mono(), download: () => {} }
  const { signal, abort } = abortable()
  const session = new Session({
    store,
    files,
    runChain: async (d) => [...d],
    runMulti: hangingMulti,
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  const a = await session.create('A', mono(0.1, 0.2))
  const run = session.runMulti(bander, [a.id], ['L', 'H'], { signal })
  assert.equal(session.busy, true)
  abort()
  assert.equal(await run, null)
  assert.equal(session.files.length, 1)
  assert.equal(session.busy, false)
})

test('previewMulti returns every output wave over the first seconds and leaves the files alone', async () => {
  const { session } = setup()
  const a = await session.create('A', { format: fmt, data: [tone(SR)] })
  const out = await session.previewMulti(bander, [a.id], 0.01)
  assert.ok(out)
  assert.equal(out.length, 2)
  assert.equal(out[0][0].length, SR / 100)
  assert.equal(session.files.length, 1)
})

test('previewSource gives one source matched to the others, over the first seconds', async () => {
  const { session } = setup()
  const a = await session.create('A', { format: fmt, data: [tone(SR)] })
  const b = await session.create('B', { format: stereoFmt, data: [tone(SR / 200), tone(SR / 200)] })
  const out = await session.previewSource([a.id, b.id], 1, 0.01)
  assert.ok(out)
  assert.equal(out.length, 2)
  assert.equal(out[0].length, SR / 100)
  assert.equal(out[0][SR / 100 - 1], 0)
  assert.equal(await session.previewSource([a.id, 'missing'], 0, 0.01), null)
})

test('runEffect and preview give Stretch steps the selection start, or 0 for the whole file', async () => {
  const starts: (number | undefined)[] = []
  const { session } = setup(fmt, (steps) => {
    for (const s of steps) if (s.effect === 'stretch') starts.push(s.startFrame)
  })
  await session.create('A', mono(...Array.from({ length: 8 }, (_, i) => i / 8)))
  const step = { effect: 'stretch', params: structuredClone(stretchDefaults) } as const
  session.editor.select(2, 6)
  await session.preview([step], 30)
  await session.runEffect([step])
  session.editor.select(0, 0)
  await session.runEffect([step])
  assert.deepEqual(starts, [2, 2, 0])
})

test('a phase plot draw stroke edits the open stereo file and schedules a save', async () => {
  const { session } = setup()
  assert.equal(session.beginDraw(), false)
  await session.create('A', { format: stereoFmt, data: block([0.1, 0.2], [0.3, 0.4]) })
  session.busy = true
  assert.equal(session.beginDraw(), false)
  session.busy = false
  assert.equal(session.beginDraw(), true)
  assert.equal(session.drawFrame(0.5, -0.5), true)
  assert.equal(session.endDraw(), 1)
  assert.equal(session.savePending, true)
  assert.deepEqual(Array.from(session.editor.data[1]), [-0.5, Math.fround(0.4)])
})

test('runEffect and preview give Dynamic Delay steps the edited frames before and after the selection', async () => {
  const steps: (readonly EffectStep[])[] = []
  const { session } = setup(fmt, (s) => steps.push(s))
  await session.create('A', mono(0.1, 0.2, 0.3, 0.4, 0.5, 0.6))
  const delay: EffectStep = { effect: 'dynamic-delay', params: dynamicDelayDefaults }
  session.editor.select(2, 4)
  assert.notEqual(await session.runEffect([delay, norm]), null)
  const [run, other] = steps[0]
  assert.ok(run.effect === 'dynamic-delay')
  assert.deepEqual(
    run.head?.map((c) => Array.from(c)),
    [Array.from(new Float32Array([0.1, 0.2]))],
  )
  assert.deepEqual(
    run.tail?.map((c) => Array.from(c)),
    [Array.from(new Float32Array([0.5, 0.6]))],
  )
  assert.equal('head' in other, false)
  session.editor.undo()
  session.editor.select(1, 5)
  await session.preview([delay], 2 / SR)
  const [shown] = steps[1]
  assert.ok(shown.effect === 'dynamic-delay')
  assert.deepEqual(
    shown.head?.map((c) => Array.from(c)),
    [Array.from(new Float32Array([0.1]))],
  )
  assert.deepEqual(
    shown.tail?.map((c) => Array.from(c)),
    [Array.from(new Float32Array([0.4, 0.5, 0.6]))],
  )
})

test('runEffect and preview give FFT Filter and Dynamics steps the edited frames after the selection', async () => {
  const steps: (readonly EffectStep[])[] = []
  const { session } = setup(fmt, (s) => steps.push(s))
  await session.create('A', mono(0.1, 0.2, 0.3, 0.4, 0.5, 0.6))
  session.editor.select(0, 6)
  await session.preview([fft], 2 / SR)
  const [shown] = steps[0]
  assert.ok(shown.effect === 'fft-filter')
  assert.deepEqual(
    shown.tail?.map((c) => Array.from(c)),
    [Array.from(new Float32Array([0.3, 0.4, 0.5, 0.6]))],
  )
  session.editor.select(1, 3)
  const dyn: EffectStep = { effect: 'dynamics', params: compressor }
  assert.notEqual(await session.runEffect([fft, norm, dyn]), null)
  const run = steps[1]
  const after = [Array.from(new Float32Array([0.4, 0.5, 0.6]))]
  assert.ok(run[0].effect === 'fft-filter' && run[2].effect === 'dynamics')
  assert.deepEqual(
    run[0].tail?.map((c) => Array.from(c)),
    after,
  )
  assert.deepEqual(
    run[2].tail?.map((c) => Array.from(c)),
    after,
  )
  assert.equal('tail' in run[1], false)
})

const eq: EffectStep = { effect: 'parametric-equalizer', params: { ...parametricEqualizerDefaults, masterGainDb: -6 } }

test('runEffect crossfades the edges of a crossfaded effect into the audio around it', async () => {
  const input = Array.from({ length: 100 }, (_, i) => Math.sin(i * i * 0.7) * 0.5)
  const plain = setup().session
  await plain.create('A', mono(...input))
  plain.editor.select(30, 70)
  await plain.runEffect([eq])
  const wet = plain.editor.data[0].slice(30, 70)
  const faded = setup().session
  await faded.create('A', mono(...input))
  faded.editor.select(30, 70)
  await faded.runEffect([eq], { crossfadeMs: 5 })
  const want = crossfadeEdges(Float32Array.from(input.slice(30, 70)), wet, 10, true, true)
  assert.deepEqual(Array.from(faded.editor.data[0].slice(30, 70)), Array.from(want))
  assert.notDeepEqual(Array.from(want), Array.from(wet))
})

test('runEffect leaves effects Cool Edit does not crossfade alone', async () => {
  const input = Array.from({ length: 100 }, (_, i) => Math.sin(i / 3) * 0.5)
  const a = setup().session
  const b = setup().session
  for (const s of [a, b]) {
    await s.create('A', mono(...input))
    s.editor.select(30, 70)
  }
  await a.runEffect([norm])
  await b.runEffect([norm], { crossfadeMs: 5 })
  assert.deepEqual(Array.from(b.editor.data[0]), Array.from(a.editor.data[0]))
})

test('the open file keeps a tempo of its own', async () => {
  const { session, store } = setup()
  assert.equal(session.tempo.bpm, 120)
  await session.setTempo({ bpm: 90, beatsPerBar: 3, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  assert.equal(session.tempo.bpm, 120, 'with no file open it changes nothing')
  const a = await session.create('A', mono(1, 2))
  const b = await session.create('B', mono(1, 2))
  await session.setTempo({ bpm: 90, beatsPerBar: 3, beatLength: 4, ticksPerBeat: 16, startMs: 100 })
  assert.equal(session.tempo.beatsPerBar, 3)
  await session.open(a.id)
  assert.equal(session.tempo.bpm, 120)
  await session.open(b.id)
  assert.equal(session.tempo.startMs, 100)
  assert.equal((await store.get(b.id))!.tempo?.bpm, 90)
  await session.setTempo({ bpm: 9999, beatsPerBar: 0, beatLength: 4, ticksPerBeat: 16, startMs: 0 })
  assert.deepEqual([session.tempo.bpm, session.tempo.beatsPerBar], [1280, 1])
})

test('a take drawn with liveLayout matches what finishRecording saves', async () => {
  const blocks = [block([0.5, -0.25, 0.75], [0.1, 0.2, -0.3]), block([-0.9, 0.4], [0.6, -0.7])]
  const cases: { name: string; prepare: (s: Session) => Promise<void>; mode: 'new' | 'insert' }[] = [
    { name: 'new take', prepare: async () => {}, mode: 'new' },
    {
      name: 'insert at the cursor',
      prepare: async (s) => {
        await s.newFile(stereoFmt)
        await s.finishRecording([block([0.1, 0.2, 0.3, 0.4], [-0.1, -0.2, -0.3, -0.4])], 'insert')
        s.editor.setCursor(2)
      },
      mode: 'insert',
    },
    {
      name: 'insert over a selection',
      prepare: async (s) => {
        await s.newFile(stereoFmt)
        await s.finishRecording([block([0.1, 0.2, 0.3, 0.4], [-0.1, -0.2, -0.3, -0.4])], 'insert')
        s.editor.select(1, 3)
      },
      mode: 'insert',
    },
    { name: 'empty file', prepare: async (s) => void (await s.newFile(stereoFmt)), mode: 'new' },
  ]
  for (const c of cases) {
    const { session } = setup(stereoFmt)
    await c.prepare(session)
    const take = new LiveTake(2)
    for (const b of blocks) take.push(b)
    const layout = session.liveLayout(c.mode)
    const length = liveLength(layout, take)
    const channels = liveChannels(layout, take)
    const view = { start: 0, spp: 1 }
    const drawn = Array.from({ length: channels }, (_, ch) => Array.from(livePeaks(layout, take, ch, view, length)))
    await session.finishRecording(blocks, c.mode)
    const saved = session.editor.data
    assert.equal(saved.length, channels, c.name)
    assert.equal(saved[0].length, length, c.name)
    assert.deepEqual(
      drawn,
      saved.map((s) => Array.from(computePeaks(s, view, length))),
      c.name,
    )
  }
})

test('a held session is busy, refuses effects and a second hold, and still saves new files', async () => {
  const { session } = setup()
  await session.create('Intro', mono(1, 2, 3))
  const release = session.hold()!
  assert.equal(session.actionState().busy, true)
  assert.equal(session.hold(), null)
  assert.equal(await session.runEffect([norm]), null)
  await session.create('Mixdown', mono(4))
  assert.equal(session.openFile?.name, 'Mixdown')
  assert.equal(session.busy, true)
  release()
  assert.equal(session.busy, false)
})

test('a save stays pending while the file is being written', async () => {
  const backend = memoryBackend()
  const change = backend.change
  let held: Promise<void> | undefined
  backend.change = async (id, make) => {
    await held
    return change(id, make)
  }
  const session = new Session({
    store: new Store(backend, () => 'a', Date.now),
    files: { decode: async () => mono(), download: () => {} },
    runChain: async (data) => data.map((c) => c.slice()),
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  await session.create('A', mono(1, 2))
  const gate = { release: () => {} }
  held = new Promise<void>((resolve) => (gate.release = resolve))
  session.editor.selectAll()
  session.editor.silence()
  const flushed = session.flush()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(session.savePending, true)
  gate.release()
  await flushed
  assert.equal(session.savePending, false)
})

test('a file whose autosave failed can be deleted, and another file then opens', async () => {
  const backend = memoryBackend()
  let n = 0
  const session = new Session({
    store: new Store(backend, () => `id-${++n}`, Date.now),
    files: { decode: async () => mono(), download: () => {} },
    runChain: async (data) => data.map((c) => c.slice()),
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: fmt,
  })
  const a = await session.create('A', mono(1, 2))
  await session.create('B', mono(3, 4))
  const change = backend.change
  backend.change = () => Promise.reject(new Error('full'))
  session.editor.selectAll()
  session.editor.silence()
  await assert.rejects(session.flush(), /full/)
  backend.change = change
  assert.equal(await session.deleteOpen(), true)
  assert.equal(session.openId, a.id)
  assert.equal(await session.open(a.id), true)
})

/** A session with file `A` open and an edit waiting, whose saves fail while `state.full` is set. */
async function unsavedSession(onAutosave: { saved?: () => void; failed?: (e: unknown) => void } = {}) {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const state = { full: false }
  const save = store.save.bind(store)
  store.save = async (rec) => {
    if (state.full) throw new DOMException('full', 'QuotaExceededError')
    return save(rec)
  }
  const files: AudioFiles = { decode: async () => mono(1), download: () => {} }
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({
    store,
    files,
    runChain: async (data) => [...data],
    timers,
    clock: () => 0,
    defaultFormat: fmt,
    onAutosave,
  })
  const { id } = await session.create('A', mono(1, 2, 3))
  const edit = () => {
    session.editor.select(0, 1)
    session.editor.delete()
  }
  const names = async () => (await store.list()).map((f) => f.name).toSorted()
  return { session, store, state, id, edit, names }
}

const unsavedA = (e: unknown) =>
  e instanceof UnsavedFileError && e.message === '“A” isn’t saved.' && (e.cause as Error).name === 'QuotaExceededError'

test('open and create reject naming the unsaved file, and create stores nothing', async () => {
  const s = await unsavedSession()
  const other = await s.store.create('B', mono(4))
  s.edit()
  s.state.full = true
  await assert.rejects(s.session.open(other.id), unsavedA)
  await assert.rejects(s.session.create('C', mono(5)), unsavedA)
  await assert.rejects(s.session.newFile(fmt), unsavedA)
  await assert.rejects(s.session.importFile('d.wav', new ArrayBuffer(1)), unsavedA)
  assert.deepEqual(await s.names(), ['A', 'B'])
  assert.equal(s.session.openId, s.id)
})

test('a recorded take is stored even while the open file cannot be saved', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true
  const result = await s.session.finishRecording([[new Float32Array([1])]], 'new')
  const take = s.session.files.find((f) => f.name === 'Take 2')
  assert.ok(take)
  assert.deepEqual(result, {
    kind: 'stored',
    name: 'Take 2',
    id: take.id,
    audio: { format: fmt, data: [new Float32Array([1])] },
    reason: '“A” isn’t saved.',
  })
  assert.deepEqual(await s.names(), ['A', 'Take 2'])
})

test('an empty take resolves empty while the open file cannot be saved', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true
  const result = await s.session.storeTake(() => s.session.finishRecording([[new Float32Array(0)]], 'new'))
  assert.deepEqual(result, { kind: 'empty' })
  assert.deepEqual(await s.names(), ['A'])
})

test('with no file open a new take still resolves created', async () => {
  const { session } = setup()
  const result = await session.finishRecording([[new Float32Array([1])]], 'new')
  const take = session.files.find((f) => f.name === 'Take 1')
  assert.ok(take)
  assert.deepEqual(result, {
    kind: 'created',
    name: 'Take 1',
    id: take.id,
    audio: { format: fmt, data: [new Float32Array([1])] },
  })
  assert.equal(session.openId, take.id)
})

test('a take whose stored file cannot be read back still rejects and is listed', async () => {
  const s = await unsavedSession()
  const error = new Error('The file could not be read.')
  s.store.get = async () => {
    throw error
  }
  await assert.rejects(s.session.finishRecording([[new Float32Array([1])]], 'new'), (e) => e === error)
  assert.deepEqual(await s.names(), ['A', 'Take 2'])
})

test('storeTake reports a stored take deleted before it finished saving', async () => {
  const s = await unsavedSession()
  s.edit()
  s.state.full = true
  await assert.rejects(
    s.session.storeTake(async () => {
      const result = await s.session.finishRecording([[new Float32Array([1])]], 'new')
      if (result.kind === 'stored') await s.store.remove(result.id)
      return result
    }),
    (e: Error) => e.message === 'The take “Take 2” was deleted before it finished saving.',
  )
})

/** Runs `late` during each of the first `times` reads of a file for which `when` is true. Returns the unpatched `get`. */
function duringRead(store: Store, when: (id: string) => boolean, late: (id: string) => unknown, times = 1) {
  const get = store.get.bind(store)
  let left = times
  store.get = async (id) => {
    if (left > 0 && when(id)) {
      left--
      await late(id)
    }
    return get(id)
  }
  return get
}

test('a late edit that cannot be saved keeps the old file open and leaves the take stored', async () => {
  const failures: string[] = []
  const s = await unsavedSession({ failed: (e) => void failures.push((e as Error).name) })
  const get = duringRead(
    s.store,
    (id) => id !== s.id,
    () => {
      s.edit()
      s.state.full = true
    },
  )
  const result = await s.session.storeTake(() => s.session.finishRecording([[new Float32Array([1])]], 'new'))
  assert.equal(result.kind, 'stored')
  assert.equal(s.session.openId, s.id)
  assert.deepEqual(Array.from(s.session.editor.data[0]), [2, 3])
  assert.deepEqual(failures, ['QuotaExceededError'])
  s.state.full = false
  await s.session.flush()
  assert.deepEqual(Array.from((await get(s.id))!.audio.data[0]), [2, 3])
})

test('a late edit is saved before a new take opens', async () => {
  const s = await unsavedSession()
  const get = duringRead(
    s.store,
    (id) => id !== s.id,
    () => s.edit(),
  )
  const result = await s.session.finishRecording([[new Float32Array([1])]], 'new')
  assert.equal(result.kind, 'created')
  assert.equal(s.session.openFile?.name, 'Take 2')
  assert.deepEqual(Array.from((await get(s.id))!.audio.data[0]), [2, 3])
})

test('a late edit is saved before another file opens, and an edit there leaves it saved', async () => {
  const s = await unsavedSession()
  const other = await s.store.create('B', mono(4, 5))
  const get = duringRead(
    s.store,
    (id) => id === other.id,
    () => s.edit(),
  )
  assert.equal(await s.session.open(other.id), true)
  assert.equal(s.session.openId, other.id)
  s.edit()
  await s.session.flush()
  assert.deepEqual(Array.from((await get(s.id))!.audio.data[0]), [2, 3])
  assert.deepEqual(Array.from((await get(other.id))!.audio.data[0]), [5])
})

test('edits made during two successive reads are both saved before the other file opens', async () => {
  const s = await unsavedSession()
  const other = await s.store.create('B', mono(4, 5))
  const get = duringRead(
    s.store,
    (id) => id === other.id,
    () => s.edit(),
    2,
  )
  assert.equal(await s.session.open(other.id), true)
  assert.equal(s.session.openId, other.id)
  assert.deepEqual(Array.from((await get(s.id))!.audio.data[0]), [3])
  assert.equal(s.session.savePending, false)
})

test('opening the open file again keeps an edit made while it is read', async () => {
  const s = await unsavedSession()
  duringRead(
    s.store,
    (id) => id === s.id,
    () => s.edit(),
  )
  await s.session.open(s.id)
  assert.deepEqual(Array.from(s.session.editor.data[0]), [2, 3])
})

test('storeTake reports a new take deleted before it opens', async () => {
  const s = await unsavedSession()
  duringRead(
    s.store,
    (id) => id !== s.id,
    (id) => s.store.remove(id),
  )
  await assert.rejects(
    s.session.storeTake(() => s.session.finishRecording([[new Float32Array([1])]], 'new')),
    (e: Error) => e.message === 'The take “Take 2” was deleted before it finished saving.',
  )
})

test('storeTake reports the open take deleted before it finished saving', async () => {
  const { session, store } = setup()
  await assert.rejects(
    session.storeTake(async () => {
      const result = await session.finishRecording([[new Float32Array([1])]], 'new')
      if (result.kind === 'created') await store.remove(result.id)
      return result
    }),
    /^Error: The file this take went into was deleted\. To keep the take/,
  )
})

test('a failure to read the file being opened is not blamed on the open file', async () => {
  const s = await unsavedSession()
  const other = await s.store.create('B', mono(4))
  const error = new Error('The file could not be read.')
  s.store.get = async () => {
    // An edit made while the read runs is waiting when it fails.
    s.edit()
    throw error
  }
  await assert.rejects(s.session.open(other.id), (e) => e === error)
})

test('an autosave of a file removed elsewhere is not reported as saved', async () => {
  let saved = 0
  const s = await unsavedSession({ saved: () => void saved++ })
  s.state.full = true
  s.edit()
  await assert.rejects(s.session.flush())
  s.state.full = false
  await s.store.remove(s.id)
  s.edit()
  await s.session.flush()
  assert.equal(saved, 0)
  assert.equal(s.session.savePending, false)
})

test('create stores nothing when an insert take starts while the open file is saving', async () => {
  const { session, store } = setup()
  const a = await session.create('A', mono(1, 2))
  const save = store.save.bind(store)
  let release: (() => void) | undefined
  const held = new Promise<void>((r) => (release = r))
  store.save = async (rec) => {
    await held
    return save(rec)
  }
  session.editor.select(0, 1)
  session.editor.delete()
  const created = session.create('C', mono(5))
  session.startTake('insert')
  release?.()
  await assert.rejects(created, /^Error: Stop recording first\.$/)
  assert.deepEqual(
    (await store.list()).map((f) => f.name),
    ['A'],
  )
  assert.equal(session.openId, a.id)
})

test('open leaves the open file in place when an insert take starts while the other is being read', async () => {
  const { session, store } = setup()
  const b = await session.create('B', mono(5))
  const a = await session.create('A', mono(1, 2))
  const get = store.get.bind(store)
  store.get = async (id) => {
    const rec = await get(id)
    session.startTake('insert')
    return rec
  }
  assert.equal(await session.open(b.id), false)
  assert.equal(session.openId, a.id)
  const result = await session.finishRecording([block([9])], 'insert')
  assert.equal(result.kind, 'inserted')
  assert.deepEqual(Array.from(session.editor.data[0]), [9, 1, 2])
})

test('a new file stored before the open one fails to save is listed', async () => {
  const s = await unsavedSession()
  const create = s.store.create.bind(s.store)
  s.store.create = async (name, audio) => {
    s.edit()
    s.state.full = true
    return create(name, audio)
  }
  await assert.rejects(s.session.create('C', mono(5)), unsavedA)
  assert.deepEqual(s.session.files.map((f) => f.name).toSorted(), ['A', 'C'])
  assert.equal(s.session.openId, s.id)
})

test('a take kept while the open file cannot be saved is listed at once', async () => {
  const s = await unsavedSession()
  let shown: string[] = []
  s.session.onFilesChanged = () => (shown = s.session.files.map((f) => f.name).toSorted())
  s.edit()
  s.state.full = true
  const result = await s.session.finishRecording([[new Float32Array([1])]], 'new')
  assert.equal(result.kind, 'stored')
  assert.deepEqual(shown, ['A', 'Take 2'])
})

test('a new file that cannot be read back after storing is still listed', async () => {
  const { session, store } = setup()
  const error = new Error('The file could not be read.')
  store.get = async () => {
    throw error
  }
  await assert.rejects(session.create('A', mono(1)), (e) => e === error)
  assert.deepEqual(
    session.files.map((f) => f.name),
    ['A'],
  )
})

test('removeFile during a long save stops it before every chunk is written, and leaves nothing of the file', async () => {
  const backend = memoryBackend()
  const store = new Store(backend, () => 'a', Date.now, undefined, { chunkFrames: 1, oneWriteBytes: 0 })
  const timers = { set: () => 0, clear: () => {} }
  const files: AudioFiles = { decode: async () => mono(1), download: () => {} }
  const session = new Session({
    store,
    files,
    runChain: async (data) => [...data],
    timers,
    clock: () => 0,
    defaultFormat: fmt,
  })
  await session.create('A', mono(1, 2, 3, 4, 5, 6))
  const put = backend.samples.putChunk
  let written = 0
  let started!: () => void
  const running = new Promise<void>((resolve) => (started = resolve))
  backend.samples.putChunk = async (id, generation, index, chunk) => {
    await new Promise((resolve) => setImmediate(resolve))
    await put(id, generation, index, chunk)
    written++
    started()
  }
  session.editor.select(0, 1)
  session.editor.delete()
  const saving = session.flush()
  await running
  await session.removeFile('a')
  await saving
  assert.ok(written < 5, `${written} of 5 chunks written`)
  assert.equal(session.openId, null)
  assert.equal(await store.has('a'), false)
  for (let index = 0; index < 5; index++) assert.equal(await backend.samples.chunk('a', 1, index), undefined)
  await session.flush()
  assert.equal(await store.has('a'), false)
})
