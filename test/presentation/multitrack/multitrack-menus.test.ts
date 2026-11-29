import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBlock, createSession, type WaveBlock } from '../../../src/domain/multitrack.ts'
import {
  createMultitrackMenus,
  type MultitrackMenusDeps,
} from '../../../src/presentation/multitrack/multitrack-menus.ts'
import type { TimeFormat } from '../../../src/presentation/waveform.ts'

type OpenCheckMenu = MultitrackMenusDeps['openCheckMenu']
type Rows = Parameters<OpenCheckMenu>[1]

const event = {} as MouseEvent

function setup(options: { busy?: boolean; blocks?: WaveBlock[]; selected?: WaveBlock[] } = {}) {
  const log: string[] = []
  const menus: { rows: Rows; pick: (id: string) => void }[] = []
  const session = createSession(48000, 16, 2)
  session.tracks[0]!.blocks = options.blocks ?? []
  const multitrack: MultitrackMenusDeps['multitrack'] = {
    snapping: { blocks: true, rulerCoarse: false, rulerFine: false },
    range: null,
    selected: options.selected ?? [],
    session,
    setTrackProps: (index, props) => void log.push(`props ${index} ${JSON.stringify(props)}`),
    onlySoloed: (index) => index === 1,
    soloOnly: (index) => void log.push(`soloOnly ${index}`),
  }
  const deps: MultitrackMenusDeps = {
    busy: () => options.busy ?? false,
    multitrack,
    timeFormat: () => 'decimal' as TimeFormat,
    setTimeFormat: (format) => void log.push(`format ${format}`),
    act: (id) => void log.push(`act ${id}`),
    openEffectsRack: (index) => void log.push(`rack ${index}`),
    openRecordDevice: (index) => void log.push(`device ${index}`),
    showTrackEq: () => void log.push('eq'),
    updateTrackControls: () => void log.push('update'),
    trackControlsChanged: () => void log.push('changed'),
    openCheckMenu: (_e, rows, pick) => void menus.push({ rows, pick }),
  }
  return { menus: createMultitrackMenus(deps), opened: menus, log, multitrack, session }
}

const soloOnlyChecked = (rows: Rows) => rows.some((r) => r !== '-' && r.id === 'track-solo-only' && r.checked)
const enabled = (rows: Rows, id: string) => rows.some((r) => r !== '-' && r.id === id && r.enabled)

test('each menu does nothing while busy', () => {
  const { menus, opened } = setup({ busy: true })
  menus.rulerMenu(event)
  menus.blockMenu(event)
  menus.trackMenu(event, 0)
  assert.equal(opened.length, 0)
})

test('the track menu does nothing for an index with no track', () => {
  const { menus, opened } = setup()
  menus.trackMenu(event, 9)
  assert.equal(opened.length, 0)
})

test('the ruler menu sets a time format and runs snap, zoom, and tempo actions', () => {
  const { menus, opened, log } = setup()
  menus.rulerMenu(event)
  const pick = opened[0]!.pick
  pick('format:smpte')
  pick('snap-blocks')
  pick('zoom-in')
  pick('edit-tempo')
  pick('other')
  assert.deepEqual(log, ['format smpte', 'act snap-blocks', 'act zoom-in', 'act edit-tempo'])
})

test('the ruler menu rows reflect the range', () => {
  const none = setup()
  none.menus.rulerMenu(event)
  assert.equal(enabled(none.opened[0]!.rows, 'zoom-sel'), false)
  const ranged = setup()
  ranged.multitrack.range = { start: 0, end: 10 }
  ranged.menus.rulerMenu(event)
  assert.equal(enabled(ranged.opened[0]!.rows, 'zoom-sel'), true)
})

test('the block menu sends the chosen id to act and reflects the selection', () => {
  const block = createBlock('a', 0, 100)
  const { menus, opened, log } = setup({ selected: [block] })
  menus.blockMenu(event)
  opened[0]!.pick('split-blocks')
  assert.deepEqual(log, ['act split-blocks'])
  const empty = setup()
  empty.menus.blockMenu(event)
  assert.equal(enabled(opened[0]!.rows, 'split-blocks'), true)
  assert.equal(enabled(empty.opened[0]!.rows, 'split-blocks'), false)
})

test('mute, solo, and arm toggle the track against its current value, then update and save', () => {
  const { menus, opened, log, session } = setup()
  session.tracks[0]!.solo = true
  menus.trackMenu(event, 0)
  const pick = opened[0]!.pick
  pick('track-mute')
  pick('track-solo')
  pick('track-arm')
  assert.deepEqual(log, [
    'props 0 {"mute":true}',
    'update',
    'changed',
    'props 0 {"solo":false}',
    'update',
    'changed',
    'props 0 {"armed":true}',
    'update',
    'changed',
  ])
})

test('solo only calls soloOnly with the index, then updates and saves', () => {
  const { menus, opened, log } = setup()
  menus.trackMenu(event, 1)
  opened[0]!.pick('track-solo-only')
  assert.deepEqual(log, ['soloOnly 1', 'update', 'changed'])
})

test('rack, record device, and eq call their opener without an update', () => {
  const { menus, opened, log } = setup()
  menus.trackMenu(event, 1)
  const pick = opened[0]!.pick
  pick('track-rack')
  pick('track-record-device')
  pick('track-eq')
  assert.deepEqual(log, ['rack 1', 'device 1', 'eq'])
})

test('any other track menu item goes to act', () => {
  const { menus, opened, log } = setup()
  menus.trackMenu(event, 0)
  opened[0]!.pick('bounce-all')
  assert.deepEqual(log, ['act bounce-all'])
})

test('the track menu rows know whether any track has blocks and whether one is selected', () => {
  const block = createBlock('a', 0, 100)
  const plain = setup()
  plain.menus.trackMenu(event, 0)
  const full = setup({ blocks: [block], selected: [block] })
  full.menus.trackMenu(event, 0)
  assert.equal(enabled(plain.opened[0]!.rows, 'bounce-all'), false)
  assert.equal(enabled(plain.opened[0]!.rows, 'bounce-selected'), false)
  assert.equal(enabled(full.opened[0]!.rows, 'bounce-all'), true)
  assert.equal(enabled(full.opened[0]!.rows, 'bounce-selected'), true)
})

test('the Solo Only row is checked for the track that alone is soloed', () => {
  const { menus, opened } = setup()
  menus.trackMenu(event, 0)
  menus.trackMenu(event, 1)
  assert.equal(soloOnlyChecked(opened[0]!.rows), false)
  assert.equal(soloOnlyChecked(opened[1]!.rows), true)
})
