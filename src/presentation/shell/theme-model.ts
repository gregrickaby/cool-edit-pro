// The window themes: their ids, View > Theme commands, and the wave color scheme each one switches to.

import {
  COLOR_SCHEMES,
  DEFAULT_DISPLAY_PREFS,
  applyColorScheme,
  parseColorScheme,
  type DisplayPrefs,
} from '../edit-dialogs/settings-model.ts'

export type ThemeId = 'classic' | 'modern' | 'dark'

export interface ThemeInfo {
  id: ThemeId
  /** The View > Theme item's label, with `&` before its mnemonic letter. */
  label: string
  /** The command id of its View > Theme item. */
  commandId: number
  /** The built-in wave color scheme chosen with it, or null for the default colors. */
  scheme: string | null
}

export const THEMES: readonly ThemeInfo[] = [
  { id: 'classic', label: '&Classic', commandId: 90001, scheme: null },
  { id: 'modern', label: '&Modern', commandId: 90002, scheme: 'Arctic Freeze' },
  { id: 'dark', label: '&Dark', commandId: 90003, scheme: 'Midnight' },
]

/** The theme with this id, or Classic for anything else. */
export function parseTheme(v: unknown): ThemeId {
  return THEMES.find((t) => t.id === v)?.id ?? 'classic'
}

/** The value of the `data-theme` attribute on the page, or null for Classic, which has none. */
export function themeAttribute(id: ThemeId): string | null {
  return id === 'classic' ? null : id
}

/** The display prefs with the theme's wave colors. Classic restores the default colors and selection. */
export function themeDisplayPrefs(prefs: DisplayPrefs, id: ThemeId): DisplayPrefs {
  const scheme = THEMES.find((t) => t.id === id)?.scheme
  const values = scheme ? COLOR_SCHEMES.find(([name]) => name === scheme)?.[1] : undefined
  if (values) return applyColorScheme(prefs, parseColorScheme(values))
  const d = DEFAULT_DISPLAY_PREFS
  return { ...prefs, colors: { ...d.colors }, selHighlight: d.selHighlight, selTransparency: d.selTransparency }
}
