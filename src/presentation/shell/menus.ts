// The menu bar and the side panel tabs.

import { pruneMenu } from './menu-model.ts'
import type { MenuView } from './menu-model.ts'

type ItemView = Extract<MenuView, { type: 'item' }>

export interface MenuBarOptions {
  /** Commands the UI handles itself, keyed by Cool Edit command id. Their items stay enabled. */
  local?: Record<number, () => void>
  /** Commands that show a check mark while on, keyed by Cool Edit command id. Read each time their menu opens. */
  checks?: Record<number, () => boolean>
  /** Like `checks`, for items that pick one of a group, such as a display format. */
  radios?: Record<number, () => boolean>
  /** Fills a label holding `%d`, such as Multitrack's "Select All Blocks in Track %d". Read each time its menu opens. */
  fill?: (text: string) => string
}

interface RenderOptions {
  local: Record<number, () => void>
  checks: Record<number, () => boolean>
  radios: Record<number, () => boolean>
  fill: ((text: string) => string) | null
}

const checkReaders = new WeakMap<Element, () => boolean>()
const labelFills = new WeakMap<Element, () => Node[]>()

/** Sets the check mark of every checkable item under `root` from its reader, and fills its `%d` labels. */
function refreshChecks(root: ParentNode) {
  for (const b of root.querySelectorAll('[role=menuitemcheckbox], [role=menuitemradio]')) {
    const read = checkReaders.get(b)
    if (read) b.setAttribute('aria-checked', String(read()))
  }
  for (const span of root.querySelectorAll('[data-fill]')) {
    const nodes = labelFills.get(span)
    if (nodes) span.replaceChildren(...nodes())
  }
}

function labelNodes(item: ItemView): Node[] {
  const { text, mnemonic } = item
  if (mnemonic === null) return [document.createTextNode(text)]
  const u = document.createElement('u')
  u.textContent = text[mnemonic]
  return [document.createTextNode(text.slice(0, mnemonic)), u, document.createTextNode(text.slice(mnemonic + 1))]
}

function renderItem(item: ItemView, o: RenderOptions): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('role', 'menuitem')
  const label = document.createElement('span')
  label.append(...labelNodes(item))
  const fill = o.fill
  if (fill && item.text.includes('%d')) {
    label.dataset.fill = ''
    const at = item.text.indexOf('%d')
    labelFills.set(label, () => {
      const text = fill(item.text)
      const shift = text.length - item.text.length
      const mnemonic = item.mnemonic !== null && item.mnemonic > at ? item.mnemonic + shift : item.mnemonic
      return labelNodes({ ...item, text, mnemonic })
    })
  }
  button.append(label)
  if (item.items) {
    button.setAttribute('aria-haspopup', 'true')
    button.setAttribute('aria-expanded', 'false')
    const arrow = document.createElement('span')
    arrow.className = 'arrow'
    arrow.setAttribute('aria-hidden', 'true')
    button.append(arrow)
    const wrap = document.createElement('div')
    wrap.className = 'submenu'
    const pop = renderPop(item.items, o)
    pop.classList.add('sub')
    const set = (on: boolean) => {
      pop.hidden = !on
      button.setAttribute('aria-expanded', String(on))
      if (on) fitPop(pop)
    }
    // A click opens it and never closes it, as in Windows: the hover (or a tap's simulated hover) has already opened it.
    button.addEventListener('click', () => set(true))
    wrap.addEventListener('mouseenter', () => set(true))
    wrap.addEventListener('mouseleave', () => set(false))
    wrap.append(button, pop)
    return wrap
  }
  if (item.shortcut) {
    const kbd = document.createElement('kbd')
    kbd.textContent = item.shortcut
    button.append(kbd)
  }
  const handler = item.commandId === null ? undefined : o.local[item.commandId]
  const check = item.commandId === null ? undefined : o.checks[item.commandId]
  const radio = item.commandId === null ? undefined : o.radios[item.commandId]
  const read = check ?? radio
  if (read) {
    button.setAttribute('role', check ? 'menuitemcheckbox' : 'menuitemradio')
    checkReaders.set(button, read)
    button.setAttribute('aria-checked', 'false')
  }
  if (item.action) button.dataset.act = item.action
  else if (item.effect) button.dataset.effect = item.effect
  else if (handler) button.addEventListener('click', handler)
  return button
}

function renderPop(items: MenuView[], o: RenderOptions): HTMLElement {
  const pop = document.createElement('div')
  pop.className = 'menu-pop'
  pop.setAttribute('role', 'menu')
  pop.hidden = true
  for (const item of items) pop.append(item.type === 'separator' ? document.createElement('hr') : renderItem(item, o))
  return pop
}

/**
 * Fills `bar` with one `.menu` per top-level entry. Items with an action get `data-act`, effects `data-effect`, and
 * commands in `local` their handler. The rest aren't built, so they're left out.
 */
export function renderMenuBar(bar: HTMLElement, model: MenuView[], options: MenuBarOptions = {}): void {
  const o: RenderOptions = {
    local: options.local ?? {},
    checks: options.checks ?? {},
    radios: options.radios ?? {},
    fill: options.fill ?? null,
  }
  bar.replaceChildren()
  for (const top of pruneMenu(model, new Set(Object.keys(o.local).map(Number)))) {
    if (top.type !== 'item' || !top.items) continue
    const menu = document.createElement('div')
    menu.className = 'menu'
    menu.dataset.menu = top.text
    const title = document.createElement('button')
    title.type = 'button'
    title.className = 'menu-title'
    title.setAttribute('aria-haspopup', 'true')
    title.setAttribute('aria-expanded', 'false')
    title.append(...labelNodes(top))
    const pop = renderPop(top.items, o)
    menu.append(title, pop)
    bar.append(menu)
  }
}

export interface MenuListItem {
  label: string
  /** A check mark, as for the Window menu's open file. Leave it out for a plain item. */
  checked?: boolean
  disabled?: boolean
  choose: () => void
}

/** Marks an entry as part of a filled list, so the next fill replaces it. */
function listed<T extends HTMLElement>(el: T): T {
  el.dataset.list = '1'
  return el
}

/**
 * Replaces the list in the pop-up of the top menu named `name`, such as the Window menu's open files.
 * Up to `keep` of the pop-up's own items stay above the list, with a separator between them and it.
 */
export function fillMenuList(
  bar: ParentNode,
  name: string,
  items: readonly MenuListItem[],
  empty: string,
  keep = 0,
): void {
  const menu = [...bar.querySelectorAll<HTMLElement>('.menu')].find((m) => m.dataset.menu === name)
  const pop = [...(menu?.children ?? [])].find((c) => c.classList.contains('menu-pop'))
  if (!pop) return
  // The list's own entries carry data-list, so a refill replaces them and nothing else.
  const fixed = [...pop.children].filter((c) => !(c as HTMLElement).dataset.list).slice(0, keep)
  const head =
    fixed.length > 0 && fixed.at(-1)?.tagName.toLowerCase() !== 'hr' ? [listed(document.createElement('hr'))] : []
  const entries = items.map((item) => {
    const button = document.createElement('button')
    button.type = 'button'
    if (item.checked === undefined) button.setAttribute('role', 'menuitem')
    else {
      button.setAttribute('role', 'menuitemradio')
      button.setAttribute('aria-checked', String(item.checked))
    }
    button.disabled = item.disabled ?? false
    button.textContent = item.label
    button.addEventListener('click', item.choose)
    return listed(button)
  })
  if (entries.length === 0) {
    const none = document.createElement('button')
    none.type = 'button'
    none.setAttribute('role', 'menuitem')
    none.disabled = true
    none.textContent = empty
    entries.push(listed(none))
  }
  pop.replaceChildren(...fixed, ...head, ...entries)
}

/**
 * Opens a shown pop-up to the left (`flip`) when it would run past the right edge of the window, and to the right
 * otherwise, as Windows does.
 */
export function fitPop(pop: HTMLElement, viewportWidth = window.innerWidth): void {
  pop.classList.remove('flip')
  const box = pop.getBoundingClientRect()
  if (box.left + box.width > viewportWidth) pop.classList.add('flip')
}

/** Opens and closes the `.menu` drop-downs. */
export class Menus {
  #open: HTMLElement | null = null
  #menus: HTMLElement[]

  constructor(root: ParentNode = document) {
    this.#menus = [...root.querySelectorAll<HTMLElement>('.menu')]
    for (const menu of this.#menus) {
      const title = menu.querySelector<HTMLButtonElement>('.menu-title')!
      title.addEventListener('click', () => this.#show(this.#open === menu ? null : menu))
      // Once one menu is open, hovering another title switches to it, as in a desktop menu bar.
      title.addEventListener('mouseenter', () => {
        if (this.#open && this.#open !== menu) this.#show(menu)
      })
    }
    document.addEventListener('mousedown', (e) => {
      if (this.#open && !this.#open.contains(e.target as Node)) this.close()
    })
  }

  get isOpen(): boolean {
    return this.#open !== null
  }

  close(): void {
    if (this.#open) this.#show(null)
  }

  #show(menu: HTMLElement | null) {
    for (const m of this.#menus) {
      const on = m === menu
      m.querySelector('.menu-title')!.setAttribute('aria-expanded', String(on))
      const pop = m.querySelector<HTMLElement>(':scope > .menu-pop')!
      pop.hidden = !on
      if (on) {
        refreshChecks(m)
        fitPop(pop)
      } else closeSubmenus(m)
    }
    this.#open = menu
  }
}

function closeSubmenus(menu: HTMLElement) {
  for (const sub of menu.querySelectorAll<HTMLElement>('.menu-pop.sub')) sub.hidden = true
  for (const b of menu.querySelectorAll('.submenu > [aria-expanded]')) b.setAttribute('aria-expanded', 'false')
}

/** Wires the `[role=tab]` buttons: click to select, Left and Right arrows to move. */
export function initTabs(
  root: ParentNode = document,
  options: { initial?: number; onSelect?: (index: number) => void } = {},
): void {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role=tab]')]
  const select = (tab: HTMLButtonElement) => {
    for (const other of tabs) {
      const on = other === tab
      other.setAttribute('aria-selected', String(on))
      other.tabIndex = on ? 0 : -1
      document.getElementById(other.getAttribute('aria-controls')!)!.hidden = !on
    }
    options.onSelect?.(tabs.indexOf(tab))
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => select(tab)
    tab.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      e.stopPropagation()
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
      select(next)
      next.focus()
    }
  })
  const first = tabs[options.initial ?? 0]
  if (first && options.initial) select(first)
}
