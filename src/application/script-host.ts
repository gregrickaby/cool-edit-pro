// The app as a script's host: which action, effect or dialog a command name runs, and how the commands the user runs
// become steps while a script records. The effects run through a few functions main.ts hands in.

import { checkPreset } from '../domain/presets.ts'
import type { EffectStep } from '../domain/settings.ts'
import type { ActionName } from './actions.ts'
import type { ScriptHost, ScriptHostState } from './ports.ts'
import { scriptCommandAction, scriptCommandName } from './script-commands-map.ts'
import type { RecordedEntry, RecorderState } from './script-recorder.ts'

/** An entry of the effects list, as the host needs it: its menu path and name. */
export type ScriptEffect = { menu: string; name: string }

/** The open wave as the editor holds it: the selection's end is not included. */
export type WaveFrames = {
  hasWave: boolean
  rate: number
  length: number
  cursor: number
  selection: { start: number; end: number } | null
}

export function toHostState(w: WaveFrames): ScriptHostState {
  const sel = w.selection
  return {
    hasWave: w.hasWave,
    hasSelection: sel !== null,
    rate: w.rate,
    length: w.length,
    selStart: sel ? sel.start : 0,
    selLength: sel ? sel.end - sel.start : 0,
    cursor: w.cursor,
  }
}

export function toRecorderState(w: WaveFrames): RecorderState {
  const sel = w.selection
  return {
    hasWave: w.hasWave,
    rate: w.rate,
    length: w.length,
    cursor: w.cursor,
    selStart: sel ? sel.start : 0,
    selEnd: sel ? sel.end - 1 : -1,
  }
}

/** Effects whose id isn't their name in lower case with dashes. */
const NAME_OVERRIDES: Record<string, string> = {
  dynamics: 'Dynamics Processing',
  dtmf: 'DTMF Signals',
  silence: 'Generate Silence',
}

const kebab = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** The command name a script records for an effect, or null when the effects list has no such effect. */
export function effectCommandName(id: string, effects: readonly ScriptEffect[]): string | null {
  const override = NAME_OVERRIDES[id]
  if (override !== undefined) return override
  return effects.find((e) => kebab(e.name) === id)?.name ?? null
}

/** A recorded step for one effect run: its name and its settings as one JSON parameter. */
export function effectEntry(step: EffectStep, effects: readonly ScriptEffect[]): RecordedEntry | null {
  const command = effectCommandName(step.effect, effects)
  if (command === null) return null
  return { command, params: [JSON.stringify({ effect: step.effect, params: step.params })] }
}

/** Reads the settings an effect step recorded, or null when they aren't the ones `effectEntry` writes. */
export function readEffectParams(params: readonly string[]): EffectStep | null {
  if (params.length !== 1) return null
  try {
    const parsed: unknown = JSON.parse(params[0])
    if (typeof parsed !== 'object' || parsed === null) return null
    const preset = checkPreset({ ...parsed, name: 'script' })
    return { effect: preset.effect, params: preset.params } as EffectStep
  } catch {
    return null
  }
}

/**
 * A recorded step for an app action: its script command name, or null when scripts have none for it. Generate
 * Silence records when its dialog runs the effect, with its settings, so the action itself adds no step.
 */
export function actionEntry(
  action: ActionName,
  effects: readonly ScriptEffect[],
  effectCommands: Readonly<Record<string, ActionName>>,
): RecordedEntry | null {
  if (action === 'generate-silence') return null
  const built = scriptCommandName(action)
  if (built !== null) return { command: built, params: [] }
  const found = effects.find((e) => effectCommands[`${e.menu} > ${e.name}`] === action)
  return found ? { command: found.name, params: [] } : null
}

export interface ScriptHostDeps {
  state(): ScriptHostState
  select(start: number, end: number): void
  alert(message: string): void
  effects: readonly ScriptEffect[]
  /** Effect list entries that run an app action, by `<menu> > <name>`. */
  effectCommands: Readonly<Record<string, ActionName>>
  /** Whether the action can run now. */
  canRun(action: ActionName): boolean
  /** Runs the action, and resolves when it is done when it returns a promise. */
  runAction(action: ActionName): void | Promise<void>
  runStep(step: EffectStep): Promise<void>
  /** Opens the effect's dialog and resolves when it closes. Rejects when the effect has no dialog. */
  openEffect(name: string): Promise<void>
}

/** Actions that finish on their own, without a dialog or a window. */
const UNATTENDED_ACTIONS: ReadonlySet<ActionName> = new Set<ActionName>([
  'cut',
  'copy',
  'paste',
  'delete',
  'silence',
  'trim',
  'reverse',
  'invert',
  'undo',
  'edit-left',
  'edit-right',
  'edit-both',
])

const refuse = (name: string) => new Error(`${name} needs its dialog, which a batch can't answer.`)

/** Host deps for runs with nobody to answer a dialog, such as a batch: a command that would open one fails instead. */
export function unattended(d: ScriptHostDeps): ScriptHostDeps {
  return {
    ...d,
    runAction(action) {
      if (!UNATTENDED_ACTIONS.has(action)) throw refuse(scriptCommandName(action) ?? action)
      return d.runAction(action)
    },
    openEffect: (name) => Promise.reject(refuse(name)),
  }
}

const lastSegment = (name: string) => name.slice(name.lastIndexOf('\\') + 1).trim()

/** The host a ScriptPlayer drives. A command name is a built-in, an effect, or rejected. */
export function createScriptHost(d: ScriptHostDeps): ScriptHost {
  const runAction = (name: string, action: ActionName) => {
    if (!d.canRun(action)) throw new Error(`${name} isn't available right now.`)
    return d.runAction(action)
  }
  return {
    state: d.state,
    select: d.select,
    alert: d.alert,
    async run(command, params, pause) {
      const name = lastSegment(command)
      const recorded = pause ? null : readEffectParams(params)
      if (recorded) return d.runStep(recorded)
      const action = scriptCommandAction(name)
      if (action !== null) return runAction(name, action)
      const lower = name.toLowerCase()
      const effect = d.effects.find((e) => e.name.toLowerCase() === lower)
      if (!effect) throw new Error(`This command isn't in the app: ${command}.`)
      const commandAction = d.effectCommands[`${effect.menu} > ${effect.name}`]
      if (commandAction !== undefined) return runAction(effect.name, commandAction)
      return d.openEffect(effect.name)
    },
  }
}

/** What one dialog a script step opened did before it closed: started an effect, or changed the wave itself. */
export interface DialogWatch {
  /** The dialog started an effect; `done` resolves true when it ran to the end. */
  ran(done: Promise<boolean>): void
  /** The dialog changed the wave without an effect run. */
  changed(): void
  /** Resolves once the dialog's effect is done. Rejects when it failed, was cancelled, or nothing ran. */
  settle(name: string): Promise<void>
}

export function createDialogWatch(): DialogWatch {
  let done: Promise<boolean> | null = null
  let changed = false
  return {
    ran: (p) => {
      done = p
    },
    changed: () => {
      changed = true
    },
    async settle(name) {
      if (done) {
        if (!(await done)) throw new Error(`${name} was cancelled or failed.`)
        return
      }
      if (!changed) throw new Error(`${name} closed without running.`)
    },
  }
}
