import { errorText } from '../domain/error-text.ts'
import { resolveCommandAlias } from '../domain/script-commands.ts'
import { scaleSelection, scriptModeFor } from '../domain/script.ts'
import type { Script } from '../domain/script.ts'
import type { ScriptHost } from './ports.ts'

export type ScriptPlayOptions = { pauseAtDialogs: boolean; alertWhenComplete: boolean; relativeToCursor: boolean }

export type ScriptPlayResult = { ok: boolean; stopped?: true }

const WRONG_MODE_TITLE = 'Script in wrong mode'

/** Runs a script's steps in order through a host, one at a time. */
export class ScriptPlayer {
  #host: ScriptHost
  #options: ScriptPlayOptions
  #stopped = false

  constructor(host: ScriptHost, options: ScriptPlayOptions) {
    this.#host = host
    this.#options = options
  }

  /** Stops the running script before its next step. */
  stop(): void {
    this.#stopped = true
  }

  /** Plays `script`. Resolves `{ ok: false }` on a mode mismatch or a failed step, and `stopped` after `stop()`. */
  async play(script: Script): Promise<ScriptPlayResult> {
    this.#stopped = false
    const first = this.#host.state()
    const current = scriptModeFor(first)
    if (current !== script.mode) {
      this.#host.alert(`${WRONG_MODE_TITLE}. ${wrongModeMessage(script.mode)}`)
      return { ok: false }
    }
    const { selStart, selLength, cursor } = first
    for (let i = 0; i < script.steps.length; i++) {
      if (this.#stopped) return { ok: false, stopped: true }
      const step = script.steps[i]
      const state = this.#host.state()
      if (step.selection && state.hasWave) {
        const scaleBase = script.mode === 4 ? selLength : undefined
        const { start, end } = scaleSelection(step.selection, {
          mode: script.mode,
          rate: state.rate,
          length: state.length,
          selStart,
          cursor,
          relative: this.#options.relativeToCursor,
          scaleBase,
        })
        this.#host.select(start, end)
      }
      if (step.command === '') continue
      const name = resolveCommandAlias(step.command)
      try {
        await this.#host.run(name, step.params, this.#options.pauseAtDialogs)
      } catch (e) {
        const reason = errorText(e)
        this.#host.alert(`The script stopped at step ${i + 1}, ${name}. ${reason}`)
        return { ok: false }
      }
    }
    if (this.#options.alertWhenComplete) this.#host.alert('You finished the script.')
    return { ok: true }
  }
}

function wrongModeMessage(mode: 1 | 2 | 4): string {
  if (mode === 1) return 'Close the current wave before you run this script.'
  if (mode === 2) return 'This script only works on an entire wave. Clear the selection first.'
  return 'This script only works on a highlighted selection. Select a range first.'
}
