// The view logic of a track's effects rack (Cool Edit's dialog 649, Real Time Effects Configuration): the list of
// effects to pick from and the edits to the rack. The app picks an effect with its settings as a preset, since the
// rack has no settings pages yet.

import { MAX_TRACK_FX, type TrackFx } from '../../domain/multitrack.ts'
import type { Preset } from '../../domain/presets.ts'
import { GENERATOR_IDS, type EffectStep } from '../../domain/settings.ts'

export const EFFECTS_RACK_ID = {
  ok: 1,
  available: 3065,
  add: 3088,
  remove: 2040,
  moveUp: 3126,
  moveDown: 2043,
  current: 3339,
} as const

/** An effect id as a title: `fft-filter` is FFT Filter. */
export function effectTitle(id: string): string {
  return id
    .split('-')
    .map((w) => (w === 'fft' || w === 'eq' || w === 'dtmf' ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

/** The rack entries to pick from: every preset but the generators', named by effect and preset, in that order. */
export function availableFx(presets: readonly Preset[]): TrackFx[] {
  return presets
    .filter((p) => !GENERATOR_IDS.has(p.effect))
    .map((p) => {
      const { name, ...step } = p
      return { name: `${effectTitle(p.effect)}: ${name}`, step: step as EffectStep }
    })
    .toSorted((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The rack with `fx` added at the end, or unchanged when it is full. */
export const addFx = (rack: readonly TrackFx[], fx: TrackFx): TrackFx[] =>
  rack.length >= MAX_TRACK_FX ? [...rack] : [...rack, fx]

/** The rack without the entry at `index`. */
export const removeFx = (rack: readonly TrackFx[], index: number): TrackFx[] => rack.filter((_, i) => i !== index)

/** The rack with the entry at `index` moved `by` places (-1 up, 1 down). Returns the rack and where the entry went. */
export function moveFx(rack: readonly TrackFx[], index: number, by: -1 | 1): { rack: TrackFx[]; index: number } {
  const to = index + by
  const next = [...rack]
  if (index < 0 || index >= rack.length || to < 0 || to >= rack.length) return { rack: next, index }
  ;[next[index], next[to]] = [next[to], next[index]]
  return { rack: next, index: to }
}
