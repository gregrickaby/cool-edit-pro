import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Control, DialogTemplate } from '../../src/presentation/cool-edit-ui.ts'
import { openDialog } from '../../src/presentation/dialog.ts'
import { installFakeDom, resetFakeDom } from './fake-dom.ts'
import type { FakeElement } from './fake-dom.ts'

installFakeDom()
beforeEach(resetFakeDom)

const VISIBLE = 0x10000000
const push = (id: number, text: string): Control => ['PUSH', id, 0, 0, 40, 14, text, VISIBLE]
const framed = (id: number): Control => ['STATIC', id, 0, 0, 40, 30, '', 0x50000000 | 0x07]
const combo = (id: number): Control => ['COMBOBOX', id, 0, 0, 40, 80, '', 0x50000000 | 0x10000003]

const template = (...controls: Control[]): DialogTemplate => ({
  caption: 'Test',
  w: 200,
  h: 100,
  style: 0,
  font: null,
  controls,
})

const hostOf = (h: ReturnType<typeof openDialog>, id: number) =>
  (h.control(id) as unknown as FakeElement).closest('.dlg-ctl') as FakeElement

test('a resizable dialog resizes its body, holds the minimum and tells its listeners', () => {
  const h = openDialog(template(push(3, 'Close')), { modeless: true, resizable: { minWidth: 150, minHeight: 100 } })
  const start = h.size
  const seen: { width: number; height: number }[] = []
  h.onResize((s) => seen.push(s))
  h.resizeTo(start.width + 50, start.height + 20)
  assert.deepEqual(h.size, { width: start.width + 50, height: start.height + 20 })
  h.resizeTo(10, 10)
  assert.deepEqual(h.size, { width: 150, height: 100 })
  assert.equal(seen.length, 2)
  assert.equal((h.body as unknown as FakeElement).style.width, '150px')
  assert.ok((h.root as unknown as FakeElement).querySelector('.dlg-grip'))
})

test('a dialog that is not resizable ignores resizeTo and has no grip', () => {
  const h = openDialog(template(push(3, 'Close')), { modeless: true })
  const start = h.size
  h.resizeTo(500, 500)
  assert.deepEqual(h.size, start)
  assert.equal((h.root as unknown as FakeElement).querySelector('.dlg-grip'), null)
})

test('setRect moves a control and its canvas, and keeps a combo box closed height', () => {
  const h = openDialog(template(framed(308), combo(3089)), {
    modeless: true,
    resizable: { minWidth: 50, minHeight: 50 },
  })
  h.setRect(308, { x: 5, y: 6, w: 300, h: 200 })
  const canvas = h.control(308) as unknown as { width: number; height: number }
  assert.equal(canvas.width, 300)
  assert.equal(canvas.height, 200)
  assert.equal(hostOf(h, 308).style.left, '5px')
  h.setRect(3089, { x: 1, y: 2, w: 60, h: 300 })
  assert.equal(hostOf(h, 3089).style.height, '21px')
  assert.equal(hostOf(h, 3089).style.width, '60px')
})
