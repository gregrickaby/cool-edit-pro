import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editViewMenu, editViewToolbars, effects } from '../../src/presentation/cool-edit-ui.ts'
import type { MenuNode } from '../../src/presentation/cool-edit-ui.ts'
import { buildMenuModel } from '../../src/presentation/shell/menu-model.ts'
import type { MenuView } from '../../src/presentation/shell/menu-model.ts'
import { settingsPages } from '../../src/presentation/edit-dialogs/settings-model.ts'
import { buildToolbarModel } from '../../src/presentation/shell/toolbar-model.ts'
import {
  OMITTED_COMMANDS,
  OMITTED_EFFECTS,
  OMITTED_SETTINGS,
  OMITTED_SETTING_TEXTS,
  webEffects,
} from '../../src/presentation/web-omissions.ts'

function commandIds(nodes: MenuNode[]): number[] {
  return nodes.flatMap((n) => (n === '-' ? [] : 'items' in n ? commandIds(n.items) : [n.id]))
}

function leaves(items: MenuView[]): Extract<MenuView, { type: 'item' }>[] {
  return items.flatMap((m) => (m.type !== 'item' ? [] : m.items ? leaves(m.items) : [m]))
}

test('every omitted command, effect and setting is in Cool Edit data', () => {
  const ids = new Set(commandIds(editViewMenu))
  for (const id of OMITTED_COMMANDS) assert.ok(ids.has(id), `no menu command ${id}`)
  for (const name of OMITTED_EFFECTS)
    assert.ok(
      effects.some((e) => e.name === name),
      `no effect ${name}`,
    )
  const pageIds = new Set(settingsPages(undefined, false).flatMap((p) => p.controls.map((c) => c[1])))
  for (const id of OMITTED_SETTINGS) assert.ok(pageIds.has(id), `no settings control ${id}`)
  const texts = new Set(settingsPages(undefined, false).flatMap((p) => p.controls.map((c) => c[6])))
  for (const text of OMITTED_SETTING_TEXTS) assert.ok(texts.has(text), `no settings text ${text}`)
})

test('the menus leave out the omitted commands and effects', () => {
  const items = leaves(buildMenuModel())
  for (const item of items) assert.ok(item.commandId === null || !OMITTED_COMMANDS.has(item.commandId), item.text)
  for (const name of ['Quick Filter', 'Enable DirectX Effects', 'Exit', 'Loops Online', "Windows'"])
    assert.ok(!items.some((m) => m.text === name), name)
  for (const name of ['About Cool Edit Pro...', 'Report a Bug', 'About This Project', 'Star on GitHub'])
    assert.ok(
      items.some((m) => m.text === name),
      name,
    )
})

test('no menu but Favorites starts, ends or doubles a separator', () => {
  const walk = (items: MenuView[], path: string) => {
    items.forEach((m, i) => {
      if (m.type === 'separator') {
        assert.ok(i > 0 && i < items.length - 1, `${path} has a separator at an end`)
        assert.notEqual(items[i + 1]?.type, 'separator', `${path} has two separators in a row`)
      } else if (m.items) walk(m.items, `${path} > ${m.text}`)
    })
  }
  for (const top of buildMenuModel()) if (top.text !== 'Favorites' && top.items) walk(top.items, top.text)
})

test('the toolbars leave out the omitted commands', () => {
  const keys = buildToolbarModel().flatMap((g) => g.buttons.map((b) => b.commandId))
  assert.ok(commandIds(editViewMenu).includes(724))
  assert.ok(editViewToolbars.some((g) => g.buttons.some((b) => b.id === 724)))
  for (const id of keys) assert.ok(id === null || !OMITTED_COMMANDS.has(id), String(id))
})

test('webEffects drops Quick Filter and Enable DirectX Effects only', () => {
  const names = webEffects().map((e) => e.name)
  assert.equal(names.length, effects.length - 2)
  assert.ok(!names.includes('Quick Filter'))
  assert.ok(!names.includes('Enable DirectX Effects'))
})

test('the Settings pages leave out the omitted controls and keep the rest', () => {
  const controls = settingsPages().flatMap((p) => p.controls)
  for (const c of controls) {
    assert.ok(!OMITTED_SETTINGS.has(c[1]), `control ${c[1]} is still there`)
    assert.ok(!OMITTED_SETTING_TEXTS.has(c[6]), `"${c[6]}" is still there`)
  }
  for (const text of ['Enable &Undo', 'Beat Sensing', 'Show Grid Lines', 'Playback Buffer Size (response time)'])
    assert.ok(
      controls.some((c) => c[6] === text),
      text,
    )
})

test('every effect left in the list opens a dialog or runs a command', async () => {
  const { openers } = await import('../../src/presentation/dialogs/registry.ts')
  const { EFFECT_COMMANDS } = await import('../../src/presentation/organizer/organizer-model.ts')
  for (const fx of webEffects())
    assert.ok(fx.name in openers || `${fx.menu} > ${fx.name}` in EFFECT_COMMANDS, `${fx.menu} > ${fx.name}`)
})

test('the Analyze and Generate toolbar buttons that are commands run their actions', () => {
  const buttons = buildToolbarModel().flatMap((g) => g.buttons)
  const find = (label: string) => buttons.find((b) => b.label === label)
  assert.equal(find('Show Frequency Analysis')?.action, 'frequency-analysis')
  assert.equal(find('Show Phase Analysis')?.action, 'phase-analysis')
  assert.equal(find('Silence')?.action, 'generate-silence')
  assert.equal(find('Silence')?.effect, null)
  assert.equal(find('Statistics')?.effect, 'Statistics')
})
