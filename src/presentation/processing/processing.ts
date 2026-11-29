// Runs an effect chain or a multi-input effect on the open file with the processing dialog, the busy cursor, the status
// line and script recording. main.ts builds it with the session and the callbacks that reach the rest of the page.

import { canGenerate, canRunEffects } from '../../application/actions.ts'
import type { Session } from '../../application/session.ts'
import { errorText } from '../../domain/error-text.ts'
import type { MultiStep } from '../../domain/multi.ts'
import { isGeneratorChain, type EffectStep } from '../../domain/settings.ts'
import type { openProcessing } from './processing-dialog.ts'

export interface ProcessingDeps<S> {
  session: Pick<Session, 'actionState' | 'runEffect' | 'runMulti' | 'busy'>
  /** The busy cursor wrapper from `createBusy`. */
  busy: <T>(work: () => Promise<T>) => Promise<T>
  openProcessing: typeof openProcessing
  stopPlayback: () => void
  setStatus: (text: string) => void
  updateButtons: () => void
  render: () => void
  /** The frame after the last one on screen. */
  viewEnd: () => number
  /** The crossfade for the output's edges, or undefined for none. */
  crossfadeMs: () => number | undefined
  /** Ends the running batch, when there is one. */
  abortBatch: () => void
  /** The script recorder's view of the wave, taken before a run starts. */
  scriptState: () => S
  /** Records each step of a finished run as a script line, against the state taken before it. */
  recordSteps: (steps: readonly EffectStep[], before: S) => void
}

export interface Processing {
  /** Runs the steps on the open wave. Resolves true when they ran to the end, false when cancelled, failed, or not run. */
  run: (steps: readonly EffectStep[], label: string) => Promise<boolean>
  /** Runs a multi-input effect on stored files. Resolves true when it ran to the end, false otherwise. */
  runMulti: (
    step: MultiStep,
    sourceIds: readonly string[],
    outputNames: readonly string[],
    label: string,
  ) => Promise<boolean>
}

export function createProcessing<S>(deps: ProcessingDeps<S>): Processing {
  const { session, busy, setStatus } = deps

  async function run(steps: readonly EffectStep[], label: string): Promise<boolean> {
    if (!(isGeneratorChain(steps) ? canGenerate : canRunEffects)(session.actionState())) return false
    const before = deps.scriptState()
    let ok = false
    deps.stopPlayback()
    setStatus(`${label}…`)
    const abort = new AbortController()
    // During a batch, Cancel on a step's progress ends the batch too, since this dialog covers the batch's own.
    const dialog = deps.openProcessing(label, () => {
      abort.abort()
      deps.abortBatch()
    })
    try {
      const ms = await busy(() => {
        const running = session.runEffect(steps, {
          signal: abort.signal,
          onProgress: dialog.progress,
          viewEnd: deps.viewEnd(),
          crossfadeMs: deps.crossfadeMs(),
        })
        deps.updateButtons()
        return running
      })
      if (abort.signal.aborted) setStatus(`${label} cancelled.`)
      else if (ms !== null) {
        setStatus(`${label} done in ${Math.round(ms)} ms.`)
        ok = true
      }
    } catch (e) {
      setStatus(`${label} failed: ${errorText(e)}`)
    } finally {
      dialog.close()
    }
    if (ok) deps.recordSteps(steps, before)
    deps.render()
    return ok
  }

  async function runMulti(
    step: MultiStep,
    sourceIds: readonly string[],
    outputNames: readonly string[],
    label: string,
  ): Promise<boolean> {
    if (session.busy) return false
    let ok = false
    deps.stopPlayback()
    setStatus(`${label}…`)
    const abort = new AbortController()
    const dialog = deps.openProcessing(label, () => abort.abort())
    try {
      const out = await busy(() => {
        const running = session.runMulti(step, sourceIds, outputNames, { signal: abort.signal })
        deps.updateButtons()
        return running
      })
      if (abort.signal.aborted) setStatus(`${label} cancelled.`)
      else if (out) {
        setStatus(`${label} done in ${Math.round(out.elapsedMs)} ms.`)
        ok = true
      }
    } catch (e) {
      setStatus(`${label} failed: ${errorText(e)}`)
    } finally {
      dialog.close()
    }
    deps.render()
    return ok
  }

  return { run, runMulti }
}
