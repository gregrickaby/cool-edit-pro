import { BUILT_IN_COMMANDS } from '../domain/script-commands.ts'
import type { ActionName } from './actions.ts'

const ACTIONS: Record<string, ActionName> = {
  new: 'new',
  'new sample rate': 'adjust-rate',
  cut: 'cut',
  copy: 'copy',
  paste: 'paste',
  reverse: 'reverse',
  'edit left': 'edit-left',
  'edit right': 'edit-right',
  'generate silence': 'generate-silence',
  undo: 'undo',
  delete: 'delete',
  silence: 'silence',
  trim: 'trim',
  convert: 'convert-type',
  'channel both': 'edit-both',
  'channel left': 'edit-left',
  'channel right': 'edit-right',
}

/** The built-in script command name that records an app action, or null where a script has none. */
export function scriptCommandName(action: ActionName): string | null {
  const key = Object.keys(ACTIONS).find((k) => ACTIONS[k] === action)
  if (key === undefined) return null
  return BUILT_IN_COMMANDS.find((c) => c.name.toLowerCase() === key)?.name ?? null
}

/** The app action a built-in script command runs, matched ignoring case, or null where the app has none. */
export function scriptCommandAction(name: string): ActionName | null {
  return ACTIONS[name.trim().toLowerCase()] ?? null
}
