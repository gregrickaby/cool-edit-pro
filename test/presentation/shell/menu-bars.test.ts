import { DEFAULT_MULTITRACK_TOOLBAR_PREFS } from '../../../src/presentation/shell/toolbar-model.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createMenuBars,
  type MenuBarsDeps,
  type PressedElement,
  type ToolbarsRequest,
} from '../../../src/presentation/shell/menu-bars.ts'
import type { ThemeId } from '../../../src/presentation/shell/theme-model.ts'
import type { MenuBarOptions } from '../../../src/presentation/shell/menus.ts'
import type { WaveBlock } from '../../../src/domain/multitrack.ts'
import type { TimeFormat, AmpFormat } from '../../../src/presentation/waveform.ts'

interface Fakes {
  multitrackShown?: boolean
  selected?: Pick<WaveBlock, 'mute' | 'locked' | 'playOnly'>[]
  editChannel?: 'left' | 'right' | 'both'
}

class FakeButton implements PressedElement {
  classes = new Set<string>()
  attributes: Record<string, string> = {}
  classList = {
    toggle: (name: string, force?: boolean) => {
      if (force) this.classes.add(name)
      else this.classes.delete(name)
      return force ?? false
    },
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value
  }
}

function block(flags: Pick<WaveBlock, 'mute' | 'locked' | 'playOnly'>): WaveBlock {
  return flags as WaveBlock
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const state = {
    multitrackShown: f.multitrackShown ?? false,
    timeFormat: 'decimal' as TimeFormat,
    ampFormat: 'samples' as AmpFormat,
    editChannel: f.editChannel ?? 'both',
    theme: 'modern' as ThemeId,
    monitoring: false,
    showOnPlayRecord: true,
    mixerShown: false,
    trackEqShown: false,
    rulerSnap: null as 'coarse' | 'fine' | null,
    envelopes: { volume: false, pan: false, edit: false },
    selected: (f.selected ?? []).map(block),
  }
  const bars: Record<string, { options: MenuBarOptions; log: number }> = {}
  const requests: ToolbarsRequest[] = []
  const buttons = { 340: new FakeButton(), 341: new FakeButton(), 342: new FakeButton(), 482: new FakeButton() }
  const toolbarLog = (name: string) => ({
    render: () => void log.push(`${name} render`),
    setShown: (on: boolean) => void log.push(`${name} shown ${on}`),
    openPopup: () => void log.push(`${name} popup`),
  })
  const deps: MenuBarsDeps = {
    renderMenuBar: (barId, _model, options) => {
      log.push(`bar ${barId}`)
      bars[barId] = { options, log: log.length }
    },
    createToolbars: (request) => {
      requests.push(request)
      log.push(`create ${request.host}`)
      return toolbarLog(request.host)
    },
    pressed: (id) => (id in buttons ? [buttons[id as keyof typeof buttons]] : []),
    menus: () => ({ close: () => void log.push('close') }),
    bars: () => ({
      toggleCommand: (id) => void log.push(`toggleCommand ${id}`),
      isCommandOn: (id) => id === 728,
      syncPanels: () => void log.push('syncPanels'),
      get showOnPlayRecord() {
        return state.showOnPlayRecord
      },
      toggleShowOnPlayRecord: () => void log.push('toggleShowOnPlayRecord'),
    }),
    wave: () => ({
      timeFormat: state.timeFormat,
      ampFormat: state.ampFormat,
      setTimeFormat: (format) => void log.push(`setTimeFormat ${format}`),
      setAmpFormat: (format) => void log.push(`setAmpFormat ${format}`),
    }),
    transport: () => ({
      monitoring: state.monitoring,
      toggleMonitor: () => void log.push('toggleMonitor'),
    }),
    editDialogs: () => ({ openSettings: () => void log.push('openSettings') }),
    mtDialogs: () => ({
      openDevices: () => {
        log.push('openDevices')
        return Promise.resolve()
      },
      mixerShown: () => state.mixerShown,
      trackEqShown: () => state.trackEqShown,
    }),
    multitrack: () => ({
      snapping: { blocks: true, rulerCoarse: false, rulerFine: true },
      rulerSnap: state.rulerSnap,
      selected: state.selected,
      currentTrack: 2,
      emptyTrack: () => 5,
    }),
    mtView: () => ({
      envelopes: state.envelopes,
      setEnvelopes: (d) => {
        state.envelopes = { ...state.envelopes, ...d }
        log.push(`setEnvelopes ${JSON.stringify(d)}`)
      },
    }),
    editChannel: () => state.editChannel,
    theme: () => state.theme,
    setTheme: (id) => void log.push(`setTheme ${id}`),
    multitrackShown: () => state.multitrackShown,
    updateButtons: () => void log.push('updateButtons'),
    saveUi: () => void log.push('saveUi'),
    openFavorites: () => void log.push('openFavorites'),
    openEditViewHelp: () => void log.push('openEditViewHelp'),
    openLink: (url) => void log.push(`openLink ${url}`),
  }
  const menuBars = createMenuBars(deps)
  const opts = (id: string) => bars[id]!.options
  const run = (id: string, command: number) => {
    log.length = 0
    opts(id).local![command]!()
    return [...log]
  }
  return { menuBars, state, log, requests, buttons, opts, run }
}

test('the menu bars render before the toolbars, and the edit toolbar renders', () => {
  const { log } = setup()
  assert.deepEqual(log, [
    'bar menubar',
    'create toolbars',
    'toolbars render',
    'bar menubar-mt',
    'create toolbars-mt',
    'toolbars-mt shown false',
  ])
})

test('the toolbars are asked for with each view switch and the Multitrack View keeps its own choices', () => {
  const { requests } = setup()
  assert.equal(requests[0]!.switchTo, 'multitrack')
  assert.equal(requests[0]!.view, undefined)
  assert.equal(requests[1]!.switchTo, 'edit')
  assert.equal(requests[1]!.view?.storageKey, 'cool-edit-pro-toolbars-mt')
  assert.equal(requests[1]!.view?.defaults, DEFAULT_MULTITRACK_TOOLBAR_PREFS)
  assert.ok(requests[1]!.view!.model.length > 0)
})

test('only the Multitrack View toolbars get the envelope toggles', () => {
  const { requests } = setup()
  for (const id of [482, 483, 484]) {
    assert.equal(requests[0]!.local[id], undefined)
    assert.equal(typeof requests[1]!.local[id], 'function')
  }
})

test('a View toggle closes the menus, then toggles its command panel', () => {
  const { run, requests } = setup()
  assert.deepEqual(run('menubar', 728), ['close', 'toggleCommand 728'])
  assert.deepEqual(
    requests.map((r) => typeof r.local[728]),
    ['function', 'function'],
  )
})

test('View checks read the panel and the shown view live', () => {
  const { opts, state } = setup()
  assert.equal(opts('menubar').checks![728]!(), true)
  assert.equal(opts('menubar').checks![734]!(), false)
  assert.equal(opts('menubar').checks![374]!(), true)
  state.multitrackShown = true
  assert.equal(opts('menubar').checks![374]!(), false)
})

test('the Theme radios are on for the stored theme only, on both bars', () => {
  const { opts, state } = setup()
  for (const bar of ['menubar', 'menubar-mt']) {
    assert.deepEqual(
      [90001, 90002, 90003].map((id) => opts(bar).radios![id]!()),
      [false, true, false],
    )
  }
  state.theme = 'dark'
  assert.deepEqual(
    [90001, 90002, 90003].map((id) => opts('menubar-mt').radios![id]!()),
    [false, false, true],
  )
})

test('a Theme item closes the menus, then sets its theme, on both bars', () => {
  const { run } = setup()
  assert.deepEqual(run('menubar', 90003), ['close', 'setTheme dark'])
  assert.deepEqual(run('menubar-mt', 90001), ['close', 'setTheme classic'])
})

test('picking the theme already in use only closes the menus, so the wave colors stay', () => {
  const { run } = setup()
  assert.deepEqual(run('menubar', 90002), ['close'])
})

test('the View item for the Edit View only closes the menus', () => {
  const { run } = setup()
  assert.deepEqual(run('menubar', 374), ['close'])
})

test('a time format item closes the menus and sets the format, and disabled formats have no item', () => {
  const { run, opts, state } = setup()
  assert.deepEqual(run('menubar', 622), ['close', 'setTimeFormat cd75'])
  assert.equal(opts('menubar').local![354], undefined)
  assert.equal(opts('menubar').local![618], undefined)
  assert.equal(opts('menubar').radios![351]!(), true)
  assert.equal(opts('menubar').radios![622]!(), false)
  state.timeFormat = 'cd75'
  assert.equal(opts('menubar').radios![622]!(), true)
  assert.equal(opts('menubar').radios![351]!(), false)
})

test('an amplitude format item closes the menus and sets the format', () => {
  const { run, opts, state } = setup()
  assert.deepEqual(run('menubar', 383), ['close', 'setAmpFormat decibels'])
  assert.equal(opts('menubar').radios![378]!(), true)
  state.ampFormat = 'decibels'
  assert.equal(opts('menubar').radios![383]!(), true)
})

test('the option items close the menus, then act, in both bars', () => {
  const { run, opts, state } = setup()
  for (const id of ['menubar', 'menubar-mt']) {
    assert.deepEqual(run(id, 5030), ['close', 'toggleMonitor'])
    assert.deepEqual(run(id, 644), ['close', 'toggleShowOnPlayRecord'])
    assert.deepEqual(run(id, 5040), ['close', 'openSettings'])
    assert.deepEqual(run(id, 687), ['close', 'openDevices'])
    assert.deepEqual(run(id, 541), ['close', 'openEditViewHelp'])
    assert.deepEqual(run(id, 663), ['close', 'openLink https://github.com/gregrickaby/cool-edit-pro/issues'])
    assert.deepEqual(run(id, 848), ['close', 'openLink https://github.com/gregrickaby/cool-edit-pro#readme'])
    assert.deepEqual(run(id, 661), ['close', 'openLink https://github.com/gregrickaby/cool-edit-pro'])
    assert.equal(opts(id).checks![5030]!(), false)
    assert.equal(opts(id).checks![644]!(), true)
  }
  state.monitoring = true
  state.showOnPlayRecord = false
  assert.equal(opts('menubar').checks![5030]!(), true)
  assert.equal(opts('menubar').checks![644]!(), false)
})

test('the Edit View bar opens the toolbar pop-up and the favorites', () => {
  const { run } = setup()
  assert.deepEqual(run('menubar', 550), ['close', 'toolbars popup'])
  assert.deepEqual(run('menubar', 357), ['close', 'openFavorites'])
})

test('the Multitrack View bar opens its own toolbar pop-up', () => {
  const { run } = setup()
  assert.deepEqual(run('menubar-mt', 551), ['close', 'toolbars-mt popup'])
})

test('an envelope toggle flips the setting, syncs the buttons and saves', () => {
  const { run, state, buttons } = setup()
  assert.deepEqual(run('menubar-mt', 482), ['close', 'setEnvelopes {"pan":true}', 'saveUi'])
  assert.equal(state.envelopes.pan, true)
  assert.equal(buttons[482].attributes['aria-pressed'], 'true')
  assert.ok(buttons[482].classes.has('on'))
  run('menubar-mt', 482)
  assert.equal(state.envelopes.pan, false)
  assert.equal(buttons[482].attributes['aria-pressed'], 'false')
  assert.deepEqual(run('menubar-mt', 483), ['close', 'setEnvelopes {"volume":true}', 'saveUi'])
  assert.deepEqual(run('menubar-mt', 484), ['close', 'setEnvelopes {"edit":true}', 'saveUi'])
})

test('the Multitrack View bar checks the envelopes and the snapping toggles', () => {
  const { opts, state } = setup()
  const checks = opts('menubar-mt').checks!
  assert.equal(checks[482]!(), false)
  state.envelopes = { volume: true, pan: false, edit: false }
  assert.equal(checks[483]!(), true)
  assert.equal(checks[487]!(), true)
  assert.equal(checks[488]!(), false)
  assert.equal(checks[486]!(), true)
  assert.equal(checks[3435]!(), false)
  state.rulerSnap = 'fine'
  assert.equal(checks[3435]!(), true)
})

test('the block checks are false with no selection and true only when every selected block has the flag', () => {
  const none = setup()
  for (const id of [447, 403, 534]) assert.equal(none.opts('menubar-mt').checks![id]!(), false)
  const some = setup({
    selected: [
      { mute: true, locked: false, playOnly: true },
      { mute: true, locked: true, playOnly: false },
    ],
  })
  const checks = some.opts('menubar-mt').checks!
  assert.equal(checks[447]!(), true)
  assert.equal(checks[403]!(), false)
  assert.equal(checks[534]!(), false)
  some.state.selected = [block({ mute: true, locked: true, playOnly: true })]
  assert.equal(checks[403]!(), true)
  assert.equal(checks[534]!(), true)
})

test('the mixer and track EQ checks read the windows live', () => {
  const { opts, state } = setup()
  const checks = opts('menubar-mt').checks!
  assert.equal(checks[697]!(), false)
  assert.equal(checks[732]!(), false)
  state.mixerShown = true
  state.trackEqShown = true
  assert.equal(checks[697]!(), true)
  assert.equal(checks[732]!(), true)
})

test('the Multitrack View bar fills the track number in its labels', () => {
  const { opts } = setup()
  const fill = opts('menubar-mt').fill!
  assert.equal(fill('Select All Blocks in Track %d'), 'Select All Blocks in Track 3')
  assert.equal(fill('Mix Down to Empty Track %d'), 'Mix Down to Empty Track 6')
})

test('the toolbars changing updates the buttons and panels, then the buttons of the view shown', () => {
  const edit = setup()
  edit.log.length = 0
  edit.requests[0]!.changed()
  assert.deepEqual(edit.log, ['updateButtons', 'syncPanels'])
  edit.state.editChannel = 'left'
  edit.requests[1]!.changed()
  assert.equal(edit.buttons[341].attributes['aria-pressed'], 'true')
  assert.equal(edit.buttons[340].attributes['aria-pressed'], 'false')
  assert.equal(edit.buttons[482].attributes['aria-pressed'], undefined)

  const multitrack = setup({ multitrackShown: true })
  multitrack.requests[0]!.changed()
  assert.equal(multitrack.buttons[482].attributes['aria-pressed'], 'false')
  assert.equal(multitrack.buttons[340].attributes['aria-pressed'], undefined)
})

test('syncEditChannelButtons presses the button of the channel being edited', () => {
  const { menuBars, state, buttons } = setup()
  menuBars.syncEditChannelButtons()
  assert.equal(buttons[340].attributes['aria-pressed'], 'true')
  assert.ok(buttons[340].classes.has('on'))
  assert.equal(buttons[341].attributes['aria-pressed'], 'false')
  assert.equal(buttons[342].attributes['aria-pressed'], 'false')
  assert.ok(!buttons[341].classes.has('on'))
  state.editChannel = 'right'
  menuBars.syncEditChannelButtons()
  assert.equal(buttons[342].attributes['aria-pressed'], 'true')
  assert.equal(buttons[340].attributes['aria-pressed'], 'false')
  assert.ok(!buttons[340].classes.has('on'))
})

test('toggleSnap runs the change, syncs the buttons, then saves', () => {
  const { menuBars, log, buttons } = setup()
  log.length = 0
  menuBars.toggleSnap(() => void log.push('change'))
  assert.deepEqual(log, ['change', 'saveUi'])
  assert.equal(buttons[482].attributes['aria-pressed'], 'false')
})

test('the controller returns the toolbars the view switch shows and hides', () => {
  const { menuBars, log } = setup()
  log.length = 0
  menuBars.toolbars.setShown(false)
  menuBars.toolbarsMt.setShown(true)
  assert.deepEqual(log, ['toolbars shown false', 'toolbars-mt shown true'])
})
