import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { Menus, fillMenuList, fitPop, renderMenuBar } from '../../../src/presentation/shell/menus.ts'
import type { MenuView } from '../../../src/presentation/shell/menu-model.ts'
import { fakeDocument, installFakeDom, resetFakeDom } from '../fake-dom.ts'
import type { FakeElement } from '../fake-dom.ts'

installFakeDom()
beforeEach(resetFakeDom)

type ItemView = Extract<MenuView, { type: 'item' }>
const item = (text: string, commandId: number | null, items: MenuView[] | null = null): ItemView => ({
  type: 'item',
  text,
  mnemonic: null,
  commandId,
  action: null,
  effect: null,
  shortcut: null,
  items,
})
const model: MenuView[] = [
  {
    ...item('View', 0),
    commandId: null,
    items: [item('Show Level Meters', 469), item('Waveform View', 374), item('Samples', 353), item('Plain', 9)],
  },
]

test('an item the app has not built is left out', () => {
  const bar = fakeDocument.createElement('div')
  fakeDocument.body.append(bar)
  renderMenuBar(bar as unknown as HTMLElement, model, { local: { 469: () => {} } })
  const texts = (bar.querySelectorAll('[role=menuitem]') as unknown as FakeElement[]).map((b) => b.textContent)
  assert.deepEqual(texts, ['Show Level Meters'])
})

test('items with a check reader show its state each time their menu opens, not before', () => {
  const bar = fakeDocument.createElement('div')
  fakeDocument.body.append(bar)
  let meters = true
  renderMenuBar(bar as unknown as HTMLElement, model, {
    local: { 469: () => (meters = !meters), 374: () => {}, 353: () => {} },
    checks: { 469: () => meters, 374: () => true },
    radios: { 353: () => false },
  })
  const menus = new Menus(bar as unknown as ParentNode)
  const title = bar.querySelector('.menu-title') as unknown as FakeElement
  title.click()
  const buttons = (bar.querySelectorAll('button') as unknown as FakeElement[])
    .filter((b) => !b.classList.contains('menu-title'))
    .map((b) => [b.getAttribute('role'), b.getAttribute('aria-checked')])
  assert.deepEqual(buttons, [
    ['menuitemcheckbox', 'true'],
    ['menuitemcheckbox', 'true'],
    ['menuitemradio', 'false'],
  ])
  meters = false
  title.click()
  assert.equal(menus.isOpen, false)
  title.click()
  assert.equal(
    (bar.querySelector('[role=menuitemcheckbox]') as unknown as FakeElement).getAttribute('aria-checked'),
    'false',
  )
})

test('fitPop opens a pop-up to the left only when it would pass the right edge', () => {
  const pop = fakeDocument.createElement('div')
  let left = 0
  pop.getBoundingClientRect = () => ({ left, top: 0, width: 200, height: 100 })
  fitPop(pop as unknown as HTMLElement, 1000)
  assert.equal(pop.classList.contains('flip'), false)
  left = 900
  fitPop(pop as unknown as HTMLElement, 1000)
  assert.equal(pop.classList.contains('flip'), true)
  left = 0
  fitPop(pop as unknown as HTMLElement, 1000)
  assert.equal(pop.classList.contains('flip'), false)
})

test('refilling a list keeps the fixed items once, with one separator before the list', () => {
  const bar = fakeDocument.createElement('div')
  fakeDocument.body.append(bar)
  // Pruning drops a separator that ends a menu, so Favorites reaches the page with Edit Favorites alone.
  const favorites: MenuView[] = [{ ...item('Favorites', 0), commandId: null, items: [item('Edit Favorites...', 357)] }]
  renderMenuBar(bar as unknown as HTMLElement, favorites, { local: { 357: () => {} } })
  const fill = (names: string[]) =>
    fillMenuList(
      bar as unknown as HTMLElement,
      'Favorites',
      names.map((label) => ({ label, choose: () => {} })),
      'None',
      2,
    )
  const shown = () =>
    [...(bar.querySelector('.menu-pop') as FakeElement).children].map((c) =>
      (c as FakeElement).tagName.toLowerCase() === 'hr' ? '-' : (c as FakeElement).textContent,
    )
  fill(['Vocal Cut', 'Fade In'])
  fill(['Vocal Cut', 'Fade In'])
  assert.deepEqual(shown(), ['Edit Favorites...', '-', 'Vocal Cut', 'Fade In'])
  fill([])
  assert.deepEqual(shown(), ['Edit Favorites...', '-', 'None'])
})
