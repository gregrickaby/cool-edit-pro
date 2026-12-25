import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_NAMES } from '../../../src/application/actions.ts'
import type { ActionName } from '../../../src/application/actions.ts'
import {
  pruneMenu,
  COMMAND_ACTIONS,
  MULTITRACK_ACTIONS,
  MULTITRACK_COMMAND_ACTIONS,
  buildMenuModel,
  buildMultitrackMenuModel,
  multitrackActionEnabled,
  actionEnabled,
  parseLabel,
  stopsPlayback,
} from '../../../src/presentation/shell/menu-model.ts'
import type { MenuView } from '../../../src/presentation/shell/menu-model.ts'
import { TIME_FORMATS } from '../../../src/presentation/waveform.ts'

type Item = Extract<MenuView, { type: 'item' }>

const model = buildMenuModel()
const top = (text: string): Item => {
  const found = model.find((m): m is Item => m.type === 'item' && m.text === text)
  assert.ok(found, `no top menu ${text}`)
  return found
}
const child = (parent: Item, text: string): Item => {
  const found = parent.items?.find((m): m is Item => m.type === 'item' && m.text === text)
  assert.ok(found, `no item ${text} in ${parent.text}`)
  return found
}

test('parseLabel finds the mnemonic and drops the ampersand', () => {
  assert.deepEqual(parseLabel('&File'), { text: 'File', mnemonic: 0 })
  assert.deepEqual(parseLabel('Effec&ts'), { text: 'Effects', mnemonic: 5 })
  assert.deepEqual(parseLabel('Cut'), { text: 'Cut', mnemonic: null })
})

test('parseLabel turns a doubled ampersand into a literal one', () => {
  assert.deepEqual(parseLabel('S&cripts && Batch'), { text: 'Scripts & Batch', mnemonic: 1 })
  assert.deepEqual(parseLabel('A && B'), { text: 'A & B', mnemonic: null })
})

test('COMMAND_ACTIONS maps only real actions', () => {
  for (const action of Object.values(COMMAND_ACTIONS)) assert.ok(ACTION_NAMES.includes(action), action)
})

test('Edit menu commands map to their actions', () => {
  const edit = top('Edit')
  const expected: Record<string, string> = {
    Undo: 'undo',
    Redo: 'redo',
    Copy: 'copy',
    Cut: 'cut',
    Paste: 'paste',
    'Delete Selection': 'delete',
    Trim: 'trim',
    'Select Entire Wave': 'select-all',
  }
  for (const [text, action] of Object.entries(expected)) assert.equal(child(edit, text).action, action, text)
  assert.equal(child(edit, 'Undo').mnemonic, 0)
  assert.equal(child(edit, 'Undo').shortcut, '⌘Z')
})

test('File > Open and Save As map to import and export', () => {
  const file = top('File')
  assert.equal(child(file, 'Open...').action, 'import')
  assert.equal(child(file, 'Save As...').action, 'export')
  assert.equal(child(file, 'Close').action, 'close-file')
  assert.equal(child(file, 'Close All (Waves and Session)').action, null)
})

test('the two app-only items follow Save As', () => {
  const items = top('File').items ?? []
  const i = items.findIndex((m) => m.type === 'item' && m.text === 'Save As...')
  assert.ok(i >= 0)
  const next = items.slice(i + 1, i + 3)
  assert.deepEqual(
    next.map((m) => (m.type === 'item' ? [m.text, m.action] : null)),
    [
      ['Export Raw Recording', 'export-raw'],
      ['Delete File…', 'delete-file'],
    ],
  )
})

test('Effects > Silence maps to silence and is not duplicated', () => {
  const effects = top('Effects')
  assert.equal(child(effects, 'Silence').action, 'silence')
  assert.equal(effects.items?.filter((m) => m.type === 'item' && m.text === 'Silence').length, 1)
})

test('Effects > Invert and Reverse map to their actions', () => {
  const effects = top('Effects')
  assert.equal(child(effects, 'Invert').action, 'invert')
  assert.equal(child(effects, 'Reverse').action, 'reverse')
})

test('effect submenus merge in after the static items', () => {
  const effects = top('Effects')
  const amplitude = child(effects, 'Amplitude')
  assert.ok(amplitude.items && amplitude.items.length > 0)
  assert.equal(child(amplitude, 'Dynamics Processing').effect, 'Dynamics Processing')
  assert.equal(child(amplitude, 'Normalize').effect, 'Normalize')
  assert.equal(child(child(effects, 'Filters'), 'FFT Filter').effect, 'FFT Filter')
  assert.equal(child(amplitude, 'Normalize').action, null)
  assert.equal(child(amplitude, 'Amplify').action, null)
  assert.ok(!(child(effects, 'Filters').items ?? []).some((m) => m.type === 'item' && m.text === 'Quick Filter'))
  const names = (effects.items ?? []).flatMap((m) => (m.type === 'item' ? [m.text] : []))
  assert.ok(names.indexOf('Silence') < names.indexOf('Amplitude'))
  assert.ok(names.indexOf('Amplitude') < names.indexOf('Delay Effects'))
})

test('Generate and Analyze get their effects', () => {
  assert.equal(child(top('Generate'), 'Tones').action, null)
  assert.ok(child(top('Analyze'), 'Statistics'))
})

test('Favorites holds Edit Favorites and a separator; the saved favorites follow at run time', () => {
  const items = top('Favorites').items ?? []
  assert.equal(items.length, 2)
  assert.equal(items[0].type === 'item' && items[0].text, 'Edit Favorites...')
  assert.equal(items[0].type === 'item' && items[0].action, null)
  assert.equal(items[1].type, 'separator')
})

test('New runs the new action', () => {
  assert.equal(child(top('File'), 'New...').action, 'new')
})

test('items with no app action have action null', () => {
  assert.equal(child(top('File'), 'Close Only Non-Session Waveforms').action, null)
  assert.equal(child(top('Edit'), 'Delete Silence...').action, null)
})

test('separators and submenus survive', () => {
  const edit = top('Edit')
  assert.ok(edit.items?.some((m) => m.type === 'separator'))
  const clip = child(edit, 'Set Current Clipboard')
  assert.equal(clip.commandId, null)
  assert.equal(clip.items?.length, 5)
})

test('Help > Quick Reference keeps its command id', () => {
  const help = child(top('Help'), 'Quick Reference')
  assert.equal(help.commandId, 544)
  assert.equal(help.action, null)
})

test('the Window menu stays, empty until the open-file list fills it', () => {
  assert.deepEqual(top('Window').items, [])
})

test('every effect with a dialog carries its name, so the menu can open the dialog', () => {
  const amplitude = child(top('Effects'), 'Amplitude')
  const amplify = child(amplitude, 'Amplify')
  assert.equal(amplify.action, null)
  assert.equal(amplify.effect, 'Amplify')
  assert.equal(child(amplitude, 'Normalize').effect, 'Normalize')
})

test('the channel buttons run the edit-channel actions', () => {
  assert.equal(COMMAND_ACTIONS[341], 'edit-left')
  assert.equal(COMMAND_ACTIONS[342], 'edit-right')
  assert.equal(COMMAND_ACTIONS[340], 'edit-both')
})

test('Save Selection runs the save-selection action', () => {
  assert.equal(COMMAND_ACTIONS[114], 'save-selection')
  assert.equal(child(top('File'), 'Save Selection...').action, 'save-selection')
})

test('Convert Sample Type runs the convert-type action', () => {
  assert.equal(COMMAND_ACTIONS[120], 'convert-type')
  assert.equal(child(top('Edit'), 'Convert Sample Type...').action, 'convert-type')
})

test('Generate > Silence runs the generate-silence action', () => {
  assert.equal(COMMAND_ACTIONS[4100], 'generate-silence')
  assert.equal(child(top('Generate'), 'Silence...').action, 'generate-silence')
  assert.equal(child(top('Effects'), 'Silence').action, 'silence')
})

test('Analyze opens the frequency and phase analysis windows', () => {
  assert.equal(COMMAND_ACTIONS[5060], 'frequency-analysis')
  assert.equal(COMMAND_ACTIONS[675], 'phase-analysis')
  assert.equal(child(top('Analyze'), 'Show Frequency Analysis').action, 'frequency-analysis')
  assert.equal(child(top('Analyze'), 'Show Phase Analysis').action, 'phase-analysis')
})

test('Help > Contents and Search for Help On... open the help index', () => {
  assert.equal(COMMAND_ACTIONS[6050], 'help-contents')
  assert.equal(COMMAND_ACTIONS[545], 'help-search')
  assert.equal(child(top('Help'), 'Contents').action, 'help-contents')
})

test('Adjust Sample Rate runs the adjust-rate action', () => {
  assert.equal(COMMAND_ACTIONS[109], 'adjust-rate')
  assert.equal(child(top('Edit'), 'Adjust Sample Rate...').action, 'adjust-rate')
})

test('Edit Tempo runs the edit-tempo action in both views, and the Multitrack View needs no blocks for it', () => {
  assert.equal(COMMAND_ACTIONS[471], 'edit-tempo')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[471], 'edit-tempo')
  assert.equal(multitrackActionEnabled('edit-tempo', false, false, false), true)
  assert.equal(multitrackActionEnabled('edit-tempo', true, true, true), false)
})

test('the Multitrack View menu runs only its own commands, with no Edit View effects merged in', () => {
  const mt = buildMultitrackMenuModel()
  assert.deepEqual(
    mt.map((m) => m.text),
    ['File', 'Edit', 'View', 'Insert', 'Options', 'Help'],
  )
  const items = (m: MenuView[]): MenuView[] => m.flatMap((i) => (i.type === 'item' && i.items ? items(i.items) : [i]))
  const all = items(mt).filter((i) => i.type === 'item')
  assert.ok(all.every((i) => i.type === 'item' && i.effect === null))
  const actions = new Set(all.map((i) => (i.type === 'item' ? i.action : null)).filter(Boolean))
  assert.deepEqual([...actions].toSorted(), [
    'adjust-boundaries',
    'align-left-blocks',
    'align-right-blocks',
    'bounce-all',
    'bounce-all-mono',
    'bounce-selected',
    'bounce-selected-mono',
    'close-session',
    'close-session-waves',
    'crossfade-linear',
    'crossfade-log-in',
    'crossfade-log-out',
    'crossfade-sine',
    'cut-blocks',
    'edit-tempo',
    'full-blocks',
    'group-blocks',
    'help-contents',
    'help-search',
    'import',
    'lock-blocks',
    'lock-play-only',
    'loop-duplicate',
    'merge-split',
    'metronome',
    'mixdown-all',
    'mixdown-all-mono',
    'mixdown-selected',
    'mixdown-selected-mono',
    'mixer',
    'mute-blocks',
    'open-session',
    'remove-blocks',
    'save-mixdown',
    'save-session',
    'select-all-blocks',
    'select-track-blocks',
    'session-props',
    'snap-blocks',
    'snap-ruler-coarse',
    'snap-ruler-fine',
    'split-blocks',
    'toggle-view',
    'track-eq',
    'track-info',
    'trim-blocks',
    'undo',
    'wave-block-props',
  ])
  assert.ok(all.some((i) => i.type === 'item' && i.commandId === 395))
  const edit = mt.find((m) => m.type === 'item' && m.text === 'Edit')
  const editItems = edit?.type === 'item' ? (edit.items ?? []) : []
  const props = editItems.findIndex((i) => i.type === 'item' && i.action === 'wave-block-props')
  assert.equal(props, 2)
  const item = editItems[props]
  assert.equal(item.type === 'item' && item.text, 'Wave Block Properties...')
  assert.equal(editItems[props + 1].type, 'separator')
})

test('both views switch with the same command, and the Edit View inserts the file with another', () => {
  assert.equal(COMMAND_ACTIONS[395], 'toggle-view')
  assert.equal(COMMAND_ACTIONS[500], 'insert-multitrack')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[395], 'toggle-view')
})

test('the Multitrack View runs only its own commands, Insert in Multitrack and the transport', () => {
  assert.ok(MULTITRACK_ACTIONS.has('toggle-view'))
  assert.ok(MULTITRACK_ACTIONS.has('insert-multitrack'))
  for (const a of ['play', 'pause', 'play-end', 'play-loop', 'stop', 'rec'] as const)
    assert.ok(MULTITRACK_ACTIONS.has(a))
  assert.ok(!MULTITRACK_ACTIONS.has('delete'))
})

test('in the Multitrack View the transport plays the session, and the rest follows the Edit View rules', () => {
  assert.equal(multitrackActionEnabled('play', false, true, false), true)
  assert.equal(multitrackActionEnabled('play-loop', true, false, false), false)
  assert.equal(multitrackActionEnabled('play', true, true, true), false)
  assert.equal(multitrackActionEnabled('stop', true, false, false), true)
  assert.equal(multitrackActionEnabled('toggle-view', true, false, false), true)
  assert.equal(multitrackActionEnabled('delete', true, true, false), false)
  assert.equal(multitrackActionEnabled('undo', true, true, false, false), false)
  assert.equal(multitrackActionEnabled('undo', false, true, false, true), true)
  assert.equal(multitrackActionEnabled('undo', true, true, true, true), false)
  assert.equal(MULTITRACK_COMMAND_ACTIONS[102], 'undo')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[2056], 'close-session')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[523], 'close-session-waves')
  assert.equal(multitrackActionEnabled('close-session-waves', false, true, false), true)
  assert.equal(multitrackActionEnabled('close-session-waves', false, false, false), false)
  assert.equal(multitrackActionEnabled('close-session', true, false, false), false)
  assert.equal(multitrackActionEnabled('close-session', false, true, false), true)
  assert.equal(multitrackActionEnabled('close-session', true, true, true), false)
  assert.equal(MULTITRACK_COMMAND_ACTIONS[737], 'save-mixdown')
  assert.equal(multitrackActionEnabled('save-mixdown', false, true, false), true)
  assert.equal(multitrackActionEnabled('save-mixdown', true, false, false), false)
  assert.equal(MULTITRACK_COMMAND_ACTIONS[434], 'open-session')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[433], 'save-session')
  assert.equal(multitrackActionEnabled('open-session', false, false, false), true)
  assert.equal(multitrackActionEnabled('open-session', true, true, true), false)
  assert.equal(multitrackActionEnabled('save-session', false, true, false), true)
  assert.equal(multitrackActionEnabled('save-session', true, false, false), false)
  assert.equal(multitrackActionEnabled('rec', true, false, false, false, true), true)
  assert.equal(multitrackActionEnabled('rec', true, true, false, false, false), false)
  assert.equal(multitrackActionEnabled('rec', false, true, false, false, true), false)
  assert.equal(multitrackActionEnabled('wave-block-props', false, true, false, false, false, 1), true)
  assert.equal(multitrackActionEnabled('wave-block-props', true, true, false, false, false, 2), false)
  assert.equal(multitrackActionEnabled('wave-block-props', true, true, true, false, false, 1), false)
  assert.equal(multitrackActionEnabled('merge-split', true, true, false, false, false, 1), true)
  assert.equal(multitrackActionEnabled('merge-split', true, true, false, false, false, 2), false)
  assert.equal(multitrackActionEnabled('track-info', false, false, false), true)
  for (const name of [
    'mute-blocks',
    'lock-blocks',
    'lock-play-only',
    'split-blocks',
    'remove-blocks',
    'loop-duplicate',
    'full-blocks',
  ] as const) {
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 2), true, name)
    assert.equal(multitrackActionEnabled(name, true, true, false, false, false, 0), false, name)
    assert.equal(multitrackActionEnabled(name, true, true, true, false, false, 2), false, name)
  }
  for (const name of ['align-left-blocks', 'align-right-blocks', 'group-blocks'] as const) {
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 2), true, name)
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 1), false, name)
  }
  for (const name of [
    'trim-blocks',
    'cut-blocks',
    'adjust-boundaries',
    'crossfade-linear',
    'crossfade-sine',
    'crossfade-log-in',
    'crossfade-log-out',
  ] as const) {
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 1, true), true, name)
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 1, false), false, name)
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 0, true), false, name)
  }
  assert.equal(multitrackActionEnabled('select-all-blocks', false, true, false), true)
  assert.equal(multitrackActionEnabled('select-all-blocks', false, false, false), false)
  assert.equal(multitrackActionEnabled('select-track-blocks', false, false, false), true)
  assert.equal(multitrackActionEnabled('mixdown-all', false, true, false), true)
  assert.equal(multitrackActionEnabled('mixdown-all-mono', false, false, false), false)
  assert.equal(multitrackActionEnabled('mixdown-selected', false, true, false, false, false, 1), true)
  assert.equal(multitrackActionEnabled('mixdown-selected-mono', false, true, false, false, false, 0), false)
  assert.equal(multitrackActionEnabled('bounce-all', false, true, false), true)
  assert.equal(multitrackActionEnabled('bounce-all-mono', false, false, false), false)
  assert.equal(multitrackActionEnabled('bounce-selected', false, true, false, false, false, 1), true)
  assert.equal(multitrackActionEnabled('bounce-selected-mono', false, true, false, false, false, 0), false)
  assert.equal(multitrackActionEnabled('track-info', true, true, true), false)
})

test('the snapping commands map to toggles that need only an idle app, and cues, loops and frames stay off', () => {
  assert.equal(MULTITRACK_COMMAND_ACTIONS[487], 'snap-blocks')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[488], 'snap-ruler-coarse')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[486], 'snap-ruler-fine')
  assert.equal(MULTITRACK_COMMAND_ACTIONS[3435], 'snap-ruler')
  for (const id of [487, 488, 486, 3435]) {
    const name = MULTITRACK_COMMAND_ACTIONS[id]
    assert.equal(multitrackActionEnabled(name, false, false, false), true)
    assert.equal(multitrackActionEnabled(name, true, true, true), false)
  }
  for (const id of [515, 738, 756]) assert.equal(MULTITRACK_COMMAND_ACTIONS[id], undefined)
})

test('the Multitrack View menu has the Display Time Format commands the Edit View has', () => {
  const view = buildMultitrackMenuModel().find((m): m is Item => m.type === 'item' && m.text === 'View')
  const format = view?.items?.find((m): m is Item => m.type === 'item' && m.text === 'Display Time Format')
  assert.ok(format?.items)
  const ids = format.items.flatMap((i) => (i.type === 'item' && i.commandId !== null ? [i.commandId] : []))
  assert.deepEqual(
    ids.slice(0, TIME_FORMATS.length),
    TIME_FORMATS.map((f) => f.command),
  )
  assert.ok(ids.includes(471) && ids.includes(356))
})

test('the deck zooms run in the Multitrack View, the range zooms only with a time range', () => {
  for (const name of ['zoom-in', 'zoom-out', 'zoom-fit'] as const) {
    assert.ok(MULTITRACK_ACTIONS.has(name), name)
    assert.equal(multitrackActionEnabled(name, false, false, false), true, name)
    assert.equal(multitrackActionEnabled(name, true, true, true), false, name)
  }
  for (const name of ['zoom-sel', 'zoom-left', 'zoom-right'] as const) {
    assert.ok(MULTITRACK_ACTIONS.has(name), name)
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 0, true), true, name)
    assert.equal(multitrackActionEnabled(name, false, true, false, false, false, 0, false), false, name)
  }
  assert.equal(MULTITRACK_ACTIONS.has('zoom-v-in'), false)
})

const leaf = (text: string, commandId: number | null, action: ActionName | null = null) =>
  ({
    type: 'item',
    text,
    mnemonic: null,
    commandId,
    action,
    effect: null,
    shortcut: null,
    items: null,
  }) as MenuView
const sub = (text: string, items: MenuView[]) =>
  ({
    type: 'item',
    text,
    mnemonic: null,
    commandId: null,
    action: null,
    effect: null,
    shortcut: null,
    items,
  }) as MenuView

test('pruneMenu leaves out unbuilt commands, then empty menus and stray separators, and keeps run-time menus', () => {
  const sep: MenuView = { type: 'separator' }
  const bar = [
    sub('Edit', [
      leaf('Undo', 102, 'undo'),
      sep,
      sub('Clipboards', [leaf('One', 1)]),
      leaf('Spectral', 2),
      sep,
      leaf('Local', 3),
    ]),
    sub('Window', []),
    sub('Insert', [leaf('Nothing', 4)]),
  ]
  const names = (items: MenuView[]): unknown[] =>
    items.map((m) => (m.type === 'separator' ? '-' : m.items ? [m.text, names(m.items)] : m.text))
  assert.deepEqual(names(pruneMenu(bar, new Set([3]))), [
    ['Edit', ['Undo', '-', 'Local']],
    ['Window', []],
  ])
  assert.deepEqual(names(pruneMenu(bar, new Set())), [
    ['Edit', ['Undo']],
    ['Window', []],
  ])
})

test('the Multitrack View menu bar has no Effects menu', () => {
  assert.ok(!buildMultitrackMenuModel().some((m) => m.text === 'Effects'))
})

const helpMenu = (bar: MenuView[]) => JSON.stringify(bar.find((m) => m.type === 'item' && m.text === 'Help'))

test('both views have the same Help menu', () => {
  assert.equal(helpMenu(buildMultitrackMenuModel()), helpMenu(buildMenuModel()))
})

test("actionEnabled gives what the buttons show, so a shortcut can't run a disabled action", () => {
  const idle = {
    busy: false,
    recording: false,
    hasAudio: true,
    hasSelection: false,
    fileOpen: true,
    hasClipboard: false,
    canUndo: false,
    canRedo: false,
    stereo: false,
  }
  assert.equal(actionEnabled('cut', idle, null), false)
  assert.equal(actionEnabled('cut', { ...idle, hasSelection: true }, null), true)
  assert.equal(actionEnabled('edit-left', idle, null), false)
  assert.equal(actionEnabled('reverse', { ...idle, busy: true }, null), false)
  const deck = { hasBlocks: true, canUndo: false, anyArmed: false, selectedBlocks: 0, hasRange: false }
  assert.equal(actionEnabled('remove-blocks', idle, deck), false)
  assert.equal(actionEnabled('remove-blocks', idle, { ...deck, selectedBlocks: 2 }), true)
  assert.equal(actionEnabled('rec', idle, deck), false)
  assert.equal(actionEnabled('rec', idle, { ...deck, anyArmed: true }), true)
  assert.equal(actionEnabled('reverse', idle, deck), false)
})

test('both views end the View menu with a Theme submenu of Classic, Modern and Dark', () => {
  for (const bar of [buildMenuModel(), buildMultitrackMenuModel()]) {
    const view = bar.find((m): m is Item => m.type === 'item' && m.text === 'View')
    assert.ok(view?.items)
    const theme = view.items.at(-1)
    assert.ok(theme?.type === 'item' && theme.text === 'Theme' && theme.items)
    assert.equal(view.items.at(-2)?.type, 'separator')
    const entries = theme.items.filter((m): m is Item => m.type === 'item')
    assert.deepEqual(
      entries.map((m) => [m.text, m.commandId]),
      [
        ['Classic', 90001],
        ['Modern', 90002],
        ['Dark', 90003],
      ],
    )
    assert.ok(entries.every((m) => m.mnemonic !== null))
  }
})

test('transport and mix commands do not have playback stopped for them', () => {
  const transport: ActionName[] = ['play', 'pause', 'play-end', 'play-loop', 'stop', 'rec']
  const mixes = [...MULTITRACK_ACTIONS].filter((name) => name.includes('mixdown') || name.startsWith('bounce'))
  assert.ok(mixes.length >= 9, `${mixes.length} mix commands`)
  for (const name of [...transport, ...mixes]) assert.equal(stopsPlayback(name), false, name)
})

test('Insert in Multitrack stops playback itself, so a refused insert leaves a take running', () => {
  assert.equal(stopsPlayback('insert-multitrack'), false)
})

test('other commands have playback stopped before they run', () => {
  for (const name of ['cut', 'undo', 'open-session', 'remove-blocks'] as const) {
    assert.equal(stopsPlayback(name), true, name)
  }
})
