// The view logic of Scripts & Batch Processing (Cool Edit's dialog 120): its control ids, the script list, which
// buttons are enabled, which mode label is dark, and the three checks kept between runs.

import type { Script, ScriptMode } from '../../domain/script.ts'

export const SCRIPTS_ID = {
  collection: 3077,
  list: 3065,
  openCollection: 3072,
  run: 3066,
  batchRun: 3074,
  editFile: 2015,
  pause: 3036,
  alert: 3037,
  relative: 3101,
  title: 3524,
  record: 3070,
  stop: 3071,
  add: 3073,
  clear: 2017,
  description: 3078,
  fromScratch: 2001,
  currentWave: 2002,
  selection: 2003,
} as const

/** The mode labels by mode: Script Starts from Scratch, Works on Current Wave, Works on Highlighted Selection. */
export const MODE_LABELS: Readonly<Record<ScriptMode, number>> = {
  1: SCRIPTS_ID.fromScratch,
  2: SCRIPTS_ID.currentWave,
  4: SCRIPTS_ID.selection,
}

export const NO_COLLECTION_TEXT = '(none loaded)'
/** Why a script or batch can't run while the Multitrack View shows. */
export const SCRIPT_EDIT_VIEW_ONLY = 'Scripts run in the Edit View. Switch back to it to run this script.'

export const SCRIPT_PREFS_KEY = 'cool-edit-pro-scripts-prefs'

export interface ScriptPrefs {
  pauseAtDialogs: boolean
  alertWhenComplete: boolean
  relativeToCursor: boolean
}

export const DEFAULT_SCRIPT_PREFS: ScriptPrefs = {
  pauseAtDialogs: false,
  alertWhenComplete: false,
  relativeToCursor: false,
}

/** Reads the saved checks. A missing text, bad JSON or a field that isn't a boolean falls back to the default. */
export function parseScriptPrefs(text: string | null): ScriptPrefs {
  const prefs = { ...DEFAULT_SCRIPT_PREFS }
  if (text === null) return prefs
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return prefs
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return prefs
  const o = raw as Record<string, unknown>
  for (const key of Object.keys(prefs) as (keyof ScriptPrefs)[]) {
    if (typeof o[key] === 'boolean') prefs[key] = o[key]
  }
  return prefs
}

export function serializeScriptPrefs(prefs: ScriptPrefs): string {
  return JSON.stringify(prefs)
}

/** Where the New Script group stands: nothing yet, recording, or stopped with a script not yet added. */
export type RecordingPhase = 'idle' | 'recording' | 'stopped'

export interface ScriptsState {
  title: string
  phase: RecordingPhase
  /** The selected script of the open collection, or null. */
  selected: Script | null
  /** The mode the open wave is in now, as `scriptModeFor` gives it. */
  waveMode: ScriptMode
  /** The mode of the script being recorded or waiting to be added. */
  recordedMode: ScriptMode
  /** True while a script runs. */
  playing: boolean
  /** True when a collection is open. */
  hasCollection: boolean
}

export interface ScriptsEnabled {
  record: boolean
  stop: boolean
  add: boolean
  clear: boolean
  run: boolean
  /** Batch Run opens each file as the current wave, so it takes a Works on Current Wave script, whatever is open. */
  batchRun: boolean
  openCollection: boolean
  title: boolean
  download: boolean
}

export function scriptsEnabled(s: ScriptsState): ScriptsEnabled {
  const recording = s.phase === 'recording'
  return {
    record: s.title.trim() !== '' && !recording && !s.playing,
    stop: recording,
    add: s.phase === 'stopped',
    clear: s.phase !== 'idle',
    run: s.selected !== null && s.selected.mode === s.waveMode && !recording && !s.playing,
    batchRun: s.selected !== null && s.selected.mode === 2 && !recording && !s.playing,
    openCollection: !s.playing,
    title: !recording,
    download: s.hasCollection,
  }
}

/** The mode whose label is dark: the recording's while there is one, else the selected script's, else none. */
export function darkMode(s: ScriptsState): ScriptMode | null {
  if (s.phase !== 'idle') return s.recordedMode
  return s.selected ? s.selected.mode : null
}

/** The list's rows: the titles of the open collection's scripts. */
export function scriptTitles(scripts: readonly Script[]): string[] {
  return scripts.map((s) => s.title)
}

/** The description box's text for a script: its lines, one to a row. */
export function descriptionText(script: Script | null): string {
  return script ? script.description.join('\n') : ''
}

/** The description lines for a script from the box's text: no blank lines at either end. */
export function descriptionLines(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** The text of the collection line: its name, or that none is loaded. */
export function collectionText(name: string | null): string {
  return name === null ? NO_COLLECTION_TEXT : name
}

/** What the Open / New Collection prompt's answer means: a new collection's name, or opening a file, or nothing. */
export type CollectionChoice = { kind: 'new'; name: string } | { kind: 'open' } | { kind: 'cancel' }

export function collectionChoice(answer: string | null): CollectionChoice {
  if (answer === null) return { kind: 'cancel' }
  const name = answer.trim()
  return name === '' ? { kind: 'open' } : { kind: 'new', name }
}
