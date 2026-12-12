// The Organizer's Files tab: the button row, the file list, and the advanced options. Also the window title.

import { errorText } from '../../domain/error-text.ts'
import type { Session } from '../../application/session.ts'
import type { FileMeta } from '../../application/store.ts'
import { organizerIcon } from '../icons.ts'
import type { OrganizerIcon } from '../icons.ts'
import { clickSelection, keepShown } from './file-selection.ts'
import type { FileSelection } from './file-selection.ts'
import { FILE_DRAG_TYPE, FILE_TYPES, SORT_OPTIONS, filterByType, sortFiles } from './organizer-model.ts'
import type { SortKey } from './organizer-model.ts'
import { formatTime } from '../waveform.ts'

export interface FilesPanelOptions {
  session: Session
  tools: HTMLElement
  list: HTMLElement
  title: HTMLElement
  advanced: HTMLElement
  types: HTMLElement
  sort: HTMLSelectElement
  autoPlay: HTMLButtonElement
  fullPaths: HTMLButtonElement
  open: (id: string) => void
  /** Shows a message on the status bar, such as why a rename failed. */
  status: (message: string) => void
  /** Called when a row is clicked while Auto-Play is on, after the file is open. */
  play: () => void
  /** Called after the list or the open file changes. */
  changed: () => void
  /** The session's name while the Multitrack View shows, which the title shows instead of the open file's. */
  sessionName?: () => string | null
}

const SVG_NS = 'http://www.w3.org/2000/svg'

export function createIcon(name: OrganizerIcon, className = 'ico'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', className)
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = organizerIcon(name)
  return svg
}

interface ToolButton {
  icon: OrganizerIcon
  tip: string
  /** The app action it runs, or null when it does nothing here. */
  action: string | null
  toggle?: boolean
}

// Cool Edit's order. Display In Edit View has no use here: the open file is always on show.
const TOOLS: ToolButton[] = [
  { icon: 'open', tip: 'Open File', action: 'import' },
  { icon: 'close', tip: 'Close File', action: 'close-file' },
  { icon: 'multitrack', tip: 'Insert Into Multitrack', action: 'insert-multitrack' },
  { icon: 'display', tip: 'Display In Edit View', action: null },
  { icon: 'advanced', tip: 'Advanced Options', action: null, toggle: true },
  { icon: 'help', tip: 'Help', action: null },
]

/** A listbox needs option rows, so the list falls back to a labelled group while it shows only the empty message. */
export function fileListRole(rowCount: number): 'listbox' | 'group' {
  return rowCount ? 'listbox' : 'group'
}

export class FilesPanel {
  #o: FilesPanelOptions
  #sort: SortKey = 'recent'
  #showWave = true
  #autoPlay = false
  #selection: FileSelection = { ids: [], anchor: null }
  /** The ids shown in the list, in order. */
  #shown: string[] = []

  constructor(o: FilesPanelOptions) {
    this.#o = o
    this.#buildTools()
    this.#buildOptions()
  }

  render(): void {
    const { session, list } = this.#o
    this.#showTitle()
    this.#o.changed()
    // Don't rebuild the list under a rename in progress.
    if (list.querySelector('input:focus')) return
    list.replaceChildren()
    const shown = filterByType(sortFiles(session.files, this.#sort), { wave: this.#showWave })
    this.#shown = shown.map((f) => f.id)
    this.#selection = keepShown(this.#shown, this.#selection, session.openId)
    list.setAttribute('role', fileListRole(shown.length))
    if (shown.length) list.setAttribute('aria-multiselectable', 'true')
    else list.removeAttribute('aria-multiselectable')
    if (!shown.length) {
      const p = document.createElement('p')
      p.className = 'muted'
      p.textContent = session.files.length ? 'No files of the chosen types.' : 'No files yet.'
      list.append(p)
      return
    }
    for (const f of shown) list.append(this.#row(f))
    this.#showPicked()
  }

  /** Marks the open row without rebuilding the list, so a double-click still lands on the same row. */
  markOpen(): void {
    const openId = this.#o.session.openId
    // A file opened from elsewhere, such as the Window menu, becomes the selection.
    if (openId !== null && !this.#selection.ids.includes(openId)) this.#selection = { ids: [openId], anchor: openId }
    this.#markRows()
    this.#showTitle()
    this.#o.changed()
  }

  /** The files selected in the list, in list order. Close File closes these. */
  selectedIds(): string[] {
    return [...this.#selection.ids]
  }

  /** The selection colour shows whenever the selection is more than the open file, which `.open` already marks. */
  #showPicked() {
    const { ids } = this.#selection
    this.#o.list.classList.toggle('picked', ids.length > 1 || (ids.length === 1 && ids[0] !== this.#o.session.openId))
  }

  #markRows() {
    this.#showPicked()
    for (const el of this.#o.list.querySelectorAll<HTMLElement>('.file')) {
      const id = el.dataset.id ?? ''
      el.classList.toggle('open', id === this.#o.session.openId)
      const on = this.#selection.ids.includes(id)
      el.classList.toggle('selected', on)
      el.setAttribute('aria-selected', String(on))
    }
  }

  /** Whether clicking a file name plays it. */
  get autoPlay(): boolean {
    return this.#autoPlay
  }

  #row(f: FileMeta): HTMLElement {
    const el = document.createElement('div')
    const open = f.id === this.#o.session.openId
    const selected = this.#selection.ids.includes(f.id)
    el.className = 'file' + (open ? ' open' : '') + (selected ? ' selected' : '')
    el.dataset.id = f.id
    el.setAttribute('role', 'option')
    el.setAttribute('aria-selected', String(selected))
    el.title = `${formatTime(f.seconds)} · ${new Date(f.created).toLocaleString()}`
    const label = document.createElement('span')
    label.className = 'name'
    label.textContent = f.name
    label.title = 'Double-click to rename'
    label.ondblclick = () => this.#startRename(f, label)
    // Shift-click would select the page's text too.
    el.onmousedown = (e) => {
      if (e.shiftKey) e.preventDefault()
    }
    el.onclick = (e) => {
      const keys = { shift: e.shiftKey, toggle: e.metaKey || e.ctrlKey }
      this.#selection = clickSelection(this.#shown, this.#selection, f.id, keys)
      this.#markRows()
      // Shift and Cmd or Ctrl only change the selection; a plain click opens the file, as before.
      if (keys.shift || keys.toggle) return
      if (f.id !== this.#o.session.openId) this.#o.open(f.id)
      if (this.#autoPlay) this.#o.play()
    }
    // Dragging a row onto the Multitrack View inserts the file there.
    el.draggable = true
    el.ondragstart = (e) => {
      if (!e.dataTransfer) return
      e.dataTransfer.setData(FILE_DRAG_TYPE, f.id)
      e.dataTransfer.effectAllowed = 'copy'
    }
    el.append(createIcon('wavefile', 'ico file-ico'), label)
    return el
  }

  #buildTools() {
    this.#o.tools.replaceChildren(
      ...TOOLS.map((t) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'ico-btn'
        b.title = t.tip
        b.setAttribute('aria-label', t.tip)
        b.append(createIcon(t.icon))
        if (t.toggle) {
          b.setAttribute('aria-pressed', 'true')
          b.addEventListener('click', () => {
            const on = b.getAttribute('aria-pressed') !== 'true'
            b.setAttribute('aria-pressed', String(on))
            this.#o.advanced.hidden = !on
          })
        } else if (t.action) b.dataset.act = t.action
        else b.disabled = true
        return b
      }),
    )
  }

  #buildOptions() {
    const { types, sort, autoPlay, fullPaths } = this.#o
    for (const t of FILE_TYPES) {
      const label = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.name = `file-type-${t.key}`
      box.checked = t.key === 'wave'
      box.disabled = !t.enabled
      if (t.key === 'wave')
        box.addEventListener('change', () => {
          this.#showWave = box.checked
          this.render()
        })
      label.append(box, createIcon('wavefile', 'ico type-ico'), t.label)
      types.append(label)
    }
    for (const s of SORT_OPTIONS) {
      const o = document.createElement('option')
      o.value = s.key
      o.textContent = s.label
      o.disabled = !s.enabled
      sort.append(o)
    }
    sort.value = this.#sort
    sort.addEventListener('change', () => {
      this.#sort = sort.value as SortKey
      this.render()
    })
    autoPlay.addEventListener('click', () => {
      this.#autoPlay = autoPlay.getAttribute('aria-pressed') !== 'true'
      autoPlay.setAttribute('aria-pressed', String(this.#autoPlay))
    })
    // Browser storage has no paths to show.
    fullPaths.disabled = true
  }

  /** Sets the window title: the session's name in the Multitrack View, else the open file's. */
  showTitle(): void {
    this.#showTitle()
  }

  #showTitle() {
    const name = this.#o.sessionName?.() ?? this.#o.session.openFile?.name
    const title = this.#o.title
    title.textContent = name ? `${name} - Cool Edit Pro` : 'Cool Edit Pro'
    document.title = title.textContent
  }

  #startRename(f: FileMeta, label: HTMLElement) {
    const input = document.createElement('input')
    input.type = 'text'
    input.name = 'file-name'
    input.autocomplete = 'off'
    input.value = f.name
    let done = false
    const finish = async (save: boolean) => {
      if (done) return
      done = true
      // The list doesn't redraw under a focused box, so drop focus first.
      input.blur()
      const value = input.value.trim()
      if (!save || !value || value === f.name) return this.render()
      try {
        await this.#o.session.rename(f.id, value)
      } catch (e) {
        this.#o.status(`The file could not be renamed: ${errorText(e)}`)
        this.render()
      }
    }
    input.onclick = (e) => e.stopPropagation()
    input.ondblclick = (e) => e.stopPropagation()
    input.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') void finish(true)
      else if (e.key === 'Escape') void finish(false)
    }
    input.onblur = () => void finish(true)
    label.replaceWith(input)
    input.focus()
    input.select()
  }
}
