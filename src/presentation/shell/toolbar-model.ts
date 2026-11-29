// The Edit View toolbars as a plain view model: Cool Edit's button groups, one group per effect menu, and which are shown.

import type { ActionName } from '../../application/actions.ts'
import { editViewToolbars, multitrackToolbars } from '../cool-edit-ui.ts'
import type { EffectEntry, ToolbarGroup } from '../cool-edit-ui.ts'
import { COMMAND_ACTIONS, MULTITRACK_COMMAND_ACTIONS } from './menu-model.ts'
import { EFFECT_COMMANDS } from '../organizer/organizer-model.ts'
import { OMITTED_COMMANDS, webEffects } from '../web-omissions.ts'

export interface ToolbarButtonView {
  /** Unique within the toolbars: the command id, or the effect name. */
  key: string
  /** Cool Edit command id, or null for effect buttons. */
  commandId: number | null
  /** Effect name, or null for command buttons. */
  effect: string | null
  label: string
  tip: string
  action: ActionName | null
}

export interface ToolbarGroupView {
  name: string
  buttons: ToolbarButtonView[]
}

export type ToolbarRows = 1 | 2 | 3

export interface ToolbarPrefs {
  /** Names of the groups that are turned off. */
  hidden: string[]
  rows: ToolbarRows
}

/** Groups in View > Toolbars order. */
const GROUP_ORDER = [
  'File',
  'Edit',
  'View',
  'Options',
  'Analyze',
  'Generate',
  'Amplitude',
  'Delay Effects',
  'Filters',
  'Noise Reduction',
  'Special',
  'Time/Pitch',
  'Window Toggles',
]

/** The Edit View's toolbars as Cool Edit first shows them: File, Edit, View, Options and Window Toggles on one row. */
export const DEFAULT_TOOLBAR_PREFS: ToolbarPrefs = {
  hidden: ['Analyze', 'Generate', 'Amplitude', 'Delay Effects', 'Filters', 'Noise Reduction', 'Special', 'Time/Pitch'],
  rows: 1,
}

/** The Multitrack View's toolbars as Cool Edit first shows them: File, Edit and Options on one row. */
export const DEFAULT_MULTITRACK_TOOLBAR_PREFS: ToolbarPrefs = { hidden: ['Window Toggles'], rows: 1 }

function commandGroup(data: ToolbarGroup, commands: Record<number, ActionName>): ToolbarGroupView {
  return {
    name: data.name,
    buttons: data.buttons
      .filter((b) => !OMITTED_COMMANDS.has(b.id))
      .map((b) => ({
        key: String(b.id),
        commandId: b.id,
        effect: null,
        label: b.label,
        tip: b.tip,
        action: commands[b.id] ?? null,
      })),
  }
}

/** The group an effect's button goes in: its menu's last part, for the Analyze, Generate and Effects submenus. */
function effectGroupName(fx: EffectEntry): string | null {
  const [root, sub] = fx.menu.split(' > ')
  if (root === 'Analyze' || root === 'Generate') return root
  return root === 'Effects' && sub ? sub : null
}

/** Builds the toolbar groups from Cool Edit's toolbar data and its effect list. */
export function buildToolbarModel(
  toolbars: ToolbarGroup[] = editViewToolbars,
  list: EffectEntry[] = webEffects(),
  commands: Record<number, ActionName> = COMMAND_ACTIONS,
): ToolbarGroupView[] {
  const byName = new Map<string, ToolbarGroupView>()
  for (const data of toolbars) byName.set(data.name, commandGroup(data, commands))
  for (const fx of list) {
    const name = effectGroupName(fx)
    if (!name || !GROUP_ORDER.includes(name)) continue
    let group = byName.get(name)
    if (!group) byName.set(name, (group = { name, buttons: [] }))
    const action = EFFECT_COMMANDS[`${fx.menu} > ${fx.name}`] ?? null
    group.buttons.push({
      key: fx.name,
      commandId: null,
      effect: action ? null : fx.name,
      label: fx.name,
      tip: fx.name,
      action,
    })
  }
  return GROUP_ORDER.flatMap((name) => byName.get(name) ?? [])
}

/** The groups that are turned on. */
export function visibleGroups(model: ToolbarGroupView[], prefs: ToolbarPrefs): ToolbarGroupView[] {
  return model.filter((g) => !prefs.hidden.includes(g.name))
}

/** Turns a group off if it's on, and on if it's off. Returns new prefs. */
export function toggleToolbarGroup(prefs: ToolbarPrefs, name: string): ToolbarPrefs {
  const hidden = prefs.hidden.includes(name) ? prefs.hidden.filter((n) => n !== name) : [...prefs.hidden, name]
  return { ...prefs, hidden }
}

/** Sets the row limit. Anything but 1, 2 or 3 keeps the default. */
export function setToolbarRows(prefs: ToolbarPrefs, rows: number): ToolbarPrefs {
  return { ...prefs, rows: rows === 1 || rows === 2 || rows === 3 ? rows : DEFAULT_TOOLBAR_PREFS.rows }
}

/** Splits groups, in order, into at most `rows` rows, with the widest row (in buttons) as narrow as it can be. */
export function splitRows<T extends { buttons: unknown[] }>(groups: T[], rows: number): T[][] {
  if (groups.length === 0) return []
  const widths = groups.map((g) => g.buttons.length)
  const fill = (cap: number): T[][] => {
    const out: T[][] = [[]]
    let used = 0
    groups.forEach((g, i) => {
      if (used > 0 && used + widths[i] > cap) {
        out.push([])
        used = 0
      }
      out.at(-1)!.push(g)
      used += widths[i]
    })
    return out
  }
  const total = widths.reduce((a, b) => a + b, 0)
  for (let cap = Math.max(...widths); cap < total; cap++) {
    const out = fill(cap)
    if (out.length <= rows) return out
  }
  return [groups]
}

export function serializeToolbarPrefs(prefs: ToolbarPrefs): string {
  return JSON.stringify(prefs)
}

/** Reads saved prefs. Missing or malformed input gives `fallback`, the Edit View's default. */
export function parseToolbarPrefs(json: string | null, fallback: ToolbarPrefs = DEFAULT_TOOLBAR_PREFS): ToolbarPrefs {
  if (!json) return fallback
  try {
    const data: unknown = JSON.parse(json)
    if (typeof data !== 'object' || data === null) return fallback
    const { hidden, rows } = data as { hidden?: unknown; rows?: unknown }
    if (!Array.isArray(hidden) || (rows !== 1 && rows !== 2 && rows !== 3)) return fallback
    return { hidden: hidden.filter((n): n is string => typeof n === 'string'), rows }
  } catch {
    return fallback
  }
}

/** The Multitrack View's toolbars: its own commands, with no effect buttons. */
export const buildMultitrackToolbarModel = () => buildToolbarModel(multitrackToolbars, [], MULTITRACK_COMMAND_ACTIONS)

/** Leaves out the buttons the app hasn't built: no action, no effect and no id in `handled`. Then empty groups. */
export function pruneToolbars(model: readonly ToolbarGroupView[], handled: ReadonlySet<number>): ToolbarGroupView[] {
  return model
    .map((g) => ({
      ...g,
      buttons: g.buttons.filter((b) => b.action || b.effect || (b.commandId !== null && handled.has(b.commandId))),
    }))
    .filter((g) => g.buttons.length > 0)
}
