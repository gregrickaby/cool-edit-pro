// The right-click pop-up menu shared by the rulers, the time window, and the transport buttons.

export interface ContextMenuItem {
  id: string
  label: string
  enabled: boolean
}

let popup: HTMLElement | null = null
let listening = false

export function closeContextMenu(): void {
  popup?.remove()
  popup = null
}

function listen() {
  if (listening) return
  listening = true
  window.addEventListener('mousedown', (e) => {
    if (popup && !popup.contains(e.target as Node)) closeContextMenu()
  })
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeContextMenu()
  })
  window.addEventListener('blur', closeContextMenu)
}

function show(e: MouseEvent, fill: (pop: HTMLElement) => void): void {
  listen()
  closeContextMenu()
  const pop = document.createElement('div')
  pop.className = 'menu-pop ctx'
  pop.setAttribute('role', 'menu')
  fill(pop)
  document.body.append(pop)
  popup = pop
  const r = pop.getBoundingClientRect()
  pop.style.left = `${Math.max(0, Math.min(e.clientX, window.innerWidth - r.width))}px`
  pop.style.top = `${Math.max(0, Math.min(e.clientY, window.innerHeight - r.height))}px`
}

function menuButton(item: ContextMenuItem, role: string, checked: boolean, pick: (id: string) => void) {
  const b = document.createElement('button')
  b.type = 'button'
  b.setAttribute('role', role)
  b.setAttribute('aria-checked', String(checked))
  b.disabled = !item.enabled
  b.textContent = item.label
  b.addEventListener('click', () => {
    closeContextMenu()
    pick(item.id)
  })
  return b
}

/** Shows a radio menu at the mouse position. `current` is the checked item. */
export function openContextMenu(
  e: MouseEvent,
  items: ContextMenuItem[],
  current: string,
  pick: (id: string) => void,
): void {
  show(e, (pop) => {
    for (const item of items) pop.append(menuButton(item, 'menuitemradio', item.id === current, pick))
  })
}

export interface CheckMenuItem extends ContextMenuItem {
  checked: boolean
  /** Shows as a radio choice instead of a check box. */
  radio?: boolean
}

/** Shows a menu of check items and radio items, with `'-'` for a separator line. */
export function openCheckMenu(e: MouseEvent, items: (CheckMenuItem | '-')[], pick: (id: string) => void): void {
  show(e, (pop) => {
    for (const item of items) {
      if (item === '-') pop.append(document.createElement('hr'))
      else pop.append(menuButton(item, item.radio ? 'menuitemradio' : 'menuitemcheckbox', item.checked, pick))
    }
  })
}
