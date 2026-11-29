// What the Edit Favorites dialog allows for the selected favorite. No DOM here, so it runs in Node tests.

import type { FavoriteEntry } from '../../application/presets.ts'
import type { Control } from '../cool-edit-ui.ts'

/** Ids of the Favorites dialog's controls the app uses. */
export const FAV_ID = {
  list: 3065,
  name: 3524,
  save: 2044,
  remove: 3069,
  importFile: 9201,
  exportAll: 9202,
  help: 222,
} as const

/** A control the app adds to the empty column under Delete: [class, id, x, y, w, h, text, style]. */
export const FAV_EXTRA_CONTROLS: Control[] = [
  ['PUSH', FAV_ID.importFile, 120, 62, 32, 14, 'Import…', 0x50010000],
  ['PUSH', FAV_ID.exportAll, 120, 80, 32, 14, 'Export', 0x50010000],
]

/** Controls with no app feature behind them: New, Edit, Up, Down, the shortcut box, and the pages' contents. */
export const FAV_GREYED_IDS = [
  2047, 2015, 2043, 3129, 3651, 2017, 3097, 3089, 3526, 3091, 3088, 2010, 3036, 3098, 3525, 2020, 3292, 3286, 3037,
  3281, 3528, 3587, 2045,
]

/** The Favorites tabs, with the control ids that belong to each. */
export const FAV_TABS = [
  { label: 'Function', ids: [3097, 3089, 3526, 3091, 3088, 2010, 3036] },
  { label: 'Script', ids: [3098, 3525, 2020, 3292, 3286, 3037] },
  { label: 'Tool', ids: [3281, 3528, 3587] },
  { label: 'Help', ids: [3291] },
]

export interface FavoriteButtons {
  /** The Name box takes text. */
  nameEditable: boolean
  /** Save would rename the favorite. */
  save: boolean
  remove: boolean
}

/** Built-in favorites can't be renamed or deleted. `name` is what the Name box holds. */
export function favoriteButtons(selected: FavoriteEntry | null, name: string): FavoriteButtons {
  const user = selected !== null && !selected.builtIn
  const trimmed = name.trim()
  return {
    nameEditable: user,
    save: user && trimmed !== '' && trimmed !== selected.name,
    remove: user,
  }
}

/** The list entry for a favorite. Built-ins carry a mark, since the user can't change them. */
export function favoriteLabel(f: Pick<FavoriteEntry, 'name' | 'builtIn'>): string {
  return f.builtIn ? `${f.name} *` : f.name
}

/** The index of the favorite with `id` after a refresh, or the nearest one if it's gone. -1 for an empty list. */
export function reselect(list: readonly FavoriteEntry[], id: string | null, fallback: number): number {
  const at = id === null ? -1 : list.findIndex((f) => f.id === id)
  if (at >= 0) return at
  return list.length === 0 ? -1 : Math.min(Math.max(fallback, 0), list.length - 1)
}
