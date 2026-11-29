import type { Script, ScriptMode, ScriptSelection, ScriptStep } from '../domain/script.ts'
import { scriptModeFor } from '../domain/script.ts'

/** The open wave as the recorder sees it, in frames. A selection exists when `selEnd >= selStart`. */
export type RecorderState = {
  rate: number
  length: number
  selStart: number
  selEnd: number
  cursor: number
  hasWave: boolean
}

export type RecordedEntry = { command: string; params: string[] }

const NO_SELECTION_COMMANDS = new Set(['New', 'Previous Wave', 'Next Wave'])

type Bounds = { start: number; end: number }

function hasSelection(s: RecorderState): boolean {
  return s.hasWave && s.selEnd >= s.selStart
}

/** Records the commands the user runs into a script, with a `Selected:` line whenever the selection changed. */
export class ScriptRecorder {
  #title = ''
  #mode: ScriptMode = 1
  #origin = 0
  #scaledMode4 = 0
  #steps: ScriptStep[] = []
  #last: Bounds | null = null
  #active = false

  get active(): boolean {
    return this.#active
  }

  get mode(): ScriptMode {
    return this.#mode
  }

  /** Starts a script. Mode 4 positions are relative to the selection at this moment. */
  start(title: string, state: RecorderState): void {
    const selected = hasSelection(state)
    this.#title = title
    this.#mode = scriptModeFor({ hasWave: state.hasWave, hasSelection: selected })
    this.#origin = this.#mode === 4 ? state.selStart : 0
    this.#scaledMode4 = selected ? state.selEnd - state.selStart + 1 : 0
    this.#steps = []
    this.#last = this.#bounds(state)
    this.#active = true
  }

  #bounds(state: RecorderState): Bounds {
    if (!state.hasWave) return { start: 0, end: -1 }
    const selected = hasSelection(state)
    const start = Math.max(selected ? state.selStart : state.cursor, this.#origin)
    const end = selected ? Math.max(state.selEnd, this.#origin) : -1
    return { start, end }
  }

  #selection(state: RecorderState, b: Bounds): ScriptSelection {
    const sel: ScriptSelection = { from: b.start - this.#origin }
    if (b.end >= 0) sel.to = b.end - this.#origin
    if (this.#mode === 4) sel.scaled = this.#scaledMode4
    else if (this.#mode === 2) sel.scaled = state.length
    if (state.hasWave) sel.rate = state.rate
    return sel
  }

  /** Adds a command. The selection is written first when it differs from the last one written. */
  record(entry: RecordedEntry, state: RecorderState): void {
    if (!this.#active) return
    const bounds = this.#bounds(state)
    const unchanged = this.#last !== null && this.#last.start === bounds.start && this.#last.end === bounds.end
    const step: ScriptStep = { command: entry.command, params: [...entry.params], extra: [] }
    if (!unchanged && !NO_SELECTION_COMMANDS.has(entry.command)) {
      step.selection = this.#selection(state, bounds)
      this.#last = bounds
    }
    if (step.selection === undefined && step.command === '') return
    this.#steps.push(step)
  }

  /** Ends the recording and returns the script. `description` lines come from the caller. */
  stop(description: string[] = []): Script {
    this.#active = false
    return { title: this.#title, description: [...description], mode: this.#mode, steps: this.#steps }
  }
}
