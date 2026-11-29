// The Organizer's pure logic: file sorting and filtering, the effect tree, and the Window menu list.

import type { ActionName } from '../../application/actions.ts'
import type { FileMeta } from '../../application/store.ts'
import type { EffectEntry } from '../cool-edit-ui.ts'

/** The drag data type that carries a Files tab row's file id. */
export const FILE_DRAG_TYPE = 'application/x-cool-edit-file'

export type SortKey = 'recent' | 'filename' | 'type' | 'recent-filename'

export interface SortOption {
  key: SortKey
  label: string
  enabled: boolean
}

/** Cool Edit's Sort By choices. The app has one file type and no access log, so two of them can't work. */
export const SORT_OPTIONS: readonly SortOption[] = [
  { key: 'recent', label: 'Recent Access', enabled: true },
  { key: 'filename', label: 'Filename', enabled: true },
  { key: 'type', label: 'Recent Type', enabled: false },
  { key: 'recent-filename', label: 'Recent Filename', enabled: false },
]

export interface FileTypeOption {
  key: 'wave' | 'midi' | 'video'
  label: string
  enabled: boolean
}

export const FILE_TYPES: readonly FileTypeOption[] = [
  { key: 'wave', label: 'Wave', enabled: true },
  { key: 'midi', label: 'Midi', enabled: false },
  { key: 'video', label: 'Video', enabled: false },
]

/** Returns a sorted copy. Recent access puts the last-saved file first. */
export function sortFiles(files: readonly FileMeta[], key: SortKey): FileMeta[] {
  if (key === 'filename')
    return files.toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
  return files.toSorted((a, b) => b.updated - a.updated || b.created - a.created)
}

/** Every file is a wave, so turning Wave off hides them all. */
export function filterByType(files: readonly FileMeta[], show: { wave: boolean }): FileMeta[] {
  return show.wave ? [...files] : []
}

export interface EffectLeaf {
  name: string
  /** The app action that runs it, or null when the effect isn't built yet. */
  action: string | null
}

export interface EffectGroup {
  name: string
  effects: EffectLeaf[]
}

const GROUP_ORDER = [
  'Multitrack',
  'Amplitude',
  'Generate',
  'Delay Effects',
  'Filters',
  'Noise Reduction',
  'Special',
  'Time/Pitch',
]

/** The tree group for a menu path: the last segment, with the Multitrack effects pulled out. */
export function groupName(menu: string): string {
  if (menu.startsWith('Multitrack')) return 'Multitrack'
  return menu.split(' > ').at(-1) ?? menu
}

const rank = (name: string) => {
  const i = GROUP_ORDER.indexOf(name)
  return i < 0 ? GROUP_ORDER.length : i
}

/** Effects with no dialog that run an app action, keyed by menu path, since Effects and Generate both have a Silence. */
export const EFFECT_COMMANDS: Readonly<Record<string, ActionName>> = {
  'Effects > Invert': 'invert',
  'Effects > Reverse': 'reverse',
  'Effects > Silence': 'silence',
  'Generate > Silence': 'generate-silence',
  'Analyze > Show Frequency Analysis': 'frequency-analysis',
  'Analyze > Show Phase Analysis': 'phase-analysis',
  'Edit > Convert Sample Type (resampling)': 'convert-type',
}

/** Groups effects by category. `actions` is keyed by effect name, or by menu path and name. Known categories come first, in Cool Edit's order. */
export function buildEffectTree(list: readonly EffectEntry[], actions: Record<string, string>): EffectGroup[] {
  const groups = new Map<string, EffectGroup>()
  for (const fx of list) {
    const name = groupName(fx.menu)
    let group = groups.get(name)
    if (!group) {
      group = { name, effects: [] }
      groups.set(name, group)
    }
    group.effects.push({ name: fx.name, action: actions[`${fx.menu} > ${fx.name}`] ?? actions[fx.name] ?? null })
  }
  return [...groups.values()].toSorted((a, b) => rank(a.name) - rank(b.name))
}

/** The ungrouped list: each effect once, in tree order. */
export function flattenEffects(tree: readonly EffectGroup[]): EffectLeaf[] {
  const seen = new Set<string>()
  const out: EffectLeaf[] = []
  for (const group of tree)
    for (const fx of group.effects)
      if (!seen.has(fx.name)) {
        seen.add(fx.name)
        out.push(fx)
      }
  return out
}

/** Starts with the groups that hold an effect the app can run open. */
export function defaultExpanded(tree: readonly EffectGroup[]): Set<string> {
  return new Set(tree.filter((g) => g.effects.some((e) => e.action)).map((g) => g.name))
}

export function toggleGroup(expanded: ReadonlySet<string>, name: string): Set<string> {
  const next = new Set(expanded)
  if (!next.delete(name)) next.add(name)
  return next
}

export interface WindowItem {
  id: string
  label: string
  checked: boolean
}

/** The Window menu's open-file list: numbered names, with the open file checked. */
export function windowItems(files: readonly FileMeta[], openId: string | null): WindowItem[] {
  return files.map((f, i) => ({ id: f.id, label: `${i + 1} ${f.name}`, checked: f.id === openId }))
}
