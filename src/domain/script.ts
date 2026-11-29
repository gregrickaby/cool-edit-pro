/** Cool Edit Pro's script (.scp) collections: a line-based text format, read leniently and written as Cool Edit does. */

export const SCRIPT_MAX_BYTES = 4 * 1024 * 1024
export const SCRIPT_MAX_SCRIPTS = 1000
export const SCRIPT_MAX_STEPS = 10000

export type ScriptMode = 1 | 2 | 4

/** `to` is absent for "none at". Positions are in frames of the sample rate `rate`, or of a wave `scaled` frames long. */
export type ScriptSelection = { from: number; to?: number; scaled?: number; rate?: number }

/** `params` are the numbered values after `cmd:`; `extra` keeps Data and unknown lines verbatim, in order. */
export type ScriptStep = { selection?: ScriptSelection; command: string; params: string[]; extra: string[] }

export type Script = { title: string; description: string[]; mode: ScriptMode; steps: ScriptStep[] }

export type ScriptCollection = { title?: string; scripts: Script[] }

const SELECTION_TAIL = '(?: scaled (-?\\d+))?(?: SR (-?\\d+))?'
const NONE_AT = new RegExp(`^none at (-?\\d+)${SELECTION_TAIL}$`)
const RANGE = new RegExp(`^(-?\\d+) to (-?\\d+)${SELECTION_TAIL}$`)

function integer(text: string, what: string): number {
  const n = Number(text)
  if (!Number.isSafeInteger(n)) throw new Error(`The script has a bad ${what}: ${text}.`)
  return n
}

function parseSelection(rest: string): ScriptSelection {
  const text = rest.trim()
  const none = NONE_AT.exec(text)
  const range = none ? null : RANGE.exec(text)
  const m = none ?? range
  if (!m) throw new Error(`The script has a bad selection: ${text}.`)
  const offset = none ? 0 : 1
  const selection: ScriptSelection = { from: integer(m[1], 'selection position') }
  if (range) selection.to = integer(m[2], 'selection position')
  if (m[2 + offset] !== undefined) selection.scaled = integer(m[2 + offset], 'scaled length')
  if (m[3 + offset] !== undefined) selection.rate = integer(m[3 + offset], 'sample rate')
  return selection
}

function parseMode(rest: string): ScriptMode {
  const text = rest.trim()
  if (text === '1') return 1
  if (text === '2') return 2
  if (text === '4') return 4
  throw new Error(`The script has a bad mode: ${text}. Use 1, 2 or 4.`)
}

/** Reads a script collection from text with LF or CRLF line ends. Throws on text or counts over the limits and on a bad mode or selection. */
export function parseCollection(text: string): ScriptCollection {
  if (text.length > SCRIPT_MAX_BYTES)
    throw new Error(`The file is larger than ${SCRIPT_MAX_BYTES / 1024 / 1024} MB, so it isn’t a script file.`)
  const collection: ScriptCollection = { scripts: [] }
  let script: Script | null = null
  let step: ScriptStep | null = null
  let openForCmd = false
  let inData = false

  const newStep = (current: Script): ScriptStep => {
    if (current.steps.length >= SCRIPT_MAX_STEPS)
      throw new Error(`A script has more than ${SCRIPT_MAX_STEPS} steps, so it isn’t read.`)
    const next: ScriptStep = { command: '', params: [], extra: [] }
    current.steps.push(next)
    inData = false
    return next
  }

  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const trimmed = line.trim()
    if (trimmed === '') {
      openForCmd = false
      continue
    }
    if (trimmed.startsWith('Title:')) {
      if (collection.scripts.length >= SCRIPT_MAX_SCRIPTS)
        throw new Error(`The file has more than ${SCRIPT_MAX_SCRIPTS} scripts, so it isn’t read.`)
      script = { title: trimmed.slice(6).trim(), description: [], mode: 1, steps: [] }
      collection.scripts.push(script)
      step = null
      openForCmd = false
      continue
    }
    if (!script) {
      if (trimmed.startsWith('Collection:') && collection.title === undefined && collection.scripts.length === 0) {
        collection.title = trimmed.slice(11).trim()
      }
      continue
    }
    if (trimmed.startsWith('End:')) {
      script = null
      step = null
      openForCmd = false
    } else if (trimmed.startsWith('Mode:')) script.mode = parseMode(trimmed.slice(5))
    else if (trimmed.startsWith('Description:')) script.description.push(trimmed.slice(12).trim())
    else if (trimmed.startsWith('Selected:')) {
      step = newStep(script)
      step.selection = parseSelection(trimmed.slice(9))
      openForCmd = true
    } else if (trimmed.startsWith('cmd:')) {
      if (!(step && openForCmd)) step = newStep(script)
      step.command = trimmed.slice(4).trim()
      openForCmd = false
    } else {
      if (!step) step = newStep(script)
      openForCmd = false
      const numbered = /^\d+:/.exec(line)
      if (trimmed.startsWith('Data')) {
        inData = true
        step.extra.push(line)
      } else if (numbered && !inData && step.command !== '') {
        const value = line.slice(numbered[0].length)
        step.params.push(value.startsWith(' ') ? value.slice(1) : value)
      } else step.extra.push(line)
    }
  }
  return collection
}

function selectionText(s: ScriptSelection): string {
  let out = s.to === undefined ? `Selected: none at ${s.from}` : `Selected: ${s.from} to ${s.to}`
  if (s.scaled !== undefined) out += ` scaled ${s.scaled}`
  if (s.rate !== undefined) out += ` SR ${s.rate}`
  return out
}

/** Writes a collection with CRLF line ends: a blank line before each record, then `End:` for each script. */
export function writeCollection(c: ScriptCollection): string {
  const lines: string[] = []
  if (c.title !== undefined) lines.push(`Collection: ${c.title}`)
  for (const script of c.scripts) {
    lines.push('', `Title: ${script.title}`)
    for (const d of script.description) lines.push(`Description: ${d}`)
    lines.push(`Mode: ${script.mode}`)
    for (const step of script.steps) {
      if (step.command === '' && step.params.length > 0) throw new Error('A script step has parameters but no command.')
      lines.push('')
      if (step.selection) lines.push(selectionText(step.selection))
      if (step.command !== '') lines.push(`cmd: ${step.command}`)
      step.params.forEach((p, i) => lines.push(`${i + 1}: ${p}`))
      lines.push(...step.extra)
    }
    const last = script.steps[script.steps.length - 1]
    const closesOnSelection = last && last.selection && last.command === '' && last.extra.length === 0
    if (!closesOnSelection) lines.push('')
    lines.push('End:')
  }
  return lines.map((l) => `${l}\r\n`).join('')
}

export type ScaleTarget = {
  mode: ScriptMode
  rate: number
  length: number
  selStart: number
  cursor: number
  relative: boolean
  /** The length a scaled position is stretched against; the wave's `length` when absent. */
  scaleBase?: number
}

/**
 * Maps a step's selection onto the target wave as the player does, in frames. `end` is the last frame, so a
 * "none at" selection has `end = start - 1`. Scaled positions truncate toward zero, as Cool Edit's float-to-int does.
 */
export function scaleSelection(sel: ScriptSelection, target: ScaleTarget): { start: number; end: number } {
  const { mode, length } = target
  const clamped = mode === 2 || mode === 4
  const scale = (x: number): number => {
    if (clamped && sel.scaled) return Math.trunc((x * (target.scaleBase ?? length)) / sel.scaled)
    if (sel.rate) return Math.trunc((x * target.rate) / sel.rate)
    return x
  }
  const offset = mode === 4 ? target.selStart : mode === 2 && target.relative ? target.cursor : 0
  const outside = (n: number) => n < 0 || n >= length

  if (sel.to === undefined) {
    let start = scale(sel.from)
    if (clamped) {
      start += offset
      if (outside(start)) start = length - 1
      if (start < 0) start = 0
    }
    return { start, end: start - 1 }
  }
  let start = scale(sel.from)
  let end = scale(sel.to + 1) - 1
  if (clamped) {
    start += offset
    end += offset
    if (outside(end)) end = length - 1
    if (outside(start)) start = length - 1
  }
  return { start, end }
}

/** Picks the mode a script recorded now gets: 1 with no wave, 4 over a selection, else 2. */
export function scriptModeFor(state: { hasWave: boolean; hasSelection: boolean }): ScriptMode {
  if (!state.hasWave) return 1
  return state.hasSelection ? 4 : 2
}
