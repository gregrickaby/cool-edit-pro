// Renders a Cool Edit dialog template as a Win98-style modal dialog.

import { dialogs } from './cool-edit-ui.ts'
import type { DialogTemplate } from './cool-edit-ui.ts'
import { DIALOG_TEMPLATES } from './dialog-templates.ts'
import { cascadeOffset, defaultButtonId, dragPosition, layoutDialog, tabPagePlacement } from './dialog-layout.ts'
import type { ControlKind, ControlLayout, Rect } from './dialog-layout.ts'
import { popOut, popOutAvailable } from './pop-out.ts'
import type { FrameHost, PopOut, PopOutHost } from './pop-out.ts'
import { createPopOutSlot } from './pop-out-model.ts'
import { clampBodySize, dragBodySize, popOutBodySize } from './dialog-resize-model.ts'
import type { BodySize } from './dialog-resize-model.ts'

/** One tab of the dialog's tab control. */
export interface TabSpec {
  /** The tab label. Templates don't hold tab labels, so the caller passes them. */
  label: string
  /** A page template: its controls belong to this tab. Controls the frame already has (same id) are reused. */
  page?: string | DialogTemplate
  /** Extra frame control ids that belong to this tab. */
  ids?: number[]
}

export type CloseReason = 'cancel' | 'close'

export interface DialogOptions {
  /** Labels and pages for the first tab control. */
  tabs?: TabSpec[]
  /** Control ids that start disabled, such as OK (1) and Preview (3). */
  disabled?: number[]
  /** Push buttons that start disabled, by caption with the ampersand left out: "OK", "Preview". */
  disabledCaptions?: string[]
  /** Runs once, when the dialog closes for any reason. */
  onClose?: (reason: CloseReason) => void
  /** Where the dialog goes. Defaults to `document.body`. */
  parent?: HTMLElement
  /** A tool window: the page under it stays usable, and its keys work only while focus is inside it. */
  modeless?: boolean
  /** Where Document Picture-in-Picture comes from. Defaults to `window`. A modeless window gets a Pop Out button only where it exists. */
  popOutHost?: PopOutHost
  /**
   * The dialog can be resized, by a grip on its bottom right corner, and fills a window it is popped out to.
   * The body keeps at least this size. The caller moves its controls in `onResize`, with `setRect`.
   */
  resizable?: { minWidth: number; minHeight: number }
}

export type DialogValue = string | number | boolean

export interface DialogHandle {
  /** The overlay that holds the dialog. */
  root: HTMLElement
  /** The area the controls sit in, for a window that adds controls of its own. */
  readonly body: HTMLElement
  /** The body's size in pixels. Changes only for a resizable dialog. */
  readonly size: BodySize
  /** Moves and sizes a control, and its canvas if it has one. Combo boxes keep their closed height. */
  setRect(id: number, rect: { x: number; y: number; w: number; h: number }): void
  /** Runs `fn` with the body's new size when a resizable dialog changes size. Returns a function that removes it. */
  onResize(fn: (size: BodySize) => void): () => void
  /** Sets the body's size, held to the minimum. Does nothing unless the dialog is resizable. */
  resizeTo(width: number, height: number): void
  /** The element that carries a control's value: the input, select, button, or canvas. Null if there's no such id. */
  control(id: number): HTMLElement | null
  /** Edits and combo boxes give their text, check boxes and radio buttons a boolean, scroll bars and sliders a number. */
  value(id: number): DialogValue
  /** Sets a value. A combo box takes an option's text or its index. */
  setValue(id: number, value: DialogValue): void
  /** Sets the first and last position of a scroll bar or slider. They start at 0 and 100. */
  setRange(id: number, min: number, max: number): void
  /** Fills a combo box or list box, and selects `selected` if given. */
  setOptions(id: number, labels: readonly string[], selected?: number): void
  setEnabled(id: number, enabled: boolean): void
  /** Sets the caption of a push button or a static text, with no mnemonic. */
  setText(id: number, text: string): void
  /** Shows or hides a control. Showing also reveals a control that the template hides. */
  setVisible(id: number, visible: boolean): void
  /** Shows or hides the controls that have no id (65535): all of a `kind`, or only those with this text. */
  setUnnamedVisible(match: { kind: ControlKind; text?: string }, visible: boolean): void
  /** Runs `fn` when a push button is clicked or a control's value changes. Returns a function that removes it. */
  onCommand(id: number, fn: (value: DialogValue) => void): () => void
  /** The index of the shown tab, or -1 when the dialog has no tabs. */
  readonly tab: number
  selectTab(index: number): void
  /** Runs `fn` with the new index whenever the shown tab changes, by the user or by `selectTab`. Returns a function that removes it. */
  onTabChange(fn: (index: number) => void): () => void
  /** Runs `fn` with the reason when the dialog closes. Returns a function that removes it. */
  onClose(fn: (reason: CloseReason) => void): () => void
  readonly closed: boolean
  /** The window the dialog is in now: the page's, or the Picture-in-Picture window while popped out. Use its frame clock and pixel ratio. */
  readonly view: FrameHost
  close(reason?: CloseReason): void
  /** Turns on the Help push buttons and runs `fn` when one is clicked. */
  onHelp(fn: () => void): void
}

const CANCEL_ID = 2

/** A push button's caption without its mnemonic ampersand. */
export function buttonCaption(text: string): string {
  return text.replaceAll('&', '').trim()
}

/** Cancel (id 2 or that caption) and Close (that caption) end the dialog. Other buttons, OK included, only run their commands. */
export function closeReasonOf(id: number, text: string): CloseReason | null {
  const caption = buttonCaption(text).toLowerCase()
  if (caption === 'close') return 'close'
  if (caption === 'cancel' || id === CANCEL_ID) return 'cancel'
  return null
}
const UNNAMED_IDS = new Set([0xffff, -1])
const COMBO_HEIGHT_PX = 21
const FOCUSABLE = 'button, input, select, textarea, [tabindex]'

let counter = 0

function position(el: HTMLElement, r: Rect, offset = { x: 0, y: 0 }): void {
  el.style.left = `${r.x + offset.x}px`
  el.style.top = `${r.y + offset.y}px`
  el.style.width = `${r.w}px`
  el.style.height = `${r.h}px`
}

function labelNodes(c: ControlLayout): Node[] {
  if (c.mnemonic === null) return [document.createTextNode(c.text)]
  const u = document.createElement('u')
  u.textContent = c.text[c.mnemonic]
  return [
    document.createTextNode(c.text.slice(0, c.mnemonic)),
    u,
    document.createTextNode(c.text.slice(c.mnemonic + 1)),
  ]
}

interface Built {
  host: HTMLElement
  /** The element that carries the value. */
  main: HTMLElement
  /** Elements to disable together. */
  inputs: HTMLElement[]
}

function build(c: ControlLayout, group: string): Built {
  const host = document.createElement('div')
  host.className = `dlg-ctl dlg-${c.kind}`
  host.dataset.id = String(c.id)
  host.hidden = !c.visible
  const rect = c.rect
  switch (c.kind) {
    case 'text': {
      host.append(...labelNodes(c))
      host.style.textAlign = c.align
      if (c.sunken) host.classList.add('sunken')
      if (rect.h < 20) host.classList.add('nowrap')
      position(host, rect)
      return { host, main: host, inputs: [] }
    }
    case 'frame': {
      const canvas = document.createElement('canvas')
      canvas.width = rect.w
      canvas.height = rect.h
      canvas.dataset.id = String(c.id)
      canvas.setAttribute('aria-hidden', 'true')
      host.classList.add(c.sunken ? 'sunken' : 'plain')
      host.append(canvas)
      position(host, rect)
      return { host, main: canvas, inputs: [] }
    }
    case 'etched':
    case 'image':
    case 'unknown': {
      host.setAttribute('aria-hidden', 'true')
      position(host, rect)
      return { host, main: host, inputs: [] }
    }
    case 'group': {
      host.setAttribute('role', 'group')
      host.setAttribute('aria-label', c.text)
      const label = document.createElement('span')
      label.className = 'dlg-group-label'
      label.append(...labelNodes(c))
      host.append(label)
      position(host, rect)
      return { host, main: host, inputs: [] }
    }
    case 'push': {
      const b = document.createElement('button')
      b.type = 'button'
      b.append(...labelNodes(c))
      b.className = 'dlg-button'
      if (c.defaultButton) b.classList.add('default')
      if (c.multiline) b.classList.add('multi')
      b.dataset.id = String(c.id)
      host.append(b)
      position(host, rect)
      return { host, main: b, inputs: [b] }
    }
    case 'check':
    case 'radio': {
      const input = document.createElement('input')
      input.type = c.kind === 'check' ? 'checkbox' : 'radio'
      if (c.kind === 'radio') input.name = group
      input.dataset.id = String(c.id)
      const label = document.createElement('label')
      label.className = c.leftText ? 'dlg-choice left' : 'dlg-choice'
      if (c.multiline) label.classList.add('multi')
      const text = document.createElement('span')
      text.append(...labelNodes(c))
      label.append(input, text)
      host.append(label)
      position(host, rect)
      return { host, main: input, inputs: [input] }
    }
    case 'edit': {
      const input = c.multiline ? document.createElement('textarea') : document.createElement('input')
      if (input instanceof HTMLInputElement) {
        input.type = c.password ? 'password' : 'text'
        if (c.number) input.inputMode = 'decimal'
      }
      input.readOnly = c.readOnly
      input.style.textAlign = c.align
      input.dataset.id = String(c.id)
      input.spellcheck = false
      input.value = c.text
      host.append(input)
      position(host, rect)
      return { host, main: input, inputs: [input] }
    }
    case 'combo': {
      const h = Math.min(rect.h, COMBO_HEIGHT_PX)
      position(host, { ...rect, h })
      if (c.dropList) {
        const select = document.createElement('select')
        select.dataset.id = String(c.id)
        host.append(select)
        return { host, main: select, inputs: [select] }
      }
      const input = document.createElement('input')
      input.type = 'text'
      input.dataset.id = String(c.id)
      input.setAttribute('list', `${group}-list-${c.id}`)
      const list = document.createElement('datalist')
      list.id = `${group}-list-${c.id}`
      host.append(input, list)
      return { host, main: input, inputs: [input] }
    }
    case 'list': {
      const select = document.createElement('select')
      select.size = Math.max(2, Math.floor(rect.h / 13))
      select.dataset.id = String(c.id)
      host.append(select)
      position(host, rect)
      return { host, main: select, inputs: [select] }
    }
    case 'scroll':
    case 'track': {
      const input = document.createElement('input')
      input.type = 'range'
      input.min = '0'
      input.max = '100'
      input.value = '0'
      input.dataset.id = String(c.id)
      if (c.vertical) host.classList.add('vertical')
      host.append(input)
      position(host, rect)
      return { host, main: input, inputs: [input] }
    }
    case 'tab': {
      position(host, rect)
      return { host, main: host, inputs: [] }
    }
  }
}

function read(el: HTMLElement): DialogValue {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked
    if (el.type === 'range') return Number(el.value)
    return el.value
  }
  if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return el.value
  if (el.getAttribute('aria-pressed') !== null) return el.getAttribute('aria-pressed') === 'true'
  return ''
}

function setEnabledEls(inputs: HTMLElement[], host: HTMLElement, enabled: boolean) {
  for (const el of inputs) {
    if ('disabled' in el) (el as HTMLButtonElement).disabled = !enabled
  }
  host.classList.toggle('disabled', !enabled)
}

/** Open modeless windows, oldest first. */
const openModeless = new Set<HTMLElement>()
/** Open modal windows, oldest first. Only the last one takes keys. */
const openModal: HTMLElement[] = []
/** The browser allows one Picture-in-Picture window, so one dialog at a time is popped out. */
const popOutSlot = createPopOutSlot()

function screenRect(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, width: r.width, height: r.height }
}

/** Opens a template as a modal dialog. A string is a key into the generated `dialogs`, such as "normal/500". */
export function openDialog(source: string | DialogTemplate, options: DialogOptions = {}): DialogHandle {
  const template = typeof source === 'string' ? (dialogs[source] ?? DIALOG_TEMPLATES[source]) : source
  if (!template) throw new Error(`There is no dialog named "${String(source)}".`)
  const layout = layoutDialog(template)
  const uid = `dlg${counter++}`
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null

  const overlay = document.createElement('div')
  overlay.className = options.modeless ? 'dlg-overlay modeless' : 'dlg-overlay'
  const win = document.createElement('div')
  win.className = 'dlg'
  win.setAttribute('role', 'dialog')
  if (!options.modeless) win.setAttribute('aria-modal', 'true')
  win.setAttribute('aria-labelledby', `${uid}-title`)
  win.tabIndex = -1
  const titleBar = document.createElement('div')
  titleBar.className = 'dlg-title'
  const title = document.createElement('span')
  title.id = `${uid}-title`
  title.textContent = template.caption
  const closeBox = document.createElement('button')
  closeBox.type = 'button'
  closeBox.className = 'dlg-close'
  closeBox.setAttribute('aria-label', 'Close')
  closeBox.textContent = '×'
  const popHost = options.popOutHost ?? (window as PopOutHost)
  const popButton = document.createElement('button')
  popButton.type = 'button'
  popButton.className = 'dlg-popout'
  popButton.setAttribute('aria-label', 'Pop Out')
  popButton.title = 'Pop Out'
  if (options.modeless && popOutAvailable(popHost)) titleBar.append(title, popButton, closeBox)
  else titleBar.append(title, closeBox)
  const body = document.createElement('div')
  body.className = 'dlg-body'
  body.style.width = `${layout.width}px`
  body.style.height = `${layout.height}px`
  body.style.fontSize = `${layout.font.px}px`
  win.append(titleBar, body)
  overlay.append(win)
  const minBody: BodySize = options.resizable
    ? { width: options.resizable.minWidth, height: options.resizable.minHeight }
    : { width: layout.width, height: layout.height }
  let bodySize: BodySize = { width: layout.width, height: layout.height }
  const resizeListeners = new Set<(size: BodySize) => void>()
  const grip = document.createElement('div')
  grip.className = 'dlg-grip'
  grip.setAttribute('aria-hidden', 'true')
  if (options.resizable) win.append(grip)

  const hosts = new Map<number, HTMLElement[]>()

  const helpIds = new Set<number>()
  const mains = new Map<number, HTMLElement>()
  const inputsById = new Map<number, HTMLElement[]>()
  const listeners = new Map<number, Set<(value: DialogValue) => void>>()
  const ownVisible = new Map<HTMLElement, boolean>()
  const unnamed: { host: HTMLElement; kind: ControlKind; text: string }[] = []
  const tabListeners = new Set<(index: number) => void>()
  const closeListeners = new Set<(reason: CloseReason) => void>()
  const owners = new Map<HTMLElement, Set<number>>()
  let activeTab = -1
  let isClosed = false
  let pip: PopOut | null = null
  let popBusy = false
  let offsetX = 0
  let offsetY = 0
  /** The document the dialog is in, for the focus check. */
  let hostDoc: Document = document

  const applyVisibility = () => {
    for (const [host, own] of ownVisible) {
      const pages = owners.get(host)
      const onPage = !pages || pages.has(activeTab)
      host.hidden = !(own && onPage)
    }
  }

  const register = (c: ControlLayout, group: string, offset: { x: number; y: number }, page: number | null) => {
    const built = build(c, group)
    // A name on each field lets the browser tell them apart, with autofill off; radio buttons keep their group's name.
    for (const el of built.inputs) {
      const field =
        el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement
      if (field && !el.name) {
        el.name = `${uid}-${c.id}`
        if (!(el instanceof HTMLSelectElement)) el.autocomplete = 'off'
      }
    }
    if (offset.x || offset.y) {
      built.host.style.left = `${c.rect.x + offset.x}px`
      built.host.style.top = `${c.rect.y + offset.y}px`
    }
    body.append(built.host)
    ownVisible.set(built.host, c.visible)
    if (page !== null) owners.set(built.host, new Set([page]))
    if (UNNAMED_IDS.has(c.id)) unnamed.push({ host: built.host, kind: c.kind, text: c.text })
    else {
      hosts.set(c.id, [...(hosts.get(c.id) ?? []), built.host])
      if (!mains.has(c.id)) mains.set(c.id, built.main)
      inputsById.set(c.id, [...(inputsById.get(c.id) ?? []), ...built.inputs])
    }
    const captionOff = c.kind === 'push' && options.disabledCaptions?.includes(buttonCaption(c.text))
    if (c.kind === 'push' && buttonCaption(c.text) === 'Help') helpIds.add(c.id)
    if (c.disabled || options.disabled?.includes(c.id) || captionOff) setEnabledEls(built.inputs, built.host, false)
    wire(c, built)
    return built
  }

  const dispatch = (id: number, value: DialogValue) => {
    for (const fn of listeners.get(id) ?? []) fn(value)
  }

  function wire(c: ControlLayout, built: Built) {
    const { main } = built
    if (c.kind === 'push') {
      main.addEventListener('click', () => {
        dispatch(c.id, true)
        const reason = closeReasonOf(c.id, c.text)
        if (reason) close(reason)
      })
    } else if (['check', 'radio', 'edit', 'combo', 'list', 'scroll', 'track'].includes(c.kind)) {
      const event =
        c.kind === 'edit' || c.kind === 'combo' || c.kind === 'scroll' || c.kind === 'track' ? 'input' : 'change'
      main.addEventListener(event, () => dispatch(c.id, read(main)))
      if (event === 'input') main.addEventListener('change', () => dispatch(c.id, read(main)))
    }
  }

  // Group names: a radio button joins the group that the latest WS_GROUP control started.
  let groupIndex = 0
  const groupOf = layout.controls.map((c) => {
    if (c.groupStart) groupIndex++
    return `${uid}-g${groupIndex}`
  })

  const tabIndexById = layout.controls.findIndex((c) => c.kind === 'tab')
  const tabControl = tabIndexById >= 0 ? layout.controls[tabIndexById] : null
  const pageIds: Set<number>[] = []
  const pageSpecs = tabControl ? (options.tabs ?? []) : []
  const pageTemplates = pageSpecs.map((t) => {
    if (!t.page) return null
    const found = typeof t.page === 'string' ? dialogs[t.page] : t.page
    if (!found) throw new Error(`There is no dialog named "${String(t.page)}".`)
    return found
  })
  pageSpecs.forEach((spec, i) => {
    const ids = new Set(spec.ids ?? [])
    for (const pc of pageTemplates[i]?.controls ?? []) if (!UNNAMED_IDS.has(pc[1])) ids.add(pc[1])
    pageIds.push(ids)
  })
  const frameIds = new Set(layout.controls.map((c) => c.id))

  layout.controls.forEach((c, i) => {
    if (c.kind === 'tab') return
    const pages = pageIds.flatMap((ids, p) => (ids.has(c.id) && !UNNAMED_IDS.has(c.id) ? [p] : []))
    const built = register(c, groupOf[i], { x: 0, y: 0 }, null)
    if (pages.length) owners.set(built.host, new Set(pages))
  })

  // Tab strip, drawn where the tab control sits and above the controls under it.
  const tabButtons: HTMLButtonElement[] = []
  if (tabControl) {
    const strip = document.createElement('div')
    strip.className = tabControl.tabsBottom ? 'dlg-tabs bottom' : 'dlg-tabs'
    position(strip, tabControl.rect)
    strip.dataset.id = String(tabControl.id)
    const panel = document.createElement('div')
    panel.className = 'dlg-tab-panel'
    const list = document.createElement('div')
    list.setAttribute('role', 'tablist')
    list.className = 'dlg-tablist'
    pageSpecs.forEach((spec, i) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.id = `${uid}-tab${i}`
      b.textContent = spec.label
      b.addEventListener('click', () => selectTab(i))
      b.addEventListener('keydown', (e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const next = (i + step + pageSpecs.length) % pageSpecs.length
        selectTab(next)
        tabButtons[next].focus()
      })
      tabButtons.push(b)
      list.append(b)
    })
    strip.append(panel, list)
    // The strip goes behind the page controls.
    body.prepend(strip)
    pageSpecs.forEach((_spec, i) => {
      const tpl = pageTemplates[i]
      if (!tpl) return
      const sub = layoutDialog(tpl)
      const offset = tabPagePlacement(tabControl, tpl)
      let pageGroup = 0
      sub.controls.forEach((pc) => {
        if (pc.groupStart) pageGroup++
        if (!UNNAMED_IDS.has(pc.id) && frameIds.has(pc.id)) return
        register(pc, `${uid}-p${i}-g${pageGroup}`, offset, i)
      })
    })
    if (pageSpecs.length) selectTab(0)
  }

  function selectTab(index: number) {
    if (index < 0 || index >= pageSpecs.length) return
    const changed = index !== activeTab
    activeTab = index
    tabButtons.forEach((b, i) => {
      b.setAttribute('aria-selected', String(i === index))
      b.tabIndex = i === index ? 0 : -1
      b.classList.toggle('selected', i === index)
    })
    applyVisibility()
    if (changed) for (const fn of tabListeners) fn(index)
  }

  applyVisibility()

  // ---------- Behavior ----------

  function close(reason: CloseReason = 'close') {
    if (isClosed) return
    isClosed = true
    popIn()
    overlay.remove()
    openModeless.delete(win)
    if (openModal.includes(win)) openModal.splice(openModal.indexOf(win), 1)
    document.removeEventListener('keydown', onKey, true)
    if (opener?.isConnected) opener.focus()
    options.onClose?.(reason)
    for (const fn of closeListeners) fn(reason)
  }

  const focusables = () =>
    [...win.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) =>
        !('disabled' in el && (el as HTMLButtonElement).disabled) &&
        el.tabIndex >= 0 &&
        !el.closest('[hidden]') &&
        el.getClientRects().length > 0,
    )

  const defaultId = defaultButtonId(layout)

  function onKey(e: KeyboardEvent) {
    if (!overlay.isConnected) return
    if (options.modeless && hostDoc.activeElement?.closest('.dlg') !== win) return
    if (!options.modeless && openModal.findLast((w) => w.isConnected) !== win) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close('cancel')
    } else if (e.key === 'Enter') {
      const t = e.target
      if (t instanceof HTMLTextAreaElement || t instanceof HTMLButtonElement) return
      const btn = defaultId === null ? null : (mains.get(defaultId) as HTMLButtonElement | undefined)
      if (btn && !btn.disabled) {
        e.preventDefault()
        btn.click()
      }
    } else if (e.key === 'Tab' && !options.modeless) {
      const items = focusables()
      if (!items.length) {
        e.preventDefault()
        win.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = hostDoc.activeElement
      if (!win.contains(active)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && (active === first || active === win)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  document.addEventListener('keydown', onKey, true)

  closeBox.addEventListener('click', () => close('cancel'))
  // A press on the dimmed area doesn't pass through to the page under the dialog.
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) e.preventDefault()
  })

  function resizeTo(width: number, height: number) {
    if (!options.resizable) return
    const next = clampBodySize({ width, height }, minBody)
    if (next.width === bodySize.width && next.height === bodySize.height) return
    bodySize = next
    // The overlay centers the window, so a new size would move it: keep its top-left corner where it was.
    const before = pip ? null : win.getBoundingClientRect()
    body.style.width = `${next.width}px`
    body.style.height = `${next.height}px`
    if (before) {
      const after = win.getBoundingClientRect()
      offsetX += before.left - after.left
      offsetY += before.top - after.top
      win.style.transform = `translate(${offsetX}px, ${offsetY}px)`
    }
    for (const fn of resizeListeners) fn(next)
  }

  // The Picture-in-Picture window is the dialog's frame: the body fills what the frame leaves.
  let chrome: BodySize = { width: 0, height: 0 }
  const fillPopOut = () => {
    const w = pip?.window
    if (!w || typeof w.innerWidth !== 'number' || typeof w.innerHeight !== 'number') return
    const next = popOutBodySize({ width: w.innerWidth, height: w.innerHeight }, chrome, minBody)
    resizeTo(next.width, next.height)
  }

  let gripDrag: { px: number; py: number; start: BodySize } | null = null
  grip.addEventListener('pointerdown', (e) => {
    gripDrag = { px: e.clientX, py: e.clientY, start: bodySize }
    grip.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  grip.addEventListener('pointermove', (e) => {
    if (!gripDrag) return
    const to = dragBodySize(gripDrag.start, e.clientX - gripDrag.px, e.clientY - gripDrag.py, minBody)
    resizeTo(to.width, to.height)
  })
  const endGrip = () => {
    gripDrag = null
  }
  grip.addEventListener('pointerup', endGrip)
  grip.addEventListener('pointercancel', endGrip)

  // Moves the dialog back into its overlay and closes the Picture-in-Picture window.
  function popIn() {
    const p = pip
    if (!p) return
    pip = null
    p.window.removeEventListener('resize', fillPopOut)
    grip.hidden = false
    popOutSlot.drop(popIn)
    p.window.document.removeEventListener('keydown', onKey, true)
    hostDoc = document
    overlay.append(win)
    win.style.transform = `translate(${offsetX}px, ${offsetY}px)`
    popButton.classList.remove('in')
    popButton.setAttribute('aria-label', 'Pop Out')
    popButton.title = 'Pop Out'
    p.close()
    if (!isClosed) win.focus()
  }

  async function popOutNow() {
    if (popBusy || isClosed || pip) return
    popBusy = true
    try {
      popOutSlot.release()
      const p = await popOut(popHost, document, win, template.caption, popIn)
      if (!p) return
      if (isClosed) {
        p.close()
        return
      }
      pip = p
      chrome = {
        width: Math.max(0, win.offsetWidth - bodySize.width),
        height: Math.max(0, win.offsetHeight - bodySize.height),
      }
      if (options.resizable) {
        grip.hidden = true
        p.window.addEventListener('resize', fillPopOut)
      }
      hostDoc = p.window.document
      win.style.transform = ''
      hostDoc.addEventListener('keydown', onKey, true)
      popOutSlot.hold(popIn)
      popButton.classList.add('in')
      popButton.setAttribute('aria-label', 'Pop In')
      popButton.title = 'Pop In'
      win.focus()
    } catch {
      // The browser refused the window, so the dialog stays where it is.
    } finally {
      popBusy = false
    }
  }
  popButton.addEventListener('click', () => {
    if (pip) popIn()
    else void popOutNow()
  })

  let drag: { px: number; py: number; dx: number; dy: number } | null = null
  titleBar.addEventListener('pointerdown', (e) => {
    if (e.target === closeBox || e.target === popButton || pip) return
    drag = { px: e.clientX, py: e.clientY, dx: offsetX, dy: offsetY }
    titleBar.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  titleBar.addEventListener('pointermove', (e) => {
    if (!drag) return
    const r = win.getBoundingClientRect()
    const nx = drag.dx + e.clientX - drag.px
    const ny = drag.dy + e.clientY - drag.py
    const moveX = nx - offsetX
    const moveY = ny - offsetY
    const to = dragPosition(
      { x: r.left, y: r.top, width: r.width, height: r.height },
      { x: moveX, y: moveY },
      { width: window.innerWidth, height: window.innerHeight },
    )
    offsetX += to.x - r.left
    offsetY += to.y - r.top
    win.style.transform = `translate(${offsetX}px, ${offsetY}px)`
  })
  const endDrag = () => {
    drag = null
  }
  titleBar.addEventListener('pointerup', endDrag)
  titleBar.addEventListener('pointercancel', endDrag)

  const parent = options.parent ?? document.body
  parent.append(overlay)
  const topmost = options.modeless ? [...openModeless].at(-1) : undefined
  if (options.modeless) openModeless.add(win)
  else openModal.push(win)
  if (topmost) {
    const shift = cascadeOffset(screenRect(win), screenRect(topmost), titleBar.getBoundingClientRect().height, {
      width: window.innerWidth,
      height: window.innerHeight,
    })
    offsetX = shift.x
    offsetY = shift.y
    win.style.transform = `translate(${offsetX}px, ${offsetY}px)`
  }
  const first = focusables().find((el) => el !== closeBox && !el.matches('[role=tab]')) ?? focusables()[0]
  ;(first ?? win).focus()

  const mainOf = (id: number): HTMLElement | null => mains.get(id) ?? null

  const handle: DialogHandle = {
    root: overlay,
    body,
    get size() {
      return bodySize
    },
    setRect(id, rect) {
      for (const host of hosts.get(id) ?? []) {
        host.style.left = `${rect.x}px`
        host.style.top = `${rect.y}px`
        host.style.width = `${rect.w}px`
        host.style.height = `${host.classList.contains('dlg-combo') ? Math.min(rect.h, COMBO_HEIGHT_PX) : rect.h}px`
      }
      const main = mains.get(id)
      if (main instanceof HTMLCanvasElement) {
        main.width = Math.max(1, rect.w)
        main.height = Math.max(1, rect.h)
      }
    },
    onResize(fn) {
      resizeListeners.add(fn)
      return () => resizeListeners.delete(fn)
    },
    resizeTo,
    control: mainOf,
    value(id) {
      const el = mainOf(id)
      return el ? read(el) : ''
    },
    setValue(id, value) {
      const el = mainOf(id)
      if (!el) return
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) el.checked = Boolean(value)
      else if (el instanceof HTMLSelectElement && typeof value === 'number') el.selectedIndex = value
      else if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
        el.value = String(value)
      else if (el.getAttribute('aria-pressed') !== null) el.setAttribute('aria-pressed', String(Boolean(value)))
    },
    setRange(id, min, max) {
      const el = mainOf(id)
      if (el instanceof HTMLInputElement && el.type === 'range') {
        el.min = String(min)
        el.max = String(max)
      }
    },
    setOptions(id, labels, selected) {
      const el = mainOf(id)
      if (el instanceof HTMLSelectElement) {
        el.replaceChildren(...labels.map((l) => new Option(l, l)))
        if (selected !== undefined) el.selectedIndex = selected
      } else if (el instanceof HTMLInputElement && el.list) {
        el.list.replaceChildren(...labels.map((l) => new Option(l, l)))
        if (selected !== undefined && labels[selected] !== undefined) el.value = labels[selected]
      }
    },
    setText(id, text) {
      const el = mainOf(id)
      if (
        el &&
        !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)
      )
        el.textContent = text
    },
    setEnabled(id, enabled) {
      const hs = hosts.get(id) ?? []
      const ins = inputsById.get(id) ?? []
      for (const h of hs) setEnabledEls(ins, h, enabled)
    },
    setVisible(id, visible) {
      for (const h of hosts.get(id) ?? []) ownVisible.set(h, visible)
      applyVisibility()
    },
    setUnnamedVisible(match, visible) {
      for (const u of unnamed) {
        if (u.kind === match.kind && (match.text === undefined || u.text === match.text))
          ownVisible.set(u.host, visible)
      }
      applyVisibility()
    },
    onCommand(id, fn) {
      const set = listeners.get(id) ?? new Set()
      set.add(fn)
      listeners.set(id, set)
      return () => set.delete(fn)
    },
    get tab() {
      return activeTab
    },
    selectTab,
    onTabChange(fn) {
      tabListeners.add(fn)
      return () => tabListeners.delete(fn)
    },
    onClose(fn) {
      closeListeners.add(fn)
      return () => closeListeners.delete(fn)
    },
    get closed() {
      return isClosed
    },
    get view(): FrameHost {
      return pip ? pip.window : window
    },
    close,
    onHelp(fn) {
      for (const id of helpIds) {
        handle.setEnabled(id, true)
        handle.onCommand(id, fn)
      }
    },
  }
  return handle
}
