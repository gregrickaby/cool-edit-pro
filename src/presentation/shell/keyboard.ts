// Keyboard shortcuts: which command a key press runs.

import type { ActionName } from '../../application/actions.ts'

export interface KeyInput {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}

export type Shortcut = ActionName | 'close-menus' | 'clear-selection'

const MOD_KEYS = new Map<string, ActionName>([
  ['n', 'new'],
  ['x', 'cut'],
  ['c', 'copy'],
  ['v', 'paste'],
  ['a', 'select-all'],
  ['y', 'redo'],
  ['l', 'edit-left'],
  ['r', 'edit-right'],
  ['b', 'edit-both'],
])
const PLAIN_KEYS = new Map<string, ActionName>([
  ['delete', 'delete'],
  ['backspace', 'delete'],
  ['=', 'zoom-in'],
  ['+', 'zoom-in'],
  ['-', 'zoom-out'],
  ['0', 'zoom-fit'],
])

/** The command for a key press, or null. Cmd and Ctrl both count as the modifier. */
export function shortcut(e: KeyInput, menuOpen: boolean): Shortcut | null {
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  if (key === 'escape') return menuOpen ? 'close-menus' : 'clear-selection'
  if (key === ' ') return 'play'
  if (key === 'home') return 'go-start'
  if (key === 'end') return 'go-end'
  if (mod && key === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (mod) return MOD_KEYS.get(key) ?? null
  if (key === 'r') return 'rec'
  return PLAIN_KEYS.get(key) ?? null
}

const BUTTON_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image'])

/**
 * Whether keys typed into an element are text for it, so shortcuts must stay out: a select, a text area, or an
 * input of any type that takes typing. `type` is the input's type as the browser reports it, which is "text" for an
 * input with no type attribute.
 */
export function takesTyping(tag: string, type = ''): boolean {
  const t = tag.toLowerCase()
  if (t === 'select' || t === 'textarea') return true
  return t === 'input' && !BUTTON_INPUTS.has(type.toLowerCase())
}
