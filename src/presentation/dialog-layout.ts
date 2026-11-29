// Dialog layout math for Cool Edit's dialog templates: dialog units to pixels and the style bits of each control.
// No DOM here, so it runs in Node tests.

import { dialogs, effects } from './cool-edit-ui.ts'
import type { Control, DialogTemplate, EffectEntry } from './cool-edit-ui.ts'
import { parseLabel } from './shell/menu-model.ts'
import { EFFECT_DIALOG_TEMPLATES } from './dialog-templates.ts'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Point {
  x: number
  y: number
}

export type ControlKind =
  | 'text'
  | 'frame'
  | 'etched'
  | 'image'
  | 'edit'
  | 'push'
  | 'check'
  | 'radio'
  | 'group'
  | 'combo'
  | 'list'
  | 'scroll'
  | 'track'
  | 'tab'
  | 'unknown'

export type Align = 'left' | 'center' | 'right'

export interface ControlLayout {
  id: number
  cls: string
  kind: ControlKind
  /** The text without its ampersand. */
  text: string
  /** Index of the mnemonic letter in `text`, or null. */
  mnemonic: number | null
  rect: Rect
  align: Align
  disabled: boolean
  visible: boolean
  defaultButton: boolean
  vertical: boolean
  tabStop: boolean
  groupStart: boolean
  multiline: boolean
  readOnly: boolean
  password: boolean
  number: boolean
  /** The label sits left of a check box or radio button. */
  leftText: boolean
  /** A check box or radio button drawn as a push button. */
  pushLike: boolean
  /** A static frame drawn with a sunken edge. */
  sunken: boolean
  /** A dropdown list that can't be typed into. */
  dropList: boolean
  /** The tab strip runs along the bottom. */
  tabsBottom: boolean
}

export interface DialogLayout {
  /** Client size in px. */
  width: number
  height: number
  font: { px: number; face: string }
  controls: ControlLayout[]
}

const WS_VISIBLE = 0x10000000
const WS_DISABLED = 0x08000000
const WS_GROUP = 0x00020000
const WS_TABSTOP = 0x00010000

/** Height of the tab strip and the border around the page, in px. */
const TAB_HEADER_PX = 24
const TAB_BORDER_PX = 4

/**
 * Pixels per dialog-unit quarter (x) and eighth (y). Windows derives them from the dialog font.
 * 8pt MS Sans Serif at 96 DPI gives 6x13, and the system font gives 8x16. This checks out against
 * the help screenshots: Normalize is 180x63 DLU, a 276x127 px picture with a 3 px frame and 22 px title bar
 * around a 270x102 px client (180*6/4 = 270, 63*13/8 = 102.4).
 */
export function baseUnits(font: { size: number; face: string } | null): { x: number; y: number } {
  if (!font) return { x: 8, y: 16 }
  return { x: Math.round((6 * font.size) / 8), y: Math.round((13 * font.size) / 8) }
}

/** Converts a rect in dialog units to px. Edges are rounded, not sizes, so neighbours keep their gaps. */
export function dluRect(r: readonly [number, number, number, number], b: { x: number; y: number }): Rect {
  const [x, y, w, h] = r
  const left = Math.round((x * b.x) / 4)
  const top = Math.round((y * b.y) / 8)
  return {
    x: left,
    y: top,
    w: Math.round(((x + w) * b.x) / 4) - left,
    h: Math.round(((y + h) * b.y) / 8) - top,
  }
}

/** Maps a control's class and style to what the renderer draws. */
export function controlKind(c: Control): ControlKind {
  const [cls, , , , , , , style] = c
  switch (cls) {
    case 'STATIC': {
      const type = style & 0x1f
      if (type <= 2 || type === 0xb || type === 0xc) return 'text'
      if (type >= 4 && type <= 9) return 'frame'
      if (type === 0x10 || type === 0x11 || type === 0x12) return 'etched'
      if (type === 3 || type === 0xe || type === 0xf) return 'image'
      return 'unknown'
    }
    case 'PUSH':
      return 'push'
    case 'CHECK':
      return 'check'
    case 'RADIO':
      return 'radio'
    case 'GROUP':
      return 'group'
    case 'EDIT':
      return 'edit'
    case 'COMBOBOX':
      return 'combo'
    case 'LISTBOX':
      return 'list'
    case 'SCROLLBAR':
      return 'scroll'
    case 'TrackClass':
      return 'track'
    case 'SysTabControl32':
      return 'tab'
    default:
      return 'unknown'
  }
}

function alignOf(cls: string, style: number): Align {
  if (cls === 'STATIC') {
    const type = style & 0x1f
    return type === 1 ? 'center' : type === 2 ? 'right' : 'left'
  }
  if (cls === 'EDIT') {
    const a = style & 3
    return a === 1 ? 'center' : a === 2 ? 'right' : 'left'
  }
  return 'left'
}

function layoutControl(c: Control, b: { x: number; y: number }): ControlLayout {
  const [cls, id, x, y, w, h, text, style] = c
  const kind = controlKind(c)
  const label = kind === 'edit' ? { text, mnemonic: null } : parseLabel(text.replace(/\r\n?/g, '\n'))
  const isButton = kind === 'push' || kind === 'check' || kind === 'radio'
  return {
    id,
    cls,
    kind,
    text: label.text,
    mnemonic: label.mnemonic,
    rect: dluRect([x, y, w, h], b),
    align: alignOf(cls, style),
    disabled: (style & WS_DISABLED) !== 0,
    visible: (style & WS_VISIBLE) !== 0,
    defaultButton: cls === 'PUSH' && (style & 0xf) === 1,
    vertical: (cls === 'SCROLLBAR' && (style & 1) !== 0) || (cls === 'TrackClass' && (style & 2) !== 0),
    tabStop: (style & WS_TABSTOP) !== 0,
    groupStart: (style & WS_GROUP) !== 0,
    multiline: cls === 'EDIT' ? (style & 4) !== 0 : isButton && (style & 0x2000) !== 0,
    readOnly: cls === 'EDIT' && (style & 0x800) !== 0,
    password: cls === 'EDIT' && (style & 0x20) !== 0,
    number: cls === 'EDIT' && (style & 0x2000) !== 0,
    leftText: (cls === 'CHECK' || cls === 'RADIO') && (style & 0x20) !== 0,
    pushLike: isButton && kind !== 'push' && (style & 0x1000) !== 0,
    sunken: cls === 'STATIC' && (style & 0x1000) !== 0,
    dropList: cls === 'COMBOBOX' && (style & 3) === 3,
    tabsBottom: cls === 'SysTabControl32' && (style & 2) !== 0,
  }
}

/** Lays out a template in px. Controls keep their template order, which is also their z-order and tab order. */
export function layoutDialog(t: DialogTemplate): DialogLayout {
  const b = baseUnits(t.font)
  const size = t.font?.size ?? 8
  return {
    width: Math.round((t.w * b.x) / 4),
    height: Math.round((t.h * b.y) / 8),
    font: { px: Math.round((size * 96) / 72), face: t.font?.face ?? 'MS Sans Serif' },
    controls: t.controls.map((c) => layoutControl(c, b)),
  }
}

/** The control that Enter presses: the BS_DEFPUSHBUTTON, else the push button with id 1 (IDOK), else null. */
export function defaultButtonId(d: DialogLayout): number | null {
  const def = d.controls.find((c) => c.defaultButton)
  if (def) return def.id
  return d.controls.some((c) => c.kind === 'push' && c.id === 1) ? 1 : null
}

/** The page area inside a tab control: its rect minus the tab strip and the border. */
export function tabDisplayRect(tab: ControlLayout): Rect {
  const { x, y, w, h } = tab.rect
  const top = tab.tabsBottom ? TAB_BORDER_PX : TAB_HEADER_PX
  const bottom = tab.tabsBottom ? TAB_HEADER_PX : TAB_BORDER_PX
  return {
    x: x + TAB_BORDER_PX,
    y: y + top,
    w: Math.max(0, w - 2 * TAB_BORDER_PX),
    h: Math.max(0, h - top - bottom),
  }
}

/**
 * Where a page template's origin goes, in the frame dialog's px. Cool Edit's page templates are authored in the
 * frame's own coordinates: a page as big as the tab control keeps its coordinates. A smaller page is a
 * self-contained panel, so it moves to the top left of the display rect.
 */
export function tabPagePlacement(tab: ControlLayout, page: DialogTemplate): Point {
  const p = layoutDialog(page)
  if (p.width >= tab.rect.w && p.height >= tab.rect.h) return { x: 0, y: 0 }
  const disp = tabDisplayRect(tab)
  return { x: disp.x, y: disp.y }
}

/** The `dialogs` (or `DIALOG_TEMPLATES`) key of an effect's main dialog, or null for an effect with no dialog. */
export function effectDialogKey(name: string, list: readonly EffectEntry[] = effects): string | null {
  const entry = list.find((e) => e.name === name)
  const key = entry?.dialogs[0]
  if (key && dialogs[key]) return key
  return entry && Object.hasOwn(EFFECT_DIALOG_TEMPLATES, name) ? EFFECT_DIALOG_TEMPLATES[name] : null
}

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The offset that moves a new window `step` pixels down and right of the
 * topmost open one, kept inside the viewport. With no other window, it stays put.
 */
export function cascadeOffset(
  own: ScreenRect,
  topmost: ScreenRect | null,
  step: number,
  viewport: { width: number; height: number },
): { x: number; y: number } {
  if (!topmost) return { x: 0, y: 0 }
  const left = Math.max(0, Math.min(topmost.x + step, viewport.width - own.width))
  const top = Math.max(0, Math.min(topmost.y + step, viewport.height - own.height))
  return { x: left - own.x, y: top - own.y }
}

/** Where a dragged window lands: 40 px of its title bar stays on screen and its top stays in view. */
export function dragPosition(
  own: ScreenRect,
  move: { x: number; y: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const x = Math.min(Math.max(own.x + move.x, 40 - own.width), viewport.width - 40)
  const y = Math.min(Math.max(own.y + move.y, 0), viewport.height - 24)
  return { x, y }
}
