import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Control, DialogTemplate } from '../../src/presentation/cool-edit-ui.ts'
import { buttonCaption, closeReasonOf, openDialog } from '../../src/presentation/dialog.ts'
import type { CloseReason } from '../../src/presentation/dialog.ts'
import { fakeDocument, installFakeDom, resetFakeDom } from './fake-dom.ts'
import type { FakeElement } from './fake-dom.ts'

installFakeDom()
beforeEach(resetFakeDom)

const VISIBLE = 0x10000000
const push = (id: number, text: string, style = VISIBLE): Control => ['PUSH', id, 0, 0, 40, 14, text, style]
const stat = (id: number, text: string, type: number, style = VISIBLE): Control => [
  'STATIC',
  id,
  0,
  0,
  40,
  14,
  text,
  style | type,
]
const tab = (): Control => ['SysTabControl32', 1042, 0, 0, 100, 60, 'Tab1', VISIBLE]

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

function openTracked(t: DialogTemplate, options: Parameters<typeof openDialog>[1] = {}) {
  const reasons: CloseReason[] = []
  const h = openDialog(t, { ...options, onClose: (r) => reasons.push(r) })
  return { h, reasons }
}

test('buttonCaption drops the mnemonic ampersand', () => {
  assert.equal(buttonCaption('&Close'), 'Close')
  assert.equal(buttonCaption('Can&cel'), 'Cancel')
})

test('closeReasonOf closes on the Close and Cancel captions and on id 2', () => {
  assert.equal(closeReasonOf(8, 'Close'), 'close')
  assert.equal(closeReasonOf(1047, '&Close'), 'close')
  assert.equal(closeReasonOf(3, 'Close'), 'close')
  assert.equal(closeReasonOf(1, 'Close'), 'close')
  assert.equal(closeReasonOf(2, 'Cancel'), 'cancel')
  assert.equal(closeReasonOf(9, 'Cancel'), 'cancel')
  assert.equal(closeReasonOf(2, 'Anything'), 'cancel')
})

test('closeReasonOf leaves OK, Preview, and Help open, whatever their ids', () => {
  assert.equal(closeReasonOf(1, 'OK'), null)
  assert.equal(closeReasonOf(8, 'Preview'), null)
  assert.equal(closeReasonOf(3, 'Preview'), null)
  assert.equal(closeReasonOf(300, 'Help'), null)
})

test('a button closes the dialog by its caption, not its id', () => {
  const t = template(push(1, 'OK'), push(3, 'Close'), push(8, 'Preview'), push(2, 'Cancel'))
  const a = openTracked(t)
  ;(a.h.control(8) as unknown as FakeElement).click()
  ;(a.h.control(1) as unknown as FakeElement).click()
  assert.equal(a.h.closed, false)
  ;(a.h.control(3) as unknown as FakeElement).click()
  assert.equal(a.h.closed, true)
  assert.deepEqual(a.reasons, ['close'])
  const b = openTracked(t)
  ;(b.h.control(2) as unknown as FakeElement).click()
  assert.deepEqual(b.reasons, ['cancel'])
})

test('a Close button with an odd id and an ampersand closes the dialog', () => {
  const { h, reasons } = openTracked(template(push(1047, '&Close')))
  ;(h.control(1047) as unknown as FakeElement).click()
  assert.deepEqual(reasons, ['close'])
})

test('setText changes a push button caption and drops the mnemonic', () => {
  const { h } = openTracked(template(push(309, '&Listen')))
  assert.equal((h.control(309) as unknown as FakeElement).textContent, 'Listen')
  h.setText(309, 'Stop')
  assert.equal((h.control(309) as unknown as FakeElement).textContent, 'Stop')
  h.setText(309, 'Listen')
  assert.equal((h.control(309) as unknown as FakeElement).textContent, 'Listen')
})

test('onCommand still runs for a button that closes the dialog', () => {
  const { h } = openTracked(template(push(3, 'Close')))
  let ran = 0
  h.onCommand(3, () => ran++)
  ;(h.control(3) as unknown as FakeElement).click()
  assert.equal(ran, 1)
})

test('disabledCaptions turns off buttons by caption and leaves a Close button on', () => {
  const t = template(push(1, 'OK'), push(3, 'Close'), push(8, 'Preview'), push(4, '&Preview'))
  const { h } = openTracked(t, { disabledCaptions: ['OK', 'Preview'] })
  const disabled = (id: number) => (h.control(id) as unknown as { disabled: boolean }).disabled
  assert.equal(disabled(1), true)
  assert.equal(disabled(8), true)
  assert.equal(disabled(4), true)
  assert.equal(disabled(3), false)
})

test('setVisible(true) shows a control the template hides, and false hides it again', () => {
  const { h } = openTracked(template(push(5, 'Hidden', 0), push(6, 'Shown')))
  assert.equal(hostOf(h, 5).hidden, true)
  assert.equal(hostOf(h, 6).hidden, false)
  h.setVisible(5, true)
  assert.equal(hostOf(h, 5).hidden, false)
  h.setVisible(5, false)
  assert.equal(hostOf(h, 5).hidden, true)
  h.setVisible(6, false)
  assert.equal(hostOf(h, 6).hidden, true)
  h.setVisible(6, true)
  assert.equal(hostOf(h, 6).hidden, false)
})

test('setUnnamedVisible hides and shows controls with id 65535 by kind and text', () => {
  const t = template(stat(65535, '', 0x10), stat(65535, 'Flavor Characteristic', 0), stat(65535, 'Other', 0))
  const { h } = openTracked(t)
  const hosts = h.root.querySelectorAll('.dlg-ctl') as unknown as FakeElement[]
  const [etched, flavor, other] = hosts
  h.setUnnamedVisible({ kind: 'etched' }, false)
  h.setUnnamedVisible({ kind: 'text', text: 'Flavor Characteristic' }, false)
  assert.deepEqual([etched.hidden, flavor.hidden, other.hidden], [true, true, false])
  h.setUnnamedVisible({ kind: 'etched' }, true)
  h.setUnnamedVisible({ kind: 'text', text: 'Flavor Characteristic' }, true)
  assert.deepEqual([etched.hidden, flavor.hidden, other.hidden], [false, false, false])
})

test('setUnnamedVisible can reveal an unnamed control the template hides', () => {
  const { h } = openTracked(template(stat(65535, 'Hz', 0, 0)))
  const [host] = h.root.querySelectorAll('.dlg-ctl') as unknown as FakeElement[]
  assert.equal(host.hidden, true)
  h.setUnnamedVisible({ kind: 'text', text: 'Hz' }, true)
  assert.equal(host.hidden, false)
})

test('onTabChange runs when the user picks a tab and when selectTab moves it', () => {
  const { h } = openTracked(template(tab(), push(3, 'Close')), {
    tabs: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
  })
  const seen: number[] = []
  h.onTabChange((i) => seen.push(i))
  const buttons = h.root.querySelectorAll('[role=tab]') as unknown as FakeElement[]
  buttons[1].click()
  assert.deepEqual(seen, [1])
  assert.equal(h.tab, 1)
  h.selectTab(2)
  assert.deepEqual(seen, [1, 2])
})

test('onTabChange sees the new tab already shown, and stays quiet for the same tab', () => {
  const { h } = openTracked(template(tab()), { tabs: [{ label: 'A' }, { label: 'B' }] })
  const tabsSeen: number[] = []
  h.onTabChange(() => tabsSeen.push(h.tab))
  h.selectTab(0)
  assert.deepEqual(tabsSeen, [])
  h.selectTab(1)
  h.selectTab(1)
  assert.deepEqual(tabsSeen, [1])
})

test('onTabChange returns a function that removes the listener', () => {
  const { h } = openTracked(template(tab()), { tabs: [{ label: 'A' }, { label: 'B' }] })
  let n = 0
  const off = h.onTabChange(() => n++)
  h.selectTab(1)
  off()
  h.selectTab(0)
  assert.equal(n, 1)
})

test('the arrow keys on a tab change the tab and tell the listener', () => {
  const { h } = openTracked(template(tab()), { tabs: [{ label: 'A' }, { label: 'B' }] })
  const seen: number[] = []
  h.onTabChange((i) => seen.push(i))
  const buttons = h.root.querySelectorAll('[role=tab]') as unknown as FakeElement[]
  buttons[0].dispatch('keydown', { key: 'ArrowRight' })
  assert.deepEqual(seen, [1])
  assert.equal(fakeDocument.activeElement, buttons[1])
})

test('onClose runs once with the reason, and its remover stops it', () => {
  const t = template(push(1, 'OK'), push(2, 'Cancel'))
  const h = openDialog(t)
  const seen: string[] = []
  h.onClose((r) => seen.push(`a:${r}`))
  const off = h.onClose((r) => seen.push(`b:${r}`))
  off()
  ;(h.control(2) as unknown as FakeElement).click()
  h.close()
  assert.deepEqual(seen, ['a:cancel'])
})

test('a multi-line push button wraps its caption', () => {
  const h = openDialog(
    template(push(7, 'Set Reverb based on Early Reflection Room Size', VISIBLE | 0x2000), push(8, 'Go')),
  )
  assert.equal((h.control(7) as unknown as FakeElement).classList.contains('multi'), true)
  assert.equal((h.control(8) as unknown as FakeElement).classList.contains('multi'), false)
})

test('a modeless dialog leaves the page usable and ignores keys from outside it', () => {
  const { h, reasons } = openTracked(template(push(1, 'OK')), { modeless: true })
  const root = h.root as unknown as FakeElement
  assert.match(root.className, /\bmodeless\b/)
  assert.equal((root.children[0] as FakeElement).getAttribute('aria-modal'), null)
  fakeDocument.activeElement = fakeDocument.body
  fakeDocument.body.dispatch('keydown', { key: 'Escape' })
  assert.equal(h.closed, false)
  fakeDocument.activeElement = h.control(1) as unknown as FakeElement
  fakeDocument.body.dispatch('keydown', { key: 'Escape' })
  assert.deepEqual(reasons, ['cancel'])
})

test('Escape and Enter reach only the topmost of two modal dialogs', () => {
  const outer = openTracked(template(push(1, 'OK')))
  const inner = openTracked(template(push(1, 'OK')))
  let outerOk = 0
  outer.h.control(1)!.addEventListener('click', () => outerOk++)
  fakeDocument.body.dispatch('keydown', { key: 'Enter', target: fakeDocument.body })
  assert.equal(outerOk, 0)
  fakeDocument.body.dispatch('keydown', { key: 'Escape' })
  assert.equal(inner.h.closed, true)
  assert.equal(outer.h.closed, false)
  fakeDocument.body.dispatch('keydown', { key: 'Escape' })
  assert.equal(outer.h.closed, true)
})

test('onHelp turns on the Help buttons and runs on a click', () => {
  const h = openDialog(template(push(9, '&Help'), push(1, 'OK')), { disabled: [9] })
  let n = 0
  h.onHelp(() => n++)
  const el = h.control(9) as unknown as FakeElement & { disabled: boolean }
  assert.equal(el.disabled, false)
  el.click()
  assert.equal(n, 1)
})

test('a second modeless dialog opens cascaded from the first', () => {
  const a = openTracked(template(push(1, 'OK')), { modeless: true })
  const b = openTracked(template(push(1, 'OK')), { modeless: true })
  const winOf = (h: typeof a.h) => (h.root as unknown as FakeElement).querySelector('.dlg') as FakeElement
  assert.equal(winOf(a.h).style.transform, undefined)
  assert.equal(winOf(b.h).style.transform, 'translate(100px, 100px)')
  b.h.close()
  a.h.close()
  const c = openTracked(template(push(1, 'OK')), { modeless: true })
  assert.equal(winOf(c.h).style.transform, undefined)
  c.h.close()
})

const popOutHost = { documentPictureInPicture: { requestWindow: async () => ({}) as never } }
const popButtonOf = (h: ReturnType<typeof openDialog>) =>
  (h.root as unknown as FakeElement).querySelector('.dlg-popout')

test('a modeless window gets a Pop Out button only where Picture-in-Picture exists', () => {
  const t = template(push(3, 'Close'))
  const on = openDialog(t, { modeless: true, popOutHost })
  assert.equal(popButtonOf(on)?.getAttribute('aria-label'), 'Pop Out')
  const off = openDialog(t, { modeless: true, popOutHost: {} })
  assert.equal(popButtonOf(off), null)
})

test('a modal dialog never gets a Pop Out button', () => {
  const h = openDialog(template(push(3, 'Close')), { popOutHost })
  assert.equal(popButtonOf(h), null)
})

test('the Pop Out button sits before the close box', () => {
  const h = openDialog(template(push(3, 'Close')), { modeless: true, popOutHost })
  const bar = (h.root as unknown as FakeElement).querySelector('.dlg-title') as FakeElement
  const classes = bar.children.map((c) => (c as FakeElement).className)
  assert.deepEqual(classes, ['', 'dlg-popout', 'dlg-close'])
})

test('fields get a name with autofill off, and radios in one group keep a shared name', () => {
  const WS_GROUP = 0x20000
  const radio = (id: number, style = VISIBLE): Control => ['RADIO', id, 0, 0, 40, 14, `R${id}`, style]
  const edit: Control = ['EDIT', 1005, 0, 0, 40, 14, '', VISIBLE]
  const h = openDialog(template(radio(1001, VISIBLE | WS_GROUP), radio(1002), edit))
  const a = h.control(1001) as unknown as HTMLInputElement
  const b = h.control(1002) as unknown as HTMLInputElement
  const e = h.control(1005) as unknown as HTMLInputElement
  assert.ok(a.name)
  assert.equal(a.name, b.name)
  assert.match(e.name, /^dlg\d+-1005$/)
  assert.equal(e.autocomplete, 'off')
})
