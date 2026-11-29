// Cool Edit items that do a Windows or desktop job a browser can't, left out of the menus, toolbars, Effects tab and
// Settings. Menu items the app hasn't built are left out by `pruneMenu` in `menu-model.ts`.

import { effects } from './cool-edit-ui.ts'
import type { EffectEntry } from './cool-edit-ui.ts'

/** Menu and toolbar commands, by Cool Edit command id. */
export const OMITTED_COMMANDS: ReadonlySet<number> = new Set([
  724, // File > CD Burning...
  381, // File > Flush Virtual File
  556, // File > Free Up Space in Temp Files...
  1250, // File > Exit
  627, // Edit > Set Current Clipboard > Windows'
  696, // Effects > Refresh Effects List
  666, // Options > Windows Recording Mixer...
  846, // Options > Start Default Windows CD Player
  849, // Help > Loops Online
])

/**
 * Effects-list entries. Quick Filter's help page is left from Cool Edit 2000, and Cool Edit has no dialog or code
 * for it. Enable DirectX Effects hosts Windows plug-ins.
 */
export const OMITTED_EFFECTS: ReadonlySet<string> = new Set(['Quick Filter', 'Enable DirectX Effects'])

/** Cool Edit's effects list without the omitted entries. */
export function webEffects(list: readonly EffectEntry[] = effects): EffectEntry[] {
  return list.filter((fx) => !OMITTED_EFFECTS.has(fx.name))
}

/** Settings controls, by the id `settingsPages` gives them. */
export const OMITTED_SETTINGS: ReadonlySet<number> = new Set([
  // General: command-line loads, old file dialogs, docking windows.
  3214, 3102, 3609,
  // System: the wave device buffers, the wave cache, the temp folders, clipboard files, flushing, sound card
  // positions and the CD drive interface.
  3168, 3165, 304, 2068, 305, 2069, 3169, 3307, 3309, 3308, 3172, 3198, 3213, 3200, 3201, 3177, 2071, 3524, 3302, 3304,
  3300, 2072, 3528, 3303, 3305, 3301, 3088, 3089, 3483, 3565, 103036, 102001, 102002,
  // Colors: the Windows 3D colors of docking windows.
  3605, 202001, 202002, 202003,
  // Display: peak cache files.
  3212, 3243, 3246, 3245, 3244, 3284,
  // Multitrack: the mixing thread's priority and the wave devices' open and start order.
  3338, 3331, 3429, 503449, 3473, 3450,
])

/** Unnamed Settings labels and group boxes that belong to omitted controls. */
export const OMITTED_SETTING_TEXTS: ReadonlySet<string> = new Set([
  '(normally, Ctrl key forces undocking)',
  'CD Device Options',
  'Open Order:',
  'Start Order:',
])
