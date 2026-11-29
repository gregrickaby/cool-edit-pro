// The Edit View toolbars and the View > Toolbars pop-up.

import { iconMarkup, viewSwitchIcon } from '../icons.ts'
import {
  buildToolbarModel,
  parseToolbarPrefs,
  pruneToolbars,
  serializeToolbarPrefs,
  setToolbarRows,
  splitRows,
  toggleToolbarGroup,
  visibleGroups,
} from './toolbar-model.ts'
import type { ToolbarButtonView, ToolbarGroupView, ToolbarPrefs } from './toolbar-model.ts'

const STORAGE_KEY = 'cool-edit-pro-toolbars'
const SVG_NS = 'http://www.w3.org/2000/svg'

function loadPrefs(key: string, fallback?: ToolbarPrefs): ToolbarPrefs {
  try {
    return parseToolbarPrefs(localStorage.getItem(key), fallback)
  } catch {
    return parseToolbarPrefs(null, fallback)
  }
}

function savePrefs(key: string, prefs: ToolbarPrefs) {
  try {
    localStorage.setItem(key, serializeToolbarPrefs(prefs))
  } catch {
    // Storage can be blocked. The toolbars still work for this visit.
  }
}

function renderButton(button: ToolbarButtonView, group: string, local: Record<number, () => void>): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'ico-btn'
  el.title = button.tip
  el.setAttribute('aria-label', button.tip)
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'ico')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = iconMarkup(button, group)
  el.append(svg)
  const handler = button.commandId === null ? undefined : local[button.commandId]
  if (button.action) {
    el.dataset.act = button.action
    if (button.commandId !== null) el.dataset.cmd = String(button.commandId)
  } else if (button.effect) el.dataset.effect = button.effect
  else if (handler && button.commandId !== null) {
    el.dataset.cmd = String(button.commandId)
    el.addEventListener('click', handler)
  }
  return el
}

/** The wide button at the start of the toolbars that switches between the Edit View and the Multitrack View. */
export function viewSwitchButton(toMultitrack: boolean): HTMLButtonElement {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'ico-btn view-switch'
  el.title = toMultitrack ? 'Switch to Multitrack View' : 'Switch to Edit View'
  el.setAttribute('aria-label', el.title)
  el.dataset.act = 'toggle-view'
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'ico')
  svg.setAttribute('viewBox', '0 0 48 20')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = viewSwitchIcon(toMultitrack)
  el.append(svg)
  return el
}

function renderGroup(group: ToolbarGroupView, local: Record<number, () => void>): HTMLElement {
  const tb = document.createElement('div')
  tb.className = 'tb'
  tb.setAttribute('role', 'group')
  tb.setAttribute('aria-label', group.name)
  for (const b of group.buttons) tb.append(renderButton(b, group.name, local))
  return tb
}

/** Owns the toolbar container: draws the groups the user turned on, and the pop-up that turns them on and off. */
export interface ToolbarsView {
  /** The view's groups. The Edit View's by default. */
  model?: ToolbarGroupView[]
  /** Where the view's choices are saved, so each view keeps its own. */
  storageKey?: string
  /** The groups and row limit shown before the user picks any. The Edit View's by default. */
  defaults?: ToolbarPrefs
  /** A button drawn first on the first row whichever groups show, as the view switch is in Cool Edit. */
  lead?: HTMLElement
}

export class Toolbars {
  #container: HTMLElement
  #model: ToolbarGroupView[]
  #key: string
  #prefs: ToolbarPrefs
  #popup: HTMLElement | null = null
  #changed: () => void
  #local: Record<number, () => void>
  #lead: HTMLElement | null

  /**
   * `changed` runs after the pop-up redraws the toolbars, so the caller can refresh button states.
   * `local` holds the commands the page handles itself, keyed by Cool Edit command id.
   */
  constructor(
    container: HTMLElement,
    changed: () => void,
    local: Record<number, () => void> = {},
    view: ToolbarsView = {},
  ) {
    this.#container = container
    this.#model = pruneToolbars(view.model ?? buildToolbarModel(), new Set(Object.keys(local).map(Number)))
    this.#key = view.storageKey ?? STORAGE_KEY
    this.#prefs = loadPrefs(this.#key, view.defaults)
    this.#changed = changed
    this.#local = local
    this.#lead = view.lead ?? null
    document.addEventListener('mousedown', (e) => {
      if (this.#popup && !this.#popup.contains(e.target as Node)) this.closePopup()
    })
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closePopup()
    })
  }

  render(): void {
    this.#container.replaceChildren()
    const rows = splitRows(visibleGroups(this.#model, this.#prefs), this.#prefs.rows)
    if (this.#lead && rows.length === 0) rows.push([])
    rows.forEach((row, i) => {
      const el = document.createElement('div')
      el.className = 'tb-row'
      if (i === 0 && this.#lead) el.append(this.#lead)
      for (const group of row) el.append(renderGroup(group, this.#local))
      this.#container.append(el)
    })
    this.#container.hidden = this.#container.childElementCount === 0 || !this.#shown
  }

  #shown = true

  /** Shows or hides the toolbars, as the view they belong to comes and goes. */
  setShown(on: boolean): void {
    this.#shown = on
    if (!on) this.closePopup()
    this.render()
  }

  get isPopupOpen(): boolean {
    return this.#popup !== null
  }

  closePopup(): void {
    this.#popup?.remove()
    this.#popup = null
  }

  /** Shows the View > Toolbars pop-up: a check box per group and the row limit. */
  openPopup(): void {
    this.closePopup()
    const popup = document.createElement('div')
    popup.className = 'menu-pop tb-popup'
    popup.setAttribute('role', 'dialog')
    popup.setAttribute('aria-label', 'Toolbars')
    this.#fill(popup)
    this.#popup = popup
    const box = this.#container.getBoundingClientRect()
    popup.style.top = `${box.top}px`
    popup.style.left = `${box.left + 4}px`
    this.#container.parentElement?.insertBefore(popup, this.#container)
    popup.querySelector<HTMLInputElement>('input')?.focus()
  }

  #update(prefs: ToolbarPrefs, popup: HTMLElement) {
    this.#prefs = prefs
    savePrefs(this.#key, prefs)
    this.render()
    this.#fill(popup)
    this.#changed()
  }

  #fill(popup: HTMLElement) {
    const focused = document.activeElement
    const refocus = focused instanceof HTMLInputElement && popup.contains(focused) ? focused.dataset.key : null
    popup.replaceChildren()
    for (const group of this.#model) {
      popup.append(
        this.#option('checkbox', group.name, group.name, !this.#prefs.hidden.includes(group.name), () =>
          this.#update(toggleToolbarGroup(this.#prefs, group.name), popup),
        ),
      )
    }
    popup.append(document.createElement('hr'))
    for (const rows of [1, 2, 3]) {
      popup.append(
        this.#option('radio', `rows-${rows}`, `${rows} Row Limit`, this.#prefs.rows === rows, () =>
          this.#update(setToolbarRows(this.#prefs, rows), popup),
        ),
      )
    }
    if (refocus) popup.querySelector<HTMLInputElement>(`input[data-key="${CSS.escape(refocus)}"]`)?.focus()
  }

  #option(type: 'checkbox' | 'radio', key: string, text: string, checked: boolean, onChange: () => void): HTMLElement {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = type
    input.checked = checked
    input.dataset.key = key
    input.name = type === 'radio' ? 'tb-rows' : `tb-${key}`
    input.addEventListener('change', onChange)
    label.append(input, document.createTextNode(text))
    return label
  }
}
