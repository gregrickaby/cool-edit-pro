import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEditDialogs, type EditDialogsDeps } from '../../../src/presentation/edit-dialogs/edit-dialogs.ts'
import { FORMAT_KEY } from '../../../src/presentation/edit-dialogs/new-waveform-model.ts'
import { DISPLAY_KEY } from '../../../src/presentation/edit-dialogs/settings-model.ts'

interface Fakes {
  multitrackShown?: boolean
  newFileThrows?: boolean
  newFileStaysClosed?: boolean
  adjusted?: boolean
  converted?: boolean
  convertThrows?: boolean
  setTempoRejects?: boolean
  storageThrows?: boolean
  selection?: { start: number; end: number; extra?: number } | null
}

const FORMAT = { sampleRate: 44100, channels: 2, bits: 16 }

function setup(f: Fakes = {}) {
  const log: string[] = []
  const status: string[] = []
  const opened: Record<string, any> = {}
  const saved: Record<string, string> = {}
  const deps = {
    session: {
      openId: f.newFileStaysClosed ? 'old' : 'new',
      defaultFormat: FORMAT,
      tempo: 'file tempo',
      newFile: async () => {
        if (f.newFileThrows) throw new Error('disk full')
        log.push('newFile')
        return { id: 'new', name: 'Untitled 2' }
      },
      setDefaultFormat: () => void log.push('setDefaultFormat'),
      adjustSampleRate: (rate: number) => {
        log.push(`adjust ${rate}`)
        return f.adjusted ?? true
      },
      convertSampleType: () => {
        if (f.convertThrows) throw new Error('too long')
        log.push('convert')
        return f.converted ?? true
      },
      setTempo: async () => {
        log.push('file setTempo')
        if (f.setTempoRejects) throw new Error('quota')
      },
    },
    editor: {
      format: { sampleRate: 48000, channels: 2, bits: 32 },
      selection: f.selection === undefined ? { start: 10, end: 20, extra: 1 } : f.selection,
      cursor: 5,
    },
    multitrack: {
      range: { start: 100, end: 200 },
      tempo: 'session tempo',
      session: { sampleRate: 96000 },
      cursor: 50,
      setTempo: () => void log.push('session setTempo'),
    },
    storage: {
      setItem: (k: string, v: string) => {
        if (f.storageThrows) throw new Error('blocked')
        saved[k] = v
      },
    },
    multitrackShown: () => f.multitrackShown ?? false,
    displayPrefs: () => ({ symmetricDither: true, customFps: 30 }),
    applyDisplay: () => void log.push('applyDisplay'),
    stopPlayback: () => void log.push('stop'),
    fileOpened: () => void log.push('fileOpened'),
    render: () => void log.push('render'),
    renderMultitrack: () => void log.push('renderMultitrack'),
    scheduleSave: () => void log.push('save'),
    setStatus: (t: string) => void status.push(t),
    now: () => 0,
    openNewWaveform: (o: unknown) => void (opened.newWaveform = o),
    openAdjustRate: (o: unknown) => void (opened.adjustRate = o),
    openEditTempo: (o: unknown) => void (opened.editTempo = o),
    openConvertType: (o: unknown) => void (opened.convert = o),
    openSettings: (o: unknown) => void (opened.settings = o),
  }
  const dialogs = createEditDialogs(deps as unknown as EditDialogsDeps)
  return { dialogs, log, status, opened, saved }
}

const settle = () => new Promise((r) => setTimeout(r))

test('New sets the default format, saves it, and creates the file', async () => {
  const s = setup()
  s.dialogs.openNew()
  assert.equal(s.opened.newWaveform.format, FORMAT)
  s.opened.newWaveform.create(FORMAT)
  await settle()
  assert.deepEqual(s.log, ['setDefaultFormat', 'stop', 'newFile', 'fileOpened', 'render'])
  assert.ok(s.saved[FORMAT_KEY])
  assert.deepEqual(s.status, ['Created “Untitled 2”.'])
})

test('New still creates the file when storage is blocked', async () => {
  const s = setup({ storageThrows: true })
  s.dialogs.openNew()
  s.opened.newWaveform.create(FORMAT)
  await settle()
  assert.deepEqual(s.log, ['setDefaultFormat', 'stop', 'newFile', 'fileOpened', 'render'])
})

test('New says a file that did not open was added, and keeps the view', async () => {
  const s = setup({ newFileStaysClosed: true })
  s.dialogs.openNew()
  s.opened.newWaveform.create(FORMAT)
  await settle()
  assert.deepEqual(s.log, ['setDefaultFormat', 'stop', 'newFile', 'render'])
  assert.deepEqual(s.status, ['Added “Untitled 2” to the Files tab.'])
})

test('New shows why the file could not be created', async () => {
  const s = setup({ newFileThrows: true })
  s.dialogs.openNew()
  s.opened.newWaveform.create(FORMAT)
  await settle()
  assert.deepEqual(s.status, ['disk full'])
  assert.deepEqual(s.log, ['setDefaultFormat', 'stop'])
})

test('Adjust Sample Rate reports the new rate only when it changed', () => {
  const s = setup()
  s.dialogs.openAdjustRate()
  assert.equal(s.opened.adjustRate.sampleRate, 48000)
  s.opened.adjustRate.adjust(22050)
  assert.deepEqual(s.log, ['stop', 'adjust 22050', 'render'])
  assert.deepEqual(s.status, ['Sample rate set to 22050 Hz.'])
  const same = setup({ adjusted: false })
  same.dialogs.openAdjustRate()
  same.opened.adjustRate.adjust(48000)
  assert.deepEqual(same.status, [])
})

test('Edit Tempo in the Edit View reads the file and saves its tempo', async () => {
  const s = setup()
  s.dialogs.openEditTempo()
  const o = s.opened.editTempo
  assert.equal(o.tempo, 'file tempo')
  assert.deepEqual(o.context, { sampleRate: 48000, selection: { start: 10, end: 20 }, cursor: 5 })
  assert.equal(o.unit, 'beats')
  o.apply('new', 'bars')
  await settle()
  assert.deepEqual(s.log, ['file setTempo', 'render'])
})

test('Edit Tempo shows a failed save and still redraws', async () => {
  const s = setup({ setTempoRejects: true })
  s.dialogs.openEditTempo()
  s.opened.editTempo.apply('new', 'beats')
  await settle()
  assert.deepEqual(s.status, ['The tempo could not be saved: quota'])
  assert.equal(s.log.at(-1), 'render')
})

test('Edit Tempo in the Multitrack View sets the session tempo', () => {
  const s = setup({ multitrackShown: true })
  s.dialogs.openEditTempo()
  const o = s.opened.editTempo
  assert.equal(o.tempo, 'session tempo')
  assert.deepEqual(o.context, { sampleRate: 96000, selection: { start: 100, end: 200 }, cursor: 50 })
  o.apply('new', 'beats')
  assert.deepEqual(s.log, ['session setTempo', 'renderMultitrack', 'save'])
})

test('Edit Tempo passes no selection when there is none, and keeps the last unit', () => {
  const s = setup({ selection: null })
  s.dialogs.openEditTempo()
  assert.equal(s.opened.editTempo.context.selection, null)
  s.opened.editTempo.apply('t', 'bars')
  s.dialogs.openEditTempo()
  assert.equal(s.opened.editTempo.unit, 'bars')
})

test('Convert Sample Type reports the new format, or why it failed', () => {
  const s = setup()
  s.dialogs.openConvert()
  assert.equal(s.opened.convert.symmetric, true)
  s.opened.convert.convert({})
  assert.deepEqual(s.log, ['stop', 'convert', 'render'])
  assert.deepEqual(s.status, ['Converted to 48000 Hz, Stereo, 32-bit float.'])
  const bad = setup({ convertThrows: true })
  bad.dialogs.openConvert()
  bad.opened.convert.convert({})
  assert.deepEqual(bad.status, ['Convert failed: too long'])
  assert.deepEqual(bad.log, ['stop', 'render'])
})

test('Settings applies the prefs, then saves them', () => {
  const s = setup()
  s.dialogs.openSettings()
  assert.deepEqual(s.opened.settings.prefs, { symmetricDither: true, customFps: 30 })
  s.opened.settings.apply({ customFps: 25 })
  assert.deepEqual(s.log, ['applyDisplay'])
  assert.ok(s.saved[DISPLAY_KEY])
})

test('Settings still applies when storage is blocked', () => {
  const s = setup({ storageThrows: true })
  s.dialogs.openSettings()
  assert.doesNotThrow(() => s.opened.settings.apply({ customFps: 25 }))
  assert.deepEqual(s.log, ['applyDisplay'])
})
