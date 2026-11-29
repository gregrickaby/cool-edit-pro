import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { MultitrackSession } from '../../../src/domain/multitrack.ts'
import { DEFAULT_TEMPO } from '../../../src/domain/tempo.ts'
import {
  createMultitrackShell,
  type MultitrackShellDeps,
} from '../../../src/presentation/multitrack/multitrack-shell.ts'
import { parseTimeAs, type TimeFormat } from '../../../src/presentation/waveform.ts'
import type { PlaySource } from '../../../src/presentation/edit-view/transport.ts'

interface Fakes {
  shown?: boolean
  range?: { start: number; end: number } | null
  cursor?: number
  playhead?: number | null
  focused?: string
  storedView?: string | null
  getThrows?: boolean
  setThrows?: boolean
  sampleRate?: number
  blockEnd?: number
  view?: { start: number; end: number }
  format?: TimeFormat
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const texts: Record<string, { textContent: string | null }> = {}
  const inputs: Record<string, { value: string }> = {}
  const stored: Record<string, string> = {}
  const state = { shown: f.shown ?? true }
  const session: MultitrackSession = {
    sampleRate: f.sampleRate ?? 1000,
    bits: 16,
    tracks: f.blockEnd === undefined ? [] : [{ blocks: [{ start: 0, length: f.blockEnd }] } as never],
  }
  const multitrack = {
    session,
    cursor: f.cursor ?? 0,
    range: f.range ?? null,
    tempo: DEFAULT_TEMPO,
    mix: (start: number, frames: number) => {
      log.push(`mix ${start} ${frames}`)
      return [new Float32Array(frames), new Float32Array(frames)] as [Float32Array, Float32Array]
    },
  }
  const sources: (PlaySource | null)[] = []
  const deps: MultitrackShellDeps = {
    multitrack,
    mtView: () => ({
      visible: () => f.view ?? { start: 0, end: 2000 },
      typeTime: (kind, field, frames) => void log.push(`typeTime ${kind} ${field} ${frames}`),
    }),
    timeFormat: () => f.format ?? 'samples',
    customFps: () => 30,
    playhead: () => f.playhead ?? null,
    stopPlayback: () => void log.push('stopPlayback'),
    renderMultitrack: () => void log.push('renderMultitrack'),
    text: (id) => (texts[id] ??= { textContent: null }),
    input: (id) => (inputs[id] ??= { value: 'old' }),
    activeElement: () => (f.focused ? (inputs[f.focused] ??= { value: 'old' }) : null),
    storage: {
      getItem: (key) => {
        if (f.getThrows) throw new Error('blocked')
        return key === 'cool-edit-pro-view' ? (f.storedView ?? null) : null
      },
      setItem: (key, value) => {
        if (f.setThrows) throw new Error('blocked')
        stored[key] = value
      },
    },
    shown: () => state.shown,
    setShown: (on) => {
      state.shown = on
      log.push(`setShown ${on}`)
    },
    closeWindows: () => void log.push('closeWindows'),
    closeMenus: () => void log.push('closeMenus'),
    setSource: (source) => {
      sources.push(source)
      log.push(`setSource ${source ? 'player' : 'null'}`)
    },
    setChromeShown: (on) => void log.push(`chrome ${on}`),
    updateTrackControls: () => void log.push('updateTrackControls'),
    syncEnvelopeButtons: () => void log.push('syncEnvelopeButtons'),
    syncEditChannelButtons: () => void log.push('syncEditChannelButtons'),
    render: () => void log.push('render'),
    updateButtons: () => void log.push('updateButtons'),
  }
  const shell = createMultitrackShell(deps)
  return { shell, log, texts, inputs, stored, state, sources }
}

test('typedIntoSession does nothing in the Edit View', () => {
  const s = setup({ shown: false })
  assert.equal(s.shell.typedIntoSession('sel', 'begin', '5'), false)
  assert.deepEqual(s.log, [])
})

test('a valid Sel time stops playback, is typed in and renders', () => {
  const s = setup()
  assert.equal(s.shell.typedIntoSession('sel', 'begin', '500'), true)
  assert.deepEqual(s.log, ['stopPlayback', 'typeTime sel begin 500', 'renderMultitrack'])
})

test('a valid View time leaves playback running', () => {
  const s = setup()
  assert.equal(s.shell.typedIntoSession('view', 'end', '800'), true)
  assert.deepEqual(s.log, ['typeTime view end 800', 'renderMultitrack'])
})

test('a typed length is parsed as a length, and a begin as a position', () => {
  const s = setup({ format: 'bars' })
  s.shell.typedIntoSession('sel', 'length', '2:1.00')
  s.shell.typedIntoSession('sel', 'begin', '2:1.00')
  const length = parseTimeAs('bars', '2:1.00', 1000, undefined, DEFAULT_TEMPO, false)
  const begin = parseTimeAs('bars', '2:1.00', 1000, undefined, DEFAULT_TEMPO, true)
  assert.notEqual(length, begin)
  assert.ok(s.log.includes(`typeTime sel length ${length}`))
  assert.ok(s.log.includes(`typeTime sel begin ${begin}`))
})

test('an invalid time still renders, without typing it in', () => {
  const s = setup()
  assert.equal(s.shell.typedIntoSession('sel', 'begin', 'abc'), true)
  assert.deepEqual(s.log, ['renderMultitrack'])
})

test('showDeck does nothing in the Edit View', () => {
  const s = setup({ shown: false })
  s.shell.showDeck()
  assert.deepEqual(s.texts, {})
  assert.deepEqual(s.inputs, {})
})

test('showDeck fills the time, the Sel and View boxes and the length', () => {
  const s = setup({
    range: { start: 100, end: 400 },
    cursor: 50,
    blockEnd: 900,
    view: { start: 10, end: 2010 },
  })
  s.shell.showDeck()
  assert.equal(s.texts['time']?.textContent, '50')
  assert.equal(s.inputs['sel-begin']?.value, '100')
  assert.equal(s.inputs['sel-end']?.value, '400')
  assert.equal(s.inputs['sel-len']?.value, '300')
  assert.equal(s.inputs['view-begin']?.value, '10')
  assert.equal(s.inputs['view-end']?.value, '2010')
  assert.equal(s.inputs['view-len']?.value, '2000')
  assert.equal(s.texts['len']?.textContent, '900')
})

test('showDeck leaves the focused box alone', () => {
  const s = setup({ range: { start: 100, end: 400 }, focused: 'sel-begin' })
  s.shell.showDeck()
  assert.equal(s.inputs['sel-begin']?.value, 'old')
  assert.equal(s.inputs['sel-end']?.value, '400')
})

test('showDeck blanks the end of an empty selection', () => {
  const s = setup({ cursor: 70 })
  s.shell.showDeck()
  assert.equal(s.inputs['sel-begin']?.value, '70')
  assert.equal(s.inputs['sel-end']?.value, '')
  assert.equal(s.inputs['sel-len']?.value, '0')
})

test('showDeck shows the play cursor while playing, else the cursor', () => {
  const playing = setup({ cursor: 50, playhead: 300 })
  playing.shell.showDeck()
  assert.equal(playing.texts['time']?.textContent, '300')
  const stopped = setup({ cursor: 50 })
  stopped.shell.showDeck()
  assert.equal(stopped.texts['time']?.textContent, '50')
})

test('the player reads the sample rate live', () => {
  const s = setup({ sampleRate: 44100 })
  assert.equal(s.shell.player.sampleRate, 44100)
})

test('the player mixes the session', () => {
  const s = setup()
  const [left] = s.shell.player.mix(10, 4)
  assert.equal(left?.length, 4)
  assert.deepEqual(s.log, ['mix 10 4'])
})

test('the player context is as long as the session or the selection end, whichever is larger', () => {
  const longer = setup({ blockEnd: 900, range: { start: 0, end: 400 }, cursor: 5 })
  const context = longer.shell.player.context()
  assert.equal(context.length, 900)
  assert.equal(context.cursor, 5)
  assert.deepEqual(context.selection, { start: 0, end: 400 })
  assert.deepEqual(context.view, { start: 0, end: 2000 })
  const past = setup({ blockEnd: 900, range: { start: 800, end: 1500 } })
  assert.equal(past.shell.player.context().length, 1500)
})

test('wasShown is true only for the Multitrack View', () => {
  assert.equal(setup({ storedView: 'multitrack' }).shell.wasShown(), true)
  assert.equal(setup({ storedView: 'edit' }).shell.wasShown(), false)
  assert.equal(setup().shell.wasShown(), false)
})

test('wasShown is false when storage throws', () => {
  assert.equal(setup({ getThrows: true, storedView: 'multitrack' }).shell.wasShown(), false)
})

test('show(true) switches to the Multitrack View in order', () => {
  const s = setup({ shown: false })
  s.shell.show(true)
  assert.deepEqual(s.log, [
    'setShown true',
    'closeMenus',
    'setSource player',
    'chrome true',
    'updateTrackControls',
    'syncEnvelopeButtons',
    'renderMultitrack',
    'updateButtons',
  ])
  assert.equal(s.stored['cool-edit-pro-view'], 'multitrack')
  assert.equal(s.sources[0], s.shell.player)
})

test('show(false) closes the windows and switches to the Edit View in order', () => {
  const s = setup()
  s.shell.show(false)
  assert.deepEqual(s.log, [
    'setShown false',
    'closeWindows',
    'closeMenus',
    'setSource null',
    'chrome false',
    'syncEditChannelButtons',
    'render',
    'updateButtons',
  ])
  assert.equal(s.stored['cool-edit-pro-view'], 'edit')
  assert.equal(s.sources[0], null)
})

test('a throwing storage still switches the view', () => {
  const s = setup({ shown: false, setThrows: true })
  s.shell.show(true)
  assert.equal(s.state.shown, true)
  assert.deepEqual(s.stored, {})
  assert.ok(s.log.includes('updateButtons'))
})
