import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { ACTION_NAMES } from '../src/application/actions.ts'
import { COMMAND_ACTIONS, buildMenuModel, buildMultitrackMenuModel } from '../src/presentation/shell/menu-model.ts'
import type { MenuView } from '../src/presentation/shell/menu-model.ts'
import { buildMultitrackToolbarModel, buildToolbarModel } from '../src/presentation/shell/toolbar-model.ts'
import { COMMAND_PANELS, STATUS_FIELDS } from '../src/presentation/shell/status-model.ts'

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const main = read('main.ts')
const presentation = readdirSync(new URL('../src/presentation/', import.meta.url), {
  recursive: true,
  encoding: 'utf8',
}).filter((f) => f.endsWith('.ts'))
const code = [main, ...presentation.map((f) => read(`presentation/${f}`))].join('\n')
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')

const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))
const acts = new Set([...html.matchAll(/\sdata-act="([^"]+)"/g)].map((m) => m[1]))

function menuActions(items: MenuView[]): string[] {
  return items.flatMap((m) =>
    m.type === 'separator' ? [] : [...(m.action ? [m.action] : []), ...menuActions(m.items ?? [])],
  )
}
// Menu items are built at run time, so their data-act names come from the model.
for (const a of menuActions([...buildMenuModel(), ...buildMultitrackMenuModel()])) acts.add(a)

// Toolbar buttons are built at run time too.
for (const g of [...buildToolbarModel(), ...buildMultitrackToolbarModel()])
  for (const b of g.buttons) if (b.action) acts.add(b.action)

function actionKeys(): string[] {
  const start = main.indexOf('const actions')
  assert.ok(start >= 0, 'main.ts has no actions object')
  const body = main.slice(start, main.indexOf('\n} satisfies', start))
  return [...body.matchAll(/^ {2}'?([\w-]+)'?:/gm)].map((m) => m[1])
}

test('every $() id in main.ts and presentation/ exists in index.html', () => {
  const used = [...code.matchAll(/\$(?:<[^>]+>)?\('([^']+)'\)/g)].map((m) => m[1])
  assert.ok(used.length > 0)
  assert.deepEqual(
    used.filter((id) => !ids.has(id)),
    [],
  )
})

test('every action has a data-act element', () => {
  const keys = actionKeys()
  assert.ok(keys.length > 0)
  assert.deepEqual(
    keys.filter((k) => !acts.has(k)),
    [],
  )
})

test('every data-act element has an action', () => {
  const keys = new Set(actionKeys())
  assert.deepEqual(
    [...acts].filter((a) => !keys.has(a)),
    [],
  )
})

test('every command mapped to an action is a real action', () => {
  for (const action of Object.values(COMMAND_ACTIONS)) assert.ok(ACTION_NAMES.includes(action), action)
})

test('the menus and help text are in index.html', () => {
  for (const id of ['menubar', 'toolbars', 'fav-edit']) assert.ok(ids.has(id), id)
})

test('the meter bar, status bar, and Window Toggles find their elements', () => {
  for (const id of ['deck', 'meterbar', 'meter-rows', 'scale', 'statusbar', 'status', 'len']) assert.ok(ids.has(id), id)
  for (const f of STATUS_FIELDS) {
    const id = f.id === 'size-time' ? 'len' : `st-${f.id}`
    assert.ok(ids.has(id), id)
    assert.ok(html.includes(`data-field="${f.id}"`), f.id)
  }
  for (const panel of new Set(Object.values(COMMAND_PANELS))) assert.ok(html.includes(`data-panel="${panel}"`), panel)
})
