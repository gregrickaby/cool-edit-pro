/** One of the commands the script player runs by name; `id` is Cool Edit's menu command number. */
export type BuiltInCommand = { id: number; name: string }

/** Cool Edit's built-in script command table, in its order. */
export const BUILT_IN_COMMANDS: readonly BuiltInCommand[] = [
  { id: 1050, name: 'New' },
  { id: 109, name: 'New Sample Rate' },
  { id: 2150, name: 'Cut' },
  { id: 2050, name: 'Copy' },
  { id: 2100, name: 'Paste' },
  { id: 2110, name: 'Paste Special' },
  { id: 3080, name: 'Reverse' },
  { id: 1001, name: 'Edit Left' },
  { id: 1002, name: 'Edit Right' },
  { id: 4100, name: 'Generate Silence' },
  { id: 102, name: 'Undo' },
  { id: 2200, name: 'Delete' },
  { id: 3140, name: 'Silence' },
  { id: 3150, name: 'Music' },
  { id: 112, name: 'Byte Swap' },
  { id: 2210, name: 'Trim' },
  { id: 120, name: 'Convert' },
  { id: 1150, name: 'Save As' },
  { id: 1100, name: 'Open' },
  { id: 340, name: 'Channel Both' },
  { id: 341, name: 'Channel Left' },
  { id: 342, name: 'Channel Right' },
  { id: 522, name: 'Copy to New' },
  { id: 407, name: 'Next Wave' },
  { id: 406, name: 'Previous Wave' },
  { id: 863, name: 'RIFF' },
]

/** A name the player rewrites before looking a command up. */
export type CommandAlias = { from: string; to: string; caseSensitive: boolean }

/** The player's rewrites, applied to the part of a command name after its last backslash. */
const COMMAND_ALIASES: readonly CommandAlias[] = [
  { from: 'Wave', to: 'Brainwave Synchronizer', caseSensitive: false },
  { from: 'Compressor', to: 'Dynamics', caseSensitive: true },
  { from: 'Filter', to: 'FFT Filter', caseSensitive: true },
]

/** Finds a built-in command by name, ignoring case. */
export function findBuiltInCommand(name: string): BuiltInCommand | undefined {
  const lower = name.toLowerCase()
  return BUILT_IN_COMMANDS.find((c) => c.name.toLowerCase() === lower)
}

/** Applies the player's alias to a command name's last path segment; other names come back unchanged. */
export function resolveCommandAlias(name: string): string {
  const last = name.slice(name.lastIndexOf('\\') + 1)
  for (const alias of COMMAND_ALIASES) {
    if (alias.caseSensitive ? last === alias.from : last.toLowerCase() === alias.from.toLowerCase()) return alias.to
  }
  return name
}

/** Reads a `Command <n>` name as its menu command number, or null for any other name. */
export function parseNumericCommand(name: string): number | null {
  const m = /^Command (\d+)$/.exec(name)
  if (!m) return null
  const id = Number(m[1])
  return id <= 0xffff ? id : null
}
