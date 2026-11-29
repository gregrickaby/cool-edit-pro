import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dialogs, editViewMenu, editViewToolbars, effects } from '../../src/presentation/cool-edit-ui.ts'
import type { MenuNode } from '../../src/presentation/cool-edit-ui.ts'

const ids = (nodes: MenuNode[]): number[] => nodes.flatMap((n) => (n === '-' ? [] : 'id' in n ? [n.id] : ids(n.items)))

test('the Edit View menu bar has Cool Edit top menus in order', () => {
  const tops = editViewMenu.map((n) => (n === '-' ? '-' : n.label))
  assert.deepEqual(tops, [
    '&File',
    '&Edit',
    '&View',
    'Effec&ts',
    '&Generate',
    '&Analyze',
    'Favo&rites',
    '&Options',
    '&Window',
    '&Help',
  ])
})

test('menu items carry the command ids the toolbar uses', () => {
  const menuIds = new Set(ids(editViewMenu))
  for (const id of [1100, 1150, 1151, 102, 791, 2050, 2100, 2150, 2200, 2210]) assert.ok(menuIds.has(id), String(id))
})

test('toolbar groups follow the View > Toolbars order', () => {
  assert.deepEqual(
    editViewToolbars.map((g) => g.name),
    ['File', 'Edit', 'View', 'Options', 'Window Toggles'],
  )
  for (const g of editViewToolbars) {
    assert.equal(new Set(g.buttons.map((b) => b.id)).size, g.buttons.length, g.name)
  }
})

test('every effect dialog key resolves to a template', () => {
  for (const e of effects) for (const key of e.dialogs) assert.ok(dialogs[key], `${e.name}: ${key}`)
  assert.equal(effects.find((e) => e.name === 'Dynamics Processing')?.dialogs[0], 'dynamics/10')
})

test('dialog templates keep their font and dialog-unit rects', () => {
  const d = dialogs['dynamics/10']
  assert.equal(d.caption, 'Dynamic Range Processing')
  assert.deepEqual([d.w, d.h], [387, 249])
  assert.ok(d.font && d.font.size > 0 && d.font.face.length > 0)
  const tab = d.controls.find((c) => c[0] === 'SysTabControl32')
  assert.deepEqual(tab?.slice(1, 6), [613, 4, 4, 252, 217])
})
