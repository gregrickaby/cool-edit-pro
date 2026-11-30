// The window's toggles and selections that Cool Edit keeps between runs, saved as one JSON text in localStorage.
// Anything missing or invalid falls back to its default, field by field.

import {
  FREQUENCY_ANALYSIS_WINDOWS,
  clampFrequencyAnalysisSettings,
  frequencyAnalysisDefaults,
  type FrequencyAnalysisSettings,
} from '../domain/frequency-analysis.ts'
import {
  clampPhaseAnalysisSettings,
  defaultPhaseAnalysisSettings,
  type PhaseAnalysisSettings,
} from '../domain/phase-analysis.ts'
import { PHASE_MODES } from './analysis/phase-analysis-model.ts'
import { parseTheme, type ThemeId } from './shell/theme-model.ts'

export const UI_PREFS_KEY = 'cool-edit-pro-ui'

export type EditChannelPref = 'left' | 'right' | 'both'
export type OrganizerTab = 'files' | 'effects' | 'favorites'

export const EDIT_CHANNELS: readonly EditChannelPref[] = ['left', 'right', 'both']
export const ORGANIZER_TABS: readonly OrganizerTab[] = ['files', 'effects', 'favorites']

export interface EnvelopePrefs {
  volume: boolean
  pan: boolean
  edit: boolean
}

export interface SnapPrefs {
  blocks: boolean
  rulerCoarse: boolean
  rulerFine: boolean
}

export interface FrequencyPrefs extends FrequencyAnalysisSettings {
  /** The view list's value. */
  view: number
  advanced: boolean
}

export interface PhasePrefs extends PhaseAnalysisSettings {
  /** Cool Edit's MS flag, which Spin keeps. */
  midSide: boolean
}

export interface UiPrefs {
  envelopes: EnvelopePrefs
  snapping: SnapPrefs
  editChannel: EditChannelPref
  organizerTab: OrganizerTab
  frequency: FrequencyPrefs
  phase: PhasePrefs
  theme: ThemeId
}

export const defaultUiPrefs: UiPrefs = {
  envelopes: { volume: false, pan: false, edit: false },
  snapping: { blocks: true, rulerCoarse: false, rulerFine: false },
  editChannel: 'both',
  organizerTab: 'files',
  frequency: { ...frequencyAnalysisDefaults, view: 2, advanced: false },
  phase: { ...defaultPhaseAnalysisSettings, midSide: false },
  theme: 'classic',
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
function pick<T extends string>(v: unknown, allowed: readonly T[], d: T): T {
  return allowed.includes(v as T) ? (v as T) : d
}
const rec = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {})

const PHASE_MODE_VALUES = PHASE_MODES.map((m) => m.mode)

/** Reads saved text, or null for none. Never throws. */
export function parseUiPrefs(text: string | null): UiPrefs {
  let root: Record<string, unknown> = {}
  try {
    if (text) root = rec(JSON.parse(text))
  } catch {
    root = {}
  }
  const d = defaultUiPrefs
  const env = rec(root.envelopes)
  const snap = rec(root.snapping)
  const f = rec(root.frequency)
  const p = rec(root.phase)
  const fd = d.frequency
  const pd = d.phase
  const rulerCoarse = bool(snap.rulerCoarse, d.snapping.rulerCoarse)
  const view = f.view
  return {
    envelopes: {
      volume: bool(env.volume, d.envelopes.volume),
      pan: bool(env.pan, d.envelopes.pan),
      edit: bool(env.edit, d.envelopes.edit),
    },
    snapping: {
      blocks: bool(snap.blocks, d.snapping.blocks),
      rulerCoarse,
      // Coarse and fine exclude each other.
      rulerFine: rulerCoarse ? false : bool(snap.rulerFine, d.snapping.rulerFine),
    },
    editChannel: pick(root.editChannel, EDIT_CHANNELS, d.editChannel),
    organizerTab: pick(root.organizerTab, ORGANIZER_TABS, d.organizerTab),
    frequency: {
      ...clampFrequencyAnalysisSettings({
        fftSize: num(f.fftSize, fd.fftSize),
        window: pick(f.window, FREQUENCY_ANALYSIS_WINDOWS, fd.window),
        referenceDb: num(f.referenceDb, fd.referenceDb),
        linearView: bool(f.linearView, fd.linearView),
      }),
      view: typeof view === 'number' && Number.isInteger(view) && view >= 0 && view < 16 ? view : fd.view,
      advanced: bool(f.advanced, fd.advanced),
    },
    phase: {
      ...clampPhaseAnalysisSettings({
        mode: pick(p.mode, PHASE_MODE_VALUES, pd.mode),
        normalize: bool(p.normalize, pd.normalize),
        samples: num(p.samples, pd.samples),
        spinRate: num(p.spinRate, pd.spinRate),
      }),
      midSide: bool(p.midSide, pd.midSide),
    },
    theme: parseTheme(root.theme),
  }
}

export function serializeUiPrefs(prefs: UiPrefs): string {
  return JSON.stringify(prefs)
}

/** The saved prefs, or the defaults without storage. */
export function loadUiPrefs(): UiPrefs {
  try {
    return parseUiPrefs(localStorage.getItem(UI_PREFS_KEY))
  } catch {
    return parseUiPrefs(null)
  }
}

export function saveUiPrefs(prefs: UiPrefs): void {
  try {
    localStorage.setItem(UI_PREFS_KEY, serializeUiPrefs(prefs))
  } catch {
    // Storage can be blocked. The setting still holds for this visit.
  }
}
