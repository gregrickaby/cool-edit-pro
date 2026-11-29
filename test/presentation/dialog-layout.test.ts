import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dialogs } from '../../src/presentation/cool-edit-ui.ts'
import type { Control, DialogTemplate } from '../../src/presentation/cool-edit-ui.ts'
import {
  baseUnits,
  controlKind,
  defaultButtonId,
  effectDialogKey,
  dluRect,
  layoutDialog,
  cascadeOffset,
  dragPosition,
  tabDisplayRect,
  tabPagePlacement,
} from '../../src/presentation/dialog-layout.ts'

const WS_VISIBLE = 0x10000000
const WS_DISABLED = 0x08000000

const ctl = (cls: string, style: number, text = '', id = 1): Control => [cls, id, 0, 0, 10, 10, text, style]
const kind = (cls: string, style: number) => controlKind(ctl(cls, style))

const one = (c: Control) => layoutDialog({ caption: '', w: 10, h: 10, style: 0, font: null, controls: [c] }).controls[0]

test('base units are 6x13 for 8pt MS Sans Serif and 8x16 for the system font', () => {
  assert.deepEqual(baseUnits({ size: 8, face: 'MS Sans Serif' }), { x: 6, y: 13 })
  assert.deepEqual(baseUnits({ size: 8, face: 'Helv' }), { x: 6, y: 13 })
  assert.deepEqual(baseUnits(null), { x: 8, y: 16 })
})

test('dluRect converts from the edges so neighbours keep their gaps', () => {
  const b = baseUnits({ size: 8, face: 'MS Sans Serif' })
  assert.deepEqual(dluRect([136, 11, 40, 14], b), { x: 204, y: 18, w: 60, h: 23 })
  assert.deepEqual(dluRect([0, 0, 4, 8], b), { x: 0, y: 0, w: 6, h: 13 })
})

test('the Normalize dialog is 270 by 102 px, as in the help screenshot', () => {
  const d = layoutDialog(dialogs['normal/500'])
  assert.equal(d.width, 270)
  assert.equal(d.height, 102)
  assert.equal(d.controls.length, dialogs['normal/500'].controls.length)
})

test('the Dynamics frame is 581 by 405 px and has a tab control', () => {
  const d = layoutDialog(dialogs['dynamics/10'])
  assert.equal(d.width, 581)
  assert.equal(d.height, 405)
  const tab = d.controls.find((c) => c.kind === 'tab')
  assert.ok(tab)
  assert.equal(tab.id, 613)
  assert.deepEqual(tab.rect, { x: 6, y: 7, w: 378, h: 352 })
})

test('control kinds follow the class and style bits', () => {
  assert.equal(kind('STATIC', WS_VISIBLE), 'text')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x8), 'frame')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x7), 'frame')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x1008), 'frame')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x10), 'etched')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x11), 'etched')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x12), 'etched')
  assert.equal(kind('STATIC', WS_VISIBLE | 0xe), 'image')
  assert.equal(kind('STATIC', WS_VISIBLE | 0x3), 'image')
  assert.equal(kind('PUSH', WS_VISIBLE), 'push')
  assert.equal(kind('PUSH', WS_VISIBLE | 1), 'push')
  assert.equal(kind('CHECK', WS_VISIBLE | 3), 'check')
  assert.equal(kind('RADIO', WS_VISIBLE | 9), 'radio')
  assert.equal(kind('GROUP', WS_VISIBLE | 7), 'group')
  assert.equal(kind('COMBOBOX', WS_VISIBLE | 3), 'combo')
  assert.equal(kind('LISTBOX', WS_VISIBLE), 'list')
  assert.equal(kind('SCROLLBAR', WS_VISIBLE), 'scroll')
  assert.equal(kind('TrackClass', WS_VISIBLE), 'track')
  assert.equal(kind('SysTabControl32', WS_VISIBLE), 'tab')
  assert.equal(kind('EDIT', WS_VISIBLE), 'edit')
  assert.equal(kind('Mystery', WS_VISIBLE), 'unknown')
})

test('flags: alignment, disabled, visible, vertical, default, multiline', () => {
  assert.equal(one(ctl('STATIC', WS_VISIBLE | 1)).align, 'center')
  assert.equal(one(ctl('STATIC', WS_VISIBLE | 2)).align, 'right')
  assert.equal(one(ctl('STATIC', WS_VISIBLE)).align, 'left')
  assert.equal(one(ctl('EDIT', WS_VISIBLE | 2)).align, 'right')
  assert.equal(one(ctl('EDIT', WS_VISIBLE | 0x4 | 0x800)).multiline, true)
  assert.equal(one(ctl('EDIT', WS_VISIBLE | 0x4 | 0x800)).readOnly, true)
  assert.equal(one(ctl('PUSH', 0)).visible, false)
  assert.equal(one(ctl('PUSH', WS_VISIBLE | WS_DISABLED)).disabled, true)
  assert.equal(one(ctl('PUSH', WS_VISIBLE | 1)).defaultButton, true)
  assert.equal(one(ctl('PUSH', WS_VISIBLE)).defaultButton, false)
  assert.equal(one(ctl('SCROLLBAR', WS_VISIBLE | 1)).vertical, true)
  assert.equal(one(ctl('SCROLLBAR', WS_VISIBLE)).vertical, false)
  assert.equal(one(ctl('CHECK', WS_VISIBLE | 3 | 0x20)).leftText, true)
  assert.equal(one(ctl('PUSH', WS_VISIBLE | 0x10000)).tabStop, true)
  assert.equal(one(ctl('PUSH', WS_VISIBLE | 0x20000)).groupStart, true)
})

test('BS_MULTILINE buttons wrap, and a carriage return in a label is a line break', () => {
  assert.equal(one(ctl('RADIO', WS_VISIBLE | 9 | 0x2000)).multiline, true)
  assert.equal(one(ctl('CHECK', WS_VISIBLE | 3 | 0x2000)).multiline, true)
  assert.equal(one(ctl('PUSH', WS_VISIBLE | 0x2000)).multiline, true)
  assert.equal(one(ctl('RADIO', WS_VISIBLE | 9)).multiline, false)
  const popup = one(ctl('RADIO', WS_VISIBLE | 9 | 0x2000, '&Popup Menu\r(use Shift+Click)'))
  assert.equal(popup.text, 'Popup Menu\n(use Shift+Click)')
  assert.equal(popup.mnemonic, 0)
})

test('labels split off the mnemonic', () => {
  const d = layoutDialog(dialogs['dynamics/10'])
  const flat = d.controls.find((c) => c.id === 1028)
  assert.ok(flat)
  assert.equal(flat.text, 'Flat')
  assert.equal(flat.mnemonic, 0)
})

test('defaultButtonId prefers BS_DEFPUSHBUTTON and falls back to IDOK', () => {
  assert.equal(defaultButtonId(layoutDialog(dialogs['dynamics/10'])), 1)
  const normalize = layoutDialog(dialogs['normal/500'])
  assert.equal(normalize.controls.find((c) => c.id === 1)?.defaultButton, false)
  assert.equal(defaultButtonId(normalize), 1)
  assert.equal(defaultButtonId(layoutDialog({ caption: '', w: 1, h: 1, style: 0, font: null, controls: [] })), null)
})

test('the tab display rect drops the header and border', () => {
  const d = layoutDialog(dialogs['dynamics/10'])
  const tab = d.controls.find((c) => c.kind === 'tab')
  assert.ok(tab)
  const disp = tabDisplayRect(tab)
  assert.ok(disp.y > tab.rect.y)
  assert.ok(disp.x >= tab.rect.x && disp.x + disp.w <= tab.rect.x + tab.rect.w)
  assert.ok(disp.y + disp.h <= tab.rect.y + tab.rect.h)
})

test('a page template authored in dialog space sits at the dialog origin', () => {
  const frame = layoutDialog(dialogs['dynamics/10'])
  const tab = frame.controls.find((c) => c.kind === 'tab')
  assert.ok(tab)
  assert.deepEqual(tabPagePlacement(tab, dialogs['dynamics/105']), { x: 0, y: 0 })
})

test('a small page template is placed in the tab display rect', () => {
  const frame = layoutDialog(dialogs['dynamics/10'])
  const tab = frame.controls.find((c) => c.kind === 'tab')
  assert.ok(tab)
  const small: DialogTemplate = { caption: '', w: 100, h: 50, style: 0, font: null, controls: [] }
  const disp = tabDisplayRect(tab)
  assert.deepEqual(tabPagePlacement(tab, small), { x: disp.x, y: disp.y })
})

test('effectDialogKey finds the main dialog of an effect, or null', () => {
  assert.equal(effectDialogKey('Normalize'), 'normal/500')
  assert.equal(effectDialogKey('Dynamics Processing'), 'dynamics/10')
  assert.equal(effectDialogKey('Invert'), null)
  assert.equal(effectDialogKey('Music'), 'app/MUSICDLG1')
  assert.equal(effectDialogKey('No Such Effect'), null)
})

test('cascadeOffset leaves a window alone when no other is open', () => {
  assert.deepEqual(cascadeOffset({ x: 100, y: 100, width: 200, height: 100 }, null, 20, { width: 800, height: 600 }), {
    x: 0,
    y: 0,
  })
})

test('cascadeOffset moves a window one step down and right of the topmost one', () => {
  const own = { x: 300, y: 250, width: 200, height: 100 }
  const top = { x: 310, y: 240, width: 220, height: 120 }
  assert.deepEqual(cascadeOffset(own, top, 20, { width: 800, height: 600 }), { x: 30, y: 10 })
})

test('cascadeOffset keeps the window inside the viewport', () => {
  const own = { x: 300, y: 250, width: 200, height: 100 }
  const top = { x: 590, y: 490, width: 200, height: 100 }
  assert.deepEqual(cascadeOffset(own, top, 20, { width: 800, height: 600 }), { x: 300, y: 250 })
})

test('cascadeOffset pins a window wider than the viewport to its top left', () => {
  const own = { x: -50, y: 0, width: 900, height: 100 }
  const top = { x: -50, y: 0, width: 900, height: 100 }
  assert.deepEqual(cascadeOffset(own, top, 20, { width: 800, height: 600 }), { x: 50, y: 20 })
})

test('dragPosition moves the window by the drag', () => {
  const r = { x: 100, y: 100, width: 200, height: 100 }
  assert.deepEqual(dragPosition(r, { x: 30, y: -20 }, { width: 800, height: 600 }), { x: 130, y: 80 })
})

test('dragPosition keeps 40 px of the title bar on screen and its top in view', () => {
  const r = { x: 100, y: 100, width: 500, height: 100 }
  const vp = { width: 360, height: 640 }
  assert.deepEqual(dragPosition(r, { x: -900, y: -900 }, vp), { x: -460, y: 0 })
  assert.deepEqual(dragPosition(r, { x: 900, y: 900 }, vp), { x: 320, y: 616 })
})
