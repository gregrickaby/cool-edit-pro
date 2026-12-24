import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createMultitrackDialogs,
  type MultitrackDialogsDeps,
} from '../../../src/presentation/multitrack/multitrack-dialogs.ts'

interface Fakes {
  tracks?: { name: string; fx?: unknown[]; input?: string }[]
  selected?: unknown[]
  presetsThrow?: boolean
  storageThrows?: boolean
  stored?: string | null
  recording?: boolean
  busy?: boolean
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const status: string[] = []
  const opened: Record<string, any> = {}
  const windows: Record<string, { refreshed: number; closed: boolean; onClose?: () => void }> = {}
  const fakeWindow = (name: string) => {
    const w = { refreshed: 0, closed: false, onClose: undefined as (() => void) | undefined }
    windows[name] = w
    return {
      refresh: () => void w.refreshed++,
      handle: {
        close: () => {
          w.closed = true
          w.onClose?.()
        },
        onClose: (fn: () => void) => {
          w.onClose = fn
        },
      },
    }
  }
  const saved: Record<string, string> = {}
  const state = { busy: f.busy ?? false }
  const multitrack = {
    session: { tracks: f.tracks ?? [{ name: 'Track 1' }, { name: 'Track 2', fx: [] }], sampleRate: 48000, bits: 32 },
    currentTrack: 0,
    selected: f.selected ?? [],
    tempo: 'tempo',
    metronome: 'metronome',
    smpteStartMs: 0,
    key: '',
    notes: '',
    cursor: 0,
    trackEq: () => 'eq',
    sourceName: () => 'Take 1',
    setRecordInput: (...a: unknown[]) => void log.push(`input ${JSON.stringify(a)}`),
    setTrackProps: (i: number) => void log.push(`props ${i}`),
    setTrackEq: (i: number) => void log.push(`eq ${i}`),
    setMasterDb: (db: number) => void log.push(`master ${db}`),
    setTrackFx: (i: number) => void log.push(`fx ${i}`),
    setBlockProps: () => void log.push('block'),
    setTempo: () => void log.push('tempo'),
    setMetronome: () => void log.push('metronome'),
    setSmpteStartMs: () => void log.push('smpte'),
    setKey: () => void log.push('key'),
    setNotes: () => void log.push('notes'),
    setPreMixBits: (b: number) => void log.push(`bits ${b}`),
  }
  const deps = {
    multitrack,
    busy: () => state.busy,
    transport: {
      devices: ['mic'],
      deviceId: 'mic',
      recordMode: 'raw',
      recording: f.recording ?? false,
      listDevices: async () => void log.push('list'),
      setRecordMode: (m: string) => void log.push(`mode ${m}`),
      setDevice: (d: string) => void log.push(`device ${d}`),
    },
    library: {
      presets: async () => {
        if (f.presetsThrow) throw new Error('db closed')
        return []
      },
    },
    storage: {
      getItem: () => {
        if (f.storageThrows) throw new Error('blocked')
        return f.stored ?? null
      },
      setItem: (k: string, v: string) => {
        if (f.storageThrows) throw new Error('blocked')
        saved[k] = v
      },
    },
    timeFormat: () => 'decimal',
    customFps: () => 30,
    updateTrackControls: () => void log.push('controls'),
    render: () => void log.push('render'),
    updateButtons: () => void log.push('buttons'),
    scheduleSave: () => void log.push('save'),
    renderTrackFx: async () => void log.push('renderFx'),
    setStatus: (t: string) => void status.push(t),
    openDevices: (o: unknown) => void (opened.devices = o),
    openRecordDevice: (o: unknown) => void (opened.recordDevice = o),
    openEffectsRack: (o: unknown) => void (opened.rack = o),
    openTrackInfo: (o: unknown) => void (opened.trackInfo = o),
    openSessionProps: (o: unknown) => void (opened.sessionProps = o),
    openWaveBlockProps: (o: unknown) => void (opened.blockProps = o),
    openMixerWindow: (o: unknown) => {
      opened.mixer = o
      return fakeWindow('mixer')
    },
    openTrackEqWindow: (o: unknown) => {
      opened.trackEq = o
      return fakeWindow('trackEq')
    },
  }
  const dialogs = createMultitrackDialogs(deps as unknown as MultitrackDialogsDeps)
  return { dialogs, multitrack, log, status, opened, windows, saved, state }
}

test('Device Order lists the devices first and applies the mode and device', async () => {
  const s = setup()
  await s.dialogs.openDevices()
  assert.equal(s.log[0], 'list')
  assert.equal(s.opened.devices.canChange, true)
  s.opened.devices.apply({ deviceId: 'line', mode: 'processed' })
  assert.deepEqual(s.log.slice(1), ['mode processed', 'device line'])
})

test('Device Order can not change the device while recording', async () => {
  const s = setup({ recording: true })
  await s.dialogs.openDevices()
  assert.equal(s.opened.devices.canChange, false)
})

test('Recording Device makes the track current, then sets its input and saves', async () => {
  const s = setup()
  await s.dialogs.openRecordDevice(1)
  assert.equal(s.multitrack.currentTrack, 1)
  s.log.length = 0
  s.opened.recordDevice.apply({ input: 'left', sameForAll: true, deviceId: undefined })
  assert.deepEqual(s.log, ['input [1,"left",true]', 'save'])
  s.log.length = 0
  s.opened.recordDevice.apply({ input: 'left', sameForAll: false, deviceId: 'line' })
  assert.deepEqual(s.log, ['input [1,"left",false]', 'device line', 'save'])
})

test('Recording Device Properties opens Device Order', async () => {
  const s = setup()
  await s.dialogs.openRecordDevice(0)
  s.opened.recordDevice.properties()
  await new Promise((r) => setTimeout(r))
  assert.ok(s.opened.devices)
})

test('the effects rack does nothing for a track that does not exist', async () => {
  const s = setup()
  await s.dialogs.openEffectsRack(5)
  assert.equal(s.opened.rack, undefined)
})

test('the effects rack shows why when the presets can not load', async () => {
  const s = setup({ presetsThrow: true })
  await s.dialogs.openEffectsRack(0)
  assert.equal(s.opened.rack, undefined)
  assert.deepEqual(s.status, ['The presets could not be loaded: db closed'])
})

test('the effects rack sets the track fx, saves and starts background mixing', async () => {
  const s = setup()
  await s.dialogs.openEffectsRack(1)
  assert.equal(s.multitrack.currentTrack, 1)
  s.log.length = 0
  s.opened.rack.apply([])
  assert.deepEqual(s.log, ['fx 1', 'controls', 'save', 'renderFx'])
})

test('Track Info does nothing without a current track', async () => {
  const s = setup({ tracks: [] })
  await s.dialogs.openTrackInfo()
  assert.equal(s.opened.trackInfo, undefined)
})

test('Track Info applies the props and the device, and refreshes the Mixers window', async () => {
  const s = setup()
  s.dialogs.toggleMixer()
  await s.dialogs.openTrackInfo()
  s.log.length = 0
  s.opened.trackInfo.apply({ mute: true }, 'line')
  assert.deepEqual(s.log, ['props 0', 'device line', 'controls', 'render', 'save', 'buttons'])
  assert.equal(s.windows.mixer.refreshed, 1)
})

test('the Mixers window toggles, and the shown flag follows its close', () => {
  const s = setup()
  assert.equal(s.dialogs.mixerShown(), false)
  s.dialogs.toggleMixer()
  assert.equal(s.dialogs.mixerShown(), true)
  s.dialogs.toggleMixer()
  assert.equal(s.windows.mixer.closed, true)
  assert.equal(s.dialogs.mixerShown(), false)
})

test('a track change in the Mixers window redraws, saves and refreshes the EQ window', () => {
  const s = setup()
  s.dialogs.toggleMixer()
  s.dialogs.toggleTrackEq()
  s.log.length = 0
  s.opened.mixer.setTrack(2, { mute: true })
  assert.deepEqual(s.log, ['props 2', 'controls', 'render', 'save', 'buttons'])
  assert.equal(s.windows.trackEq.refreshed, 1)
  s.log.length = 0
  s.opened.mixer.setMaster(-3)
  assert.deepEqual(s.log, ['master -3', 'save'])
})

test('the Track EQ window edits the current track and refreshes the Mixers window', () => {
  const s = setup()
  s.dialogs.toggleMixer()
  s.dialogs.toggleTrackEq()
  s.multitrack.currentTrack = 1
  assert.deepEqual(s.opened.trackEq.track(), { name: 'Track 2', eq: 'eq' })
  s.log.length = 0
  s.opened.trackEq.apply({})
  assert.deepEqual(s.log, ['eq 1', 'save'])
  assert.equal(s.windows.mixer.refreshed, 1)
})

test('showTrackEq refreshes an open EQ window instead of closing it', () => {
  const s = setup()
  s.dialogs.showTrackEq()
  assert.equal(s.dialogs.trackEqShown(), true)
  s.dialogs.showTrackEq()
  assert.equal(s.dialogs.trackEqShown(), true)
  assert.equal(s.windows.trackEq.refreshed, 1)
})

test('refreshWindows and closeWindows reach both windows, and do nothing when none shows', () => {
  const s = setup()
  s.dialogs.refreshWindows()
  s.dialogs.closeWindows()
  s.dialogs.toggleMixer()
  s.dialogs.toggleTrackEq()
  s.dialogs.refreshWindows()
  assert.equal(s.windows.mixer.refreshed, 1)
  assert.equal(s.windows.trackEq.refreshed, 1)
  s.dialogs.closeWindows()
  assert.equal(s.dialogs.mixerShown(), false)
  assert.equal(s.dialogs.trackEqShown(), false)
})

test('Session Properties reads the custom signatures, and saves them', () => {
  const s = setup({ stored: '[]' })
  s.dialogs.openSessionProps('metronome')
  assert.equal(s.opened.sessionProps.tab, 'metronome')
  assert.deepEqual(s.opened.sessionProps.custom, [])
  assert.equal(s.opened.sessionProps.offset.customFps, 30)
  s.opened.sessionProps.saveCustom([])
  assert.equal(s.saved['cool-edit-pro-signatures'], '[]')
})

test('Session Properties opens when storage is blocked', () => {
  const s = setup({ storageThrows: true })
  s.dialogs.openSessionProps()
  assert.deepEqual(s.opened.sessionProps.custom, [])
  assert.doesNotThrow(() => s.opened.sessionProps.saveCustom([]))
})

test('Session Properties applies every tab, then redraws and saves', () => {
  const s = setup()
  s.dialogs.openSessionProps()
  s.opened.sessionProps.apply({ bits: 16 })
  assert.deepEqual(s.log, ['tempo', 'metronome', 'smpte', 'key', 'notes', 'bits 16', 'render', 'save'])
})

test('Wave Block Properties needs exactly one selected block', () => {
  assert.equal(setupBlocks([]).opened.blockProps, undefined)
  assert.equal(setupBlocks([{}, {}]).opened.blockProps, undefined)
  const s = setupBlocks([{ source: 's' }])
  assert.equal(s.opened.blockProps.name, 'Take 1')
  s.opened.blockProps.apply({})
  assert.deepEqual(s.log, ['block', 'render', 'save'])
})

function setupBlocks(selected: unknown[]) {
  const s = setup({ selected })
  s.dialogs.openWaveBlockProps()
  return s
}

/** Lets a refused control's window refresh, which waits for the control's own handler. */
const settled = () => new Promise((r) => setTimeout(r))

test('the Mixers window changes nothing while busy, and shows the session values again', async () => {
  const s = setup()
  s.dialogs.toggleMixer()
  s.state.busy = true
  s.log.length = 0
  const edits = [
    () => s.opened.mixer.setTrack(0, { mute: true }),
    () => s.opened.mixer.setEq(0, { midGainDb: 3 }),
    () => s.opened.mixer.setMaster(-3),
  ]
  for (const [i, edit] of edits.entries()) {
    edit()
    await settled()
    assert.deepEqual(s.log, [])
    assert.equal(s.windows.mixer.refreshed, i + 1)
  }
})

test('the Track EQ window changes nothing while busy, and shows the track values again', async () => {
  const s = setup()
  s.dialogs.toggleTrackEq()
  s.state.busy = true
  s.opened.trackEq.apply({ midGainDb: 3 })
  await settled()
  assert.deepEqual(s.log, [])
  assert.equal(s.windows.trackEq.refreshed, 1)
})

const applies: Record<string, (s: ReturnType<typeof setup>) => Promise<() => void>> = {
  'Recording Device': async (s) => {
    await s.dialogs.openRecordDevice(0)
    return () => s.opened.recordDevice.apply({ input: 'left', sameForAll: false, deviceId: 'line' })
  },
  'the effects rack': async (s) => {
    await s.dialogs.openEffectsRack(0)
    return () => s.opened.rack.apply([])
  },
  'Track Info': async (s) => {
    await s.dialogs.openTrackInfo()
    return () => s.opened.trackInfo.apply({ mute: true }, 'line')
  },
  'Session Properties': async (s) => {
    s.dialogs.openSessionProps()
    return () => s.opened.sessionProps.apply({ bits: 16 })
  },
  'Wave Block Properties': async (s) => {
    s.multitrack.selected = [{ source: 's' }]
    s.dialogs.openWaveBlockProps()
    return () => s.opened.blockProps.apply({})
  },
}

for (const [name, open] of Object.entries(applies)) {
  test(`${name} applies nothing while busy`, async () => {
    const s = setup()
    const apply = await open(s)
    s.state.busy = true
    s.log.length = 0
    apply()
    assert.deepEqual(s.log, [])
  })
}

test('Recording Device, the effects rack and Track Info do not open when a mix starts while they load', async () => {
  const s = setup()
  const device = s.dialogs.openRecordDevice(1)
  const rack = s.dialogs.openEffectsRack(1)
  const info = s.dialogs.openTrackInfo()
  s.state.busy = true
  await Promise.all([device, rack, info])
  assert.equal(s.opened.trackInfo, undefined)
  assert.equal(s.opened.recordDevice, undefined)
  assert.equal(s.opened.rack, undefined)
  assert.equal(s.multitrack.currentTrack, 0)
})

for (const [open, name] of [
  ['openRecordDevice', 'Recording Device'],
  ['openEffectsRack', 'the effects rack'],
] as const) {
  test(`opening ${name} redraws the view with that track current`, async () => {
    const s = setup()
    await s.dialogs[open](1)
    assert.equal(s.multitrack.currentTrack, 1)
    assert.ok(s.log.includes('render'), s.log.join(', '))
  })
}
