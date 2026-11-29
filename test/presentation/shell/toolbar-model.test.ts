import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_NAMES } from '../../../src/application/actions.ts'
import { editViewToolbars, multitrackToolbars } from '../../../src/presentation/cool-edit-ui.ts'
import { iconMarkup } from '../../../src/presentation/icons.ts'
import {
  DEFAULT_MULTITRACK_TOOLBAR_PREFS,
  DEFAULT_TOOLBAR_PREFS,
  buildMultitrackToolbarModel,
  buildToolbarModel,
  parseToolbarPrefs,
  pruneToolbars,
  serializeToolbarPrefs,
  type ToolbarButtonView,
  type ToolbarPrefs,
  setToolbarRows,
  splitRows,
  toggleToolbarGroup,
  visibleGroups,
} from '../../../src/presentation/shell/toolbar-model.ts'
import { OMITTED_COMMANDS, webEffects } from '../../../src/presentation/web-omissions.ts'

const model = buildToolbarModel()
const names = (rows: { name: string }[][]) => rows.map((r) => r.map((g) => g.name).join(''))
const group = (name: string) => {
  const found = model.find((g) => g.name === name)
  assert.ok(found, `no group ${name}`)
  return found
}

test('groups come in View > Toolbars order', () => {
  assert.deepEqual(
    model.map((g) => g.name),
    [
      'File',
      'Edit',
      'View',
      'Options',
      'Analyze',
      'Generate',
      'Amplitude',
      'Delay Effects',
      'Filters',
      'Noise Reduction',
      'Special',
      'Time/Pitch',
      'Window Toggles',
    ],
  )
})

test('the data groups keep every button in order', () => {
  for (const data of editViewToolbars) {
    assert.deepEqual(
      group(data.name).buttons.map((b) => b.commandId),
      data.buttons.map((b) => b.id).filter((id) => !OMITTED_COMMANDS.has(id)),
    )
  }
})

test('effect groups hold one button per effect in that menu', () => {
  assert.deepEqual(
    group('Amplitude').buttons.map((b) => b.label),
    webEffects()
      .filter((e) => e.menu === 'Effects > Amplitude')
      .map((e) => e.name),
  )
  assert.equal(group('Analyze').buttons.length, 3)
  assert.equal(group('Generate').buttons.length, 4)
  assert.equal(group('Filters').buttons.length, 6)
})

test('buttons that run an app action carry it, the rest have none', () => {
  const edit = group('Edit').buttons
  assert.equal(edit.find((b) => b.commandId === 102)?.action, 'undo')
  assert.equal(edit.find((b) => b.commandId === 2150)?.action, 'cut')
  assert.equal(group('File').buttons.find((b) => b.commandId === 1100)?.action, 'import')
  assert.equal(group('Amplitude').buttons.find((b) => b.label === 'Normalize')?.action, null)
  assert.equal(group('Filters').buttons.find((b) => b.label === 'FFT Filter')?.action, null)
  assert.equal(group('Amplitude').buttons.find((b) => b.label === 'Amplify')?.action, null)
  assert.equal(group('View').buttons.find((b) => b.commandId === 5050)?.action, null)
  for (const g of model) for (const b of g.buttons) assert.ok(b.action === null || ACTION_NAMES.includes(b.action))
})

test('tooltips come from the data, and effects use their name', () => {
  assert.equal(group('Edit').buttons[0].tip, 'Undo last action')
  assert.equal(group('Amplitude').buttons[0].tip, 'Amplify')
  assert.ok(model.every((g) => g.buttons.every((b) => b.tip.length > 0 && b.key.length > 0)))
})

test('button keys are unique', () => {
  const keys = model.flatMap((g) => g.buttons.map((b) => b.key))
  assert.equal(new Set(keys).size, keys.length)
})

test('every button has an icon', () => {
  for (const g of model)
    for (const b of g.buttons) assert.match(iconMarkup(b, g.name), /^<(path|circle|rect|g)\b/, b.key)
})

test('each effect group has its own fallback look', () => {
  const looks = [
    'Analyze',
    'Generate',
    'Amplitude',
    'Delay Effects',
    'Filters',
    'Noise Reduction',
    'Special',
    'Time/Pitch',
  ]
  const unknown = { key: 'x', commandId: null, effect: 'Nothing Here', label: 'Nothing Here', tip: 'x', action: null }
  const markup = looks.map((name) => iconMarkup(unknown, name))
  assert.equal(new Set(markup).size, looks.length)
})

test('the defaults show the groups Cool Edit first shows, on one row', () => {
  assert.deepEqual(
    visibleGroups(model, DEFAULT_TOOLBAR_PREFS).map((g) => g.name),
    ['File', 'Edit', 'View', 'Options', 'Window Toggles'],
  )
  assert.equal(DEFAULT_TOOLBAR_PREFS.rows, 1)
  assert.deepEqual(
    visibleGroups(buildMultitrackToolbarModel(), DEFAULT_MULTITRACK_TOOLBAR_PREFS).map((g) => g.name),
    ['File', 'Edit', 'Options'],
  )
  assert.deepEqual(parseToolbarPrefs(null, DEFAULT_MULTITRACK_TOOLBAR_PREFS), DEFAULT_MULTITRACK_TOOLBAR_PREFS)
})

test('toggling a group hides it, and toggling again shows it', () => {
  const all: ToolbarPrefs = { hidden: [], rows: 2 }
  const hidden = toggleToolbarGroup(all, 'Filters')
  assert.deepEqual(hidden.hidden, ['Filters'])
  assert.deepEqual(
    visibleGroups(model, hidden).map((g) => g.name),
    model.map((g) => g.name).filter((n) => n !== 'Filters'),
  )
  assert.deepEqual(toggleToolbarGroup(hidden, 'Filters'), all)
  assert.deepEqual(all.hidden, [], 'the input is not changed')
})

test('the row limit is 1, 2 or 3', () => {
  assert.equal(setToolbarRows(DEFAULT_TOOLBAR_PREFS, 3).rows, 3)
  assert.equal(setToolbarRows(DEFAULT_TOOLBAR_PREFS, 1).rows, 1)
  assert.equal(setToolbarRows(DEFAULT_TOOLBAR_PREFS, 7 as never).rows, 1)
})

test('splitRows keeps group order and evens out rows by button count', () => {
  const a = { name: 'a', buttons: Array.from({ length: 4 }, () => null) }
  const b = { name: 'b', buttons: Array.from({ length: 4 }, () => null) }
  const c = { name: 'c', buttons: Array.from({ length: 4 }, () => null) }
  const d = { name: 'd', buttons: Array.from({ length: 4 }, () => null) }
  assert.deepEqual(names(splitRows([a, b, c, d], 1)), ['abcd'])
  assert.deepEqual(names(splitRows([a, b, c, d], 2)), ['ab', 'cd'])
  assert.deepEqual(names(splitRows([a, b, c, d], 3)), ['ab', 'cd'], 'the limit is a maximum')
  assert.deepEqual(splitRows([], 2), [])
  assert.deepEqual(names(splitRows([a], 3)), ['a'])
})

test('splitRows never gives an empty row for real data', () => {
  for (const rows of [1, 2, 3] as const) {
    const out = splitRows(model, rows)
    assert.ok(out.length >= 1 && out.length <= rows)
    assert.ok(out.every((r) => r.length > 0))
    assert.deepEqual(
      out.flat().map((g) => g.name),
      model.map((g) => g.name),
    )
  }
})

test('saved preferences round-trip and bad input falls back to the default', () => {
  const prefs = setToolbarRows(toggleToolbarGroup(DEFAULT_TOOLBAR_PREFS, 'Special'), 3)
  assert.deepEqual(parseToolbarPrefs(serializeToolbarPrefs(prefs)), prefs)
  assert.deepEqual(parseToolbarPrefs(null), DEFAULT_TOOLBAR_PREFS)
  assert.deepEqual(parseToolbarPrefs('not json'), DEFAULT_TOOLBAR_PREFS)
  assert.deepEqual(parseToolbarPrefs('{"hidden":"x","rows":9}'), DEFAULT_TOOLBAR_PREFS)
  assert.deepEqual(parseToolbarPrefs('{"hidden":["Edit",4],"rows":1}'), { hidden: ['Edit'], rows: 1 })
})

const count = (groups: { buttons: unknown[] }[]) => groups.reduce((n, g) => n + g.buttons.length, 0)

test('the Multitrack View toolbars hold its own groups, run only its own commands and no effects', () => {
  const mt = buildMultitrackToolbarModel()
  assert.deepEqual(
    mt.map((g) => g.name),
    ['File', 'Edit', 'Options', 'Window Toggles'],
  )
  assert.equal(count(mt), count(multitrackToolbars))
  const actions = mt.flatMap((g) => g.buttons.map((b) => b.action)).filter(Boolean)
  assert.deepEqual(actions, [
    'open-session',
    'import',
    'save-session',
    'undo',
    'split-blocks',
    'trim-blocks',
    'adjust-boundaries',
    'cut-blocks',
    'mixdown-selected',
    'crossfade-sine',
    'mute-blocks',
    'lock-blocks',
    'group-blocks',
    'snap-blocks',
    'snap-ruler',
    'mixer',
    'track-eq',
    'track-info',
  ])
  assert.ok(mt.every((g) => g.buttons.every((b) => b.effect === null)))
})

test('every Multitrack View button has its own icon', () => {
  const seen = new Map<string, string>()
  for (const g of buildMultitrackToolbarModel()) {
    for (const b of g.buttons) {
      const markup = iconMarkup(b, g.name)
      assert.equal(seen.get(markup), undefined, `${b.label} shares an icon with ${seen.get(markup)}`)
      seen.set(markup, b.label)
    }
  }
})

const tbButton = (
  key: string,
  commandId: number | null,
  action: ToolbarButtonView['action'],
  effect: string | null = null,
) => ({
  key,
  commandId,
  effect,
  label: key,
  tip: key,
  action,
})

test('pruneToolbars leaves out unbuilt buttons, then empty groups', () => {
  const groups = [
    {
      name: 'A',
      buttons: [
        tbButton('play', 1, 'play'),
        tbButton('x', 2, null),
        tbButton('fx', null, null, 'Echo'),
        tbButton('local', 3, null),
      ],
    },
    { name: 'B', buttons: [tbButton('y', 4, null)] },
  ]
  const kept = pruneToolbars(groups, new Set([3]))
  assert.deepEqual(
    kept.map((g) => [g.name, g.buttons.map((b) => b.key)]),
    [['A', ['play', 'fx', 'local']]],
  )
})
