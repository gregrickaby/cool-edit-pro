// Owns the Scripts window and the host a script plays through, and waits for the dialogs a script step opens.
// main.ts builds it with the session, the actions and the file adapters.

import { canGenerate, canRunEffects, enabledActions, type ActionName } from '../../application/actions.ts'
import {
  createDialogWatch,
  createScriptHost,
  effectCommandName,
  toHostState,
  toRecorderState,
  type DialogWatch,
  type ScriptHostDeps,
  type WaveFrames,
} from '../../application/script-host.ts'
import type { ScriptRecorder } from '../../application/script-recorder.ts'
import type { ScriptStore } from '../../application/script-store.ts'
import type { Session } from '../../application/session.ts'
import { isGeneratorChain, type EffectStep } from '../../domain/settings.ts'
import type { Script } from '../../domain/script.ts'
import type { DialogHandle } from '../dialog.ts'
import { openScripts, type ScriptsSession, type ScriptsWindow } from './scripts-dialog.ts'
import { SCRIPT_EDIT_VIEW_ONLY, SCRIPT_PREFS_KEY, parseScriptPrefs, serializeScriptPrefs } from './scripts-model.ts'

export interface ScriptsControllerDeps {
  store: ScriptStore
  recorder: ScriptRecorder
  session: ScriptsSession
  actionState: () => ReturnType<Session['actionState']>
  effects: ScriptHostDeps['effects']
  effectCommands: ScriptHostDeps['effectCommands']
  waveFrames: () => WaveFrames
  multitrackShown: () => boolean
  act: (name: ActionName) => void
  /** Selects frames start to end, inclusive; an end before the start places the cursor. */
  select: (start: number, end: number) => void
  alert: (message: string) => void
  prompt: (message: string, initial: string) => string | null
  /** Runs a chain and resolves true when it finished. */
  runProcess: (steps: readonly EffectStep[], label: string) => Promise<boolean>
  openSilenceDialog: () => DialogHandle
  openEffectDialog: (name: string) => DialogHandle | null
  pickFile: (accept: string, maxBytes: number) => Promise<{ name: string; bytes: Uint8Array } | null>
  download: (fileName: string, text: string) => void
  storage: Pick<Storage, 'getItem' | 'setItem'>
  openBatch: (script: Script) => void
  setStatus: (text: string) => void
}

export interface ScriptsController {
  /** Host deps for the Scripts window and for Batch Process. */
  hostDeps: ScriptHostDeps
  /** What the open dialog did, for the dialogs a script step opened. Does nothing when no script waits. */
  watch: Pick<DialogWatch, 'ran' | 'changed'>
  openWindow: () => void
  /** Redraws the Scripts window if one is open. */
  refresh: () => void
}

export function createScriptsController(deps: ScriptsControllerDeps): ScriptsController {
  let scriptsWindow: ScriptsWindow | null = null
  let dialogWatch: DialogWatch | null = null

  function storedText(key: string): string | null {
    try {
      return deps.storage.getItem(key)
    } catch {
      return null
    }
  }

  /**
   * Opens a dialog for a script step and resolves once the effect it started is done. The dialogs close before they
   * run their effect, so the watch settles a tick after the close.
   */
  function waitForDialog(name: string, open: () => DialogHandle | null): Promise<void> {
    const watch = createDialogWatch()
    dialogWatch = watch
    return new Promise<void>((resolve, reject) => {
      const dialog = open()
      if (!dialog) {
        dialogWatch = null
        return reject(new Error(`This command isn't in the app: ${name}.`))
      }
      dialog.onClose(() =>
        setTimeout(() => {
          if (dialogWatch === watch) dialogWatch = null
          watch.settle(name).then(resolve, reject)
        }),
      )
    })
  }

  const hostDeps: ScriptHostDeps = {
    state: () => toHostState(deps.waveFrames()),
    select: deps.select,
    alert: deps.alert,
    effects: deps.effects,
    effectCommands: deps.effectCommands,
    canRun: (action) => {
      if (deps.multitrackShown()) throw new Error(SCRIPT_EDIT_VIEW_ONLY)
      return enabledActions(deps.actionState())[action]
    },
    runAction: (action) =>
      action === 'generate-silence' ? waitForDialog('Generate Silence', deps.openSilenceDialog) : deps.act(action),
    runStep: async (step) => {
      if (deps.multitrackShown()) throw new Error(SCRIPT_EDIT_VIEW_ONLY)
      if (!(isGeneratorChain([step]) ? canGenerate : canRunEffects)(deps.actionState()))
        throw new Error('There is no wave to run this on.')
      const name = effectCommandName(step.effect, deps.effects) ?? step.effect
      if (!(await deps.runProcess([step], name))) throw new Error(`${name} was cancelled or failed.`)
    },
    openEffect: (name) => {
      if (deps.multitrackShown()) return Promise.reject(new Error(SCRIPT_EDIT_VIEW_ONLY))
      return waitForDialog(name, () => deps.openEffectDialog(name))
    },
  }
  const host = createScriptHost(hostDeps)

  function openWindow() {
    scriptsWindow?.handle.close()
    scriptsWindow = openScripts({
      store: deps.store,
      recorder: deps.recorder,
      session: deps.session,
      host,
      prefs: parseScriptPrefs(storedText(SCRIPT_PREFS_KEY)),
      savePrefs: (prefs) => {
        try {
          deps.storage.setItem(SCRIPT_PREFS_KEY, serializeScriptPrefs(prefs))
        } catch {
          // Storage is blocked, so the checks last until the page closes.
        }
      },
      recorderState: () => toRecorderState(deps.waveFrames()),
      pickFile: deps.pickFile,
      download: deps.download,
      prompt: deps.prompt,
      status: deps.setStatus,
      batch: deps.openBatch,
      refreshOpen: () => scriptsWindow?.refresh(),
    })
  }

  return {
    hostDeps,
    watch: {
      ran: (done) => dialogWatch?.ran(done),
      changed: () => dialogWatch?.changed(),
    },
    openWindow,
    refresh: () => scriptsWindow?.refresh(),
  }
}
