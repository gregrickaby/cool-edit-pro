// The Edit View menu bar as a plain view model: Cool Edit's menu data, its effect list, and the app's additions.

import { enabledActions, type ActionName, type ActionState } from '../../application/actions.ts'
import { editViewMenu, multitrackMenu } from '../cool-edit-ui.ts'
import type { EffectEntry, MenuNode } from '../cool-edit-ui.ts'
import { OMITTED_COMMANDS, webEffects } from '../web-omissions.ts'
import { THEMES } from './theme-model.ts'

/** Cool Edit command ids that run an app action. Every other command stays disabled. */
export const COMMAND_ACTIONS: Record<number, ActionName> = {
  1050: 'new',
  395: 'toggle-view',
  500: 'insert-multitrack',
  1100: 'import',
  1150: 'export',
  1151: 'save',
  631: 'save-copy',
  114: 'save-selection',
  2056: 'close-file',
  102: 'undo',
  791: 'redo',
  2050: 'copy',
  2150: 'cut',
  2100: 'paste',
  2200: 'delete',
  2210: 'trim',
  115: 'select-all',
  3140: 'silence',
  3100: 'invert',
  3080: 'reverse',
  341: 'edit-left',
  342: 'edit-right',
  340: 'edit-both',
  109: 'adjust-rate',
  471: 'edit-tempo',
  120: 'convert-type',
  4100: 'generate-silence',
  113: 'scripts',
  5060: 'frequency-analysis',
  675: 'phase-analysis',
  6050: 'help-contents',
  545: 'help-search',
}

const SHORTCUT_HINTS: Partial<Record<ActionName, string>> = {
  new: '⌘N',
  undo: '⌘Z',
  redo: '⇧⌘Z',
  cut: '⌘X',
  copy: '⌘C',
  paste: '⌘V',
  delete: '⌫',
  'select-all': '⌘A',
}

const SAVE_AS_ID = 1150
const EFFECT_MENUS = new Set(['Effects', 'Generate', 'Analyze'])

export type MenuView =
  | { type: 'separator' }
  | {
      type: 'item'
      /** The label without its ampersand. */
      text: string
      /** Index of the mnemonic letter in `text`, or null. */
      mnemonic: number | null
      /** Cool Edit command id, or null for items the app adds and for effects. */
      commandId: number | null
      action: ActionName | null
      /** Effect whose dialog this item opens, or null. */
      effect: string | null
      /** Shortcut hint shown on the right, or null. */
      shortcut: string | null
      /** Children of a submenu, or null for a command. */
      items: MenuView[] | null
    }

type MenuItemView = Extract<MenuView, { type: 'item' }>

/** Splits a Cool Edit label: `&` marks the mnemonic letter and `&&` is a literal ampersand. */
export function parseLabel(label: string): { text: string; mnemonic: number | null } {
  let text = ''
  let mnemonic: number | null = null
  for (let i = 0; i < label.length; i++) {
    if (label[i] === '&') {
      if (label[i + 1] === '&') {
        text += '&'
        i++
      } else if (mnemonic === null && i + 1 < label.length) mnemonic = text.length
    } else text += label[i]
  }
  return { text, mnemonic }
}

function leaf(
  label: string,
  commandId: number | null,
  action: ActionName | null,
  effect: string | null = null,
): MenuItemView {
  const { text, mnemonic } = parseLabel(label)
  return {
    type: 'item',
    text,
    mnemonic,
    commandId,
    action,
    effect,
    shortcut: action ? (SHORTCUT_HINTS[action] ?? null) : null,
    items: null,
  }
}

function submenu(label: string, items: MenuView[]): MenuItemView {
  const { text, mnemonic } = parseLabel(label)
  return { type: 'item', text, mnemonic, commandId: null, action: null, effect: null, shortcut: null, items }
}

/** The Multitrack View's commands that run an app action. The Edit View's editing actions act on the open file, not the session. */
export const MULTITRACK_COMMAND_ACTIONS: Record<number, ActionName> = {
  1100: 'import',
  102: 'undo',
  395: 'toggle-view',
  2056: 'close-session',
  523: 'close-session-waves',
  737: 'save-mixdown',
  434: 'open-session',
  433: 'save-session',
  733: 'track-info',
  732: 'track-eq',
  697: 'mixer',
  5050: 'session-props',
  725: 'metronome',
  424: 'mixdown-all',
  528: 'mixdown-selected',
  577: 'mixdown-all-mono',
  578: 'mixdown-selected-mono',
  458: 'loop-duplicate',
  853: 'bounce-all',
  854: 'bounce-selected',
  855: 'bounce-all-mono',
  856: 'bounce-selected-mono',
  447: 'mute-blocks',
  403: 'lock-blocks',
  534: 'lock-play-only',
  584: 'group-blocks',
  507: 'split-blocks',
  50: 'merge-split',
  441: 'align-left-blocks',
  442: 'align-right-blocks',
  559: 'adjust-boundaries',
  485: 'crossfade-linear',
  547: 'crossfade-sine',
  600: 'crossfade-log-in',
  602: 'crossfade-log-out',
  497: 'trim-blocks',
  498: 'cut-blocks',
  499: 'full-blocks',
  404: 'remove-blocks',
  115: 'select-all-blocks',
  583: 'select-track-blocks',
  487: 'snap-blocks',
  488: 'snap-ruler-coarse',
  486: 'snap-ruler-fine',
  3435: 'snap-ruler',
  471: 'edit-tempo',
  6050: 'help-contents',
  545: 'help-search',
}

/**
 * The actions that run while the Multitrack View shows: its own commands, the Files tab's Insert in Multitrack, and
 * the transport.
 */
export const MULTITRACK_ACTIONS: ReadonlySet<ActionName> = new Set([
  ...Object.values(MULTITRACK_COMMAND_ACTIONS),
  'insert-multitrack',
  'play',
  'pause',
  'play-end',
  'play-loop',
  'stop',
  'rec',
  'wave-block-props',
  'zoom-in',
  'zoom-out',
  'zoom-fit',
  'zoom-sel',
  'zoom-left',
  'zoom-right',
])

/** The transport commands, which manage playback themselves. */
export const TRANSPORT_ACTIONS: ReadonlySet<ActionName> = new Set([
  'play',
  'pause',
  'play-end',
  'play-loop',
  'stop',
  'rec',
])

// Mixes and inserts stop playback themselves, so one refused while a take runs doesn't end its punch.
const SELF_STOPPING_ACTIONS: ReadonlySet<ActionName> = new Set([
  'insert-multitrack',
  'save-mixdown',
  'mixdown-all',
  'mixdown-selected',
  'mixdown-all-mono',
  'mixdown-selected-mono',
  'bounce-all',
  'bounce-selected',
  'bounce-all-mono',
  'bounce-selected-mono',
])

/** Whether playback is stopped before `name` runs. */
export function stopsPlayback(name: ActionName): boolean {
  return !TRANSPORT_ACTIONS.has(name) && !SELF_STOPPING_ACTIONS.has(name)
}

/** The block edits that need only a selected block. */
const BLOCK_EDITS: ReadonlySet<ActionName> = new Set([
  'mute-blocks',
  'lock-blocks',
  'lock-play-only',
  'split-blocks',
  'remove-blocks',
  'loop-duplicate',
  'full-blocks',
])

/** The crossfades, which need a time range and a selected block. */
const CROSSFADES: ReadonlySet<ActionName> = new Set([
  'crossfade-linear',
  'crossfade-sine',
  'crossfade-log-in',
  'crossfade-log-out',
])

/** The snapping toggles, which need no file or selection. */
const SNAP_TOGGLES: ReadonlySet<ActionName> = new Set([
  'snap-blocks',
  'snap-ruler-coarse',
  'snap-ruler-fine',
  'snap-ruler',
])

/** The deck's zooms. To Selection and In to Left and Right need a time range. */
const ZOOMS: ReadonlySet<ActionName> = new Set(['zoom-in', 'zoom-out', 'zoom-fit'])
const RANGE_ZOOMS: ReadonlySet<ActionName> = new Set(['zoom-sel', 'zoom-left', 'zoom-right'])

const SESSION_PLAY: ReadonlySet<ActionName> = new Set(['play', 'pause', 'play-end', 'play-loop'])

/**
 * Whether `name` runs in the Multitrack View: Play and its variants, Close Session (with or without its waveforms), Save Session As and Save Mixdown
 * As when the session has blocks, Open Session when not busy, Undo when the
 * session has an edit to undo, Record when a track is armed and `editEnabled` says so, Wave Block Properties when one block is selected, the block edits when any is (Trim, Cut, Adjust Boundaries and the Crossfades also need a time range, and Align Left and Right and Group Blocks two blocks), Select All Blocks when the session has blocks, the snapping toggles and the zooms when not busy (To Selection and In to Left and Right also need a time range), Track Info, Track EQ, the Mixer and Edit Tempo when not busy, other actions in `MULTITRACK_ACTIONS` as `editEnabled` says, and nothing else.
 */
export function multitrackActionEnabled(
  name: ActionName,
  editEnabled: boolean,
  sessionHasBlocks: boolean,
  busy: boolean,
  canUndo = false,
  anyArmed = false,
  selectedBlocks = 0,
  hasRange = false,
): boolean {
  if (name === 'rec') return anyArmed && editEnabled
  if (name === 'wave-block-props' || name === 'merge-split') return selectedBlocks === 1 && !busy
  if (BLOCK_EDITS.has(name)) return selectedBlocks > 0 && !busy
  if (CROSSFADES.has(name) || name === 'trim-blocks' || name === 'cut-blocks' || name === 'adjust-boundaries')
    return selectedBlocks > 0 && hasRange && !busy
  if (name === 'align-left-blocks' || name === 'align-right-blocks' || name === 'group-blocks')
    return selectedBlocks > 1 && !busy
  if (name === 'select-all-blocks') return sessionHasBlocks && !busy
  if (name === 'mixdown-all' || name === 'mixdown-all-mono' || name === 'bounce-all' || name === 'bounce-all-mono')
    return sessionHasBlocks && !busy
  if (
    name === 'mixdown-selected' ||
    name === 'mixdown-selected-mono' ||
    name === 'bounce-selected' ||
    name === 'bounce-selected-mono'
  )
    return selectedBlocks > 0 && !busy
  if (name === 'select-track-blocks') return !busy
  if (SNAP_TOGGLES.has(name) || ZOOMS.has(name)) return !busy
  if (RANGE_ZOOMS.has(name)) return hasRange && !busy
  if (
    name === 'track-info' ||
    name === 'track-eq' ||
    name === 'mixer' ||
    name === 'edit-tempo' ||
    name === 'session-props' ||
    name === 'metronome'
  )
    return !busy
  if (SESSION_PLAY.has(name)) return sessionHasBlocks && !busy
  if (name === 'undo') return canUndo && !busy
  if (name === 'close-session' || name === 'close-session-waves' || name === 'save-mixdown' || name === 'save-session')
    return sessionHasBlocks && !busy
  if (name === 'open-session') return !busy
  return MULTITRACK_ACTIONS.has(name) && editEnabled
}

/** The Multitrack View's state that decides which of its actions run. */
export interface MultitrackActionState {
  hasBlocks: boolean
  canUndo: boolean
  anyArmed: boolean
  selectedBlocks: number
  hasRange: boolean
}

/** Whether `name` can run now: in the Edit View, or in the Multitrack View when `multitrack` is given. */
export function actionEnabled(name: ActionName, state: ActionState, multitrack: MultitrackActionState | null): boolean {
  const edit = enabledActions(state)[name]
  if (!multitrack) return edit
  const m = multitrack
  return multitrackActionEnabled(
    name,
    edit,
    m.hasBlocks,
    state.busy,
    m.canUndo,
    m.anyArmed,
    m.selectedBlocks,
    m.hasRange,
  )
}

/** Cool Edit's Help items that the app points at the project on GitHub, with their new labels. */
export const PROJECT_LABELS: Readonly<Record<number, string>> = {
  663: '&Report a Bug',
  848: 'About This &Project',
  661: '&Star on GitHub',
}

function convert(node: MenuNode, commands: Record<number, ActionName>): MenuView | null {
  if (node === '-') return { type: 'separator' }
  if (node.label.startsWith("Can't build menu items")) return null
  if ('items' in node) return submenu(node.label, convertAll(node.items, commands))
  if (OMITTED_COMMANDS.has(node.id)) return null
  return leaf(PROJECT_LABELS[node.id] ?? node.label, node.id, commands[node.id] ?? null)
}

function convertAll(nodes: MenuNode[], commands: Record<number, ActionName> = COMMAND_ACTIONS): MenuView[] {
  return tidySeparators(nodes.flatMap((n) => convert(n, commands) ?? []))
}

/** Drops separators at either end and repeats, which a left-out item can leave. */
function tidySeparators(items: MenuView[]): MenuView[] {
  const out: MenuView[] = []
  for (const m of items) if (m.type !== 'separator' || (out.length > 0 && out.at(-1)?.type !== 'separator')) out.push(m)
  if (out.at(-1)?.type === 'separator') out.pop()
  return out
}

const same = (text: string) => text.replace(/\.\.\.|…/g, '').trim()

function hasItem(items: MenuView[], text: string): boolean {
  return items.some((m) => m.type === 'item' && same(m.text) === same(text))
}

/** Finds or creates the submenu at `path` under `top`. */
function submenuAt(top: MenuItemView, path: string[]): MenuView[] {
  let items = top.items ?? []
  for (const name of path) {
    let next = items.find((m): m is MenuItemView => m.type === 'item' && m.items !== null && m.text === name)
    if (!next) {
      next = submenu(name, [])
      items.push(next)
    }
    items = next.items ?? []
  }
  return items
}

function mergeEffects(menus: MenuItemView[], list: EffectEntry[]): void {
  const separated = new Set<MenuItemView>()
  for (const fx of list) {
    const [root, ...path] = fx.menu.split(' > ')
    if (!EFFECT_MENUS.has(root)) continue
    const topMenu = menus.find((m) => m.text === root)
    if (!topMenu?.items) continue
    if (!separated.has(topMenu)) {
      separated.add(topMenu)
      if (topMenu.items.length > 0) topMenu.items.push({ type: 'separator' })
    }
    const items = submenuAt(topMenu, path)
    if (hasItem(items, fx.name)) continue
    items.push(leaf(fx.name, null, null, fx.name))
  }
}

function addFileItems(file: MenuItemView): void {
  const items = file.items ?? []
  const i = items.findIndex((m) => m.type === 'item' && m.commandId === SAVE_AS_ID)
  if (i < 0) return
  items.splice(i + 1, 0, leaf('Export Raw Recording', null, 'export-raw'), leaf('Delete File…', null, 'delete-file'))
}

function addFavorites(fav: MenuItemView): void {
  const items = fav.items ?? []
  if (items.at(-1)?.type !== 'separator') items.push({ type: 'separator' })
}

/** Ends the View menu with a separator and the Theme submenu. */
function addThemeMenu(menus: MenuItemView[]): void {
  const view = menus.find((m) => m.text === 'View')
  if (!view?.items) return
  view.items.push(
    { type: 'separator' },
    submenu(
      '&Theme',
      THEMES.map((t) => leaf(t.label, t.commandId, null)),
    ),
  )
}

/** Builds the menu bar: Cool Edit's static menus, its run-time effect submenus, and the app's own items. */
export function buildMenuModel(menu: MenuNode[] = editViewMenu, list: EffectEntry[] = webEffects()): MenuItemView[] {
  const menus = convertAll(menu).filter((m): m is MenuItemView => m.type === 'item')
  mergeEffects(menus, list)
  const file = menus.find((m) => m.text === 'File')
  if (file) addFileItems(file)
  const fav = menus.find((m) => m.text === 'Favorites')
  if (fav) addFavorites(fav)
  addThemeMenu(menus)
  return menus
}

/**
 * The Multitrack View menu bar. Cool Edit adds the focused block's items to Edit at run time; the app adds Wave Block
 * Properties after Undo, and the Edit View's Help menu in place of its own. Its Effects menu is built at run time from the real-time effects, which aren't implemented, so it
 * is left out.
 */
export function buildMultitrackMenuModel(menu: MenuNode[] = multitrackMenu): MenuItemView[] {
  const bar = convertAll(menu, MULTITRACK_COMMAND_ACTIONS).filter(
    (m): m is MenuItemView => m.type === 'item' && m.text !== 'Effects',
  )
  const help = convertAll(editViewMenu).find((m) => m.type === 'item' && m.text === 'Help')
  const helpAt = bar.findIndex((m) => m.text === 'Help')
  if (help?.type === 'item' && helpAt >= 0) bar[helpAt] = help
  addThemeMenu(bar)
  const edit = bar.find((m) => m.text === 'Edit')
  if (edit?.items) {
    const at = edit.items.findIndex((i) => i.type === 'item' && i.action === 'undo') + 1
    const props = leaf('Wave Block Properties...', null, 'wave-block-props')
    edit.items.splice(at + 1, 0, props, { type: 'separator' })
  }
  return bar
}

/**
 * Leaves out the items the app hasn't built: a command with no action, no effect and no id in `handled`, and a
 * menu left empty. A top menu that starts empty stays, since it's filled at run time.
 */
export function pruneMenu(model: readonly MenuView[], handled: ReadonlySet<number>, top = true): MenuView[] {
  const out: MenuView[] = []
  for (const m of model) {
    if (m.type === 'separator') {
      out.push(m)
      continue
    }
    if (m.items) {
      const items = pruneMenu(m.items, handled, false)
      if (items.some((i) => i.type === 'item') || (top && m.items.length === 0)) out.push({ ...m, items })
      continue
    }
    if (m.action || m.effect || (m.commandId !== null && handled.has(m.commandId))) out.push(m)
  }
  return top ? out : tidySeparators(out)
}
