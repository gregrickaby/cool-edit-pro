// View math for the Multitrack View: track and block geometry, the texts on the track controls and blocks, and the
// block colours, as Cool Edit draws them.

import { sharedGroup, type EnvelopePoint, type Track, type WaveBlock } from '../../domain/multitrack.ts'
import { editSelection, TIME_FORMATS, type SelectionField, type TimeFormat, type View } from '../waveform.ts'

/** A track's height in Cool Edit's default track zoom, separator included. */
export const TRACK_PITCH = 83

/** The tracks Cool Edit fits in the track area at its first vertical zoom. */
export const VISIBLE_TRACKS = 8
const MIN_TRACK_PITCH = 30

/** A track's height with its separator, for a track area `height` px tall: an eighth of it, as Cool Edit sizes them. */
export const trackPitch = (height: number) =>
  height > 1 ? Math.max(MIN_TRACK_PITCH, Math.floor(height / VISIBLE_TRACKS)) : TRACK_PITCH
/** The light line, gap and dark line under each track. */
export const TRACK_SEPARATOR = 5
/** The track controls panel's width. */
export const CONTROLS_WIDTH = 112

/** The window title's name for a session: its `.ses` file name without the extension, or `Untitled`. */
export function sessionTitle(name: string | undefined): string {
  return name ? name.replace(/\.ses$/i, '') : 'Untitled'
}

/** `x` printed with up to 9 decimals and the trailing zeros cut, as Cool Edit prints volumes and pans. */
export function formatNumber(x: number): string {
  if (Math.abs(x) < 2.3283419642175937e-10) return '0'
  const sign = x < 0 ? '-' : ''
  const text = (Math.abs(x) + 4.656683928435187e-10).toFixed(10).slice(0, -1)
  return sign + text.replace(/\.?0+$/, '')
}

export const volumeText = (db: number) => `V ${formatNumber(db)}`

/** The track's pan button: Pan 0 at center, else L or R and the amount. */
export const panText = (pan: number) => (pan === 0 ? 'Pan 0' : `${pan < 0 ? 'L' : 'R'} ${formatNumber(Math.abs(pan))}`)

/** The line under a block's name: its volume and pan when either is more than 0.01 off zero. */
export function blockLabel(b: WaveBlock): string {
  const parts: string[] = []
  if (Math.abs(b.volumeDb) > 0.01) parts.push(`V ${formatNumber(b.volumeDb)}`)
  if (Math.abs(b.pan) > 0.01) parts.push(`P ${formatNumber(b.pan)}`)
  return parts.join(', ')
}

// Cool Edit truncates v × 255 in extended precision, where hue 140's green lands on 85 rather than a hair under it.
const hex = (v: number) =>
  Math.trunc(Math.min(255, Math.max(0, v * 255 + 1e-9)))
    .toString(16)
    .padStart(2, '0')

/** HLS to `#rrggbb`: hue 0..255 as 1.5° steps, lightness and saturation out of 240. */
export function hlsColor(hue: number, lightness: number, saturation: number): string {
  const h = ((hue * 1.5) % 360) / 360
  const l = lightness / 240
  const s = saturation / 240
  if (s === 0) return `#${hex(l).repeat(3)}`
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s
  const m1 = 2 * l - m2
  const channel = (t: number) => {
    const x = ((t % 1) + 1) % 1
    if (x < 1 / 6) return m1 + (m2 - m1) * x * 6
    if (x < 0.5) return m2
    if (x < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - x) * 6
    return m1
  }
  return `#${hex(channel(h + 1 / 3))}${hex(channel(h))}${hex(channel(h - 1 / 3))}`
}

export interface BlockColors {
  background: string
  /** The centre and channel lines. */
  line: string
  wave: string
  dark: string
  mid: string
}

/** A block's colours from its hue, selected or not; a muted block takes fixed greys. */
export function blockColors(hue: number, selected: boolean, muted: boolean): BlockColors {
  const c = (l: number, s: number) => hlsColor(hue, l, s)
  const mid = selected ? c(90, 80) : c(90, 62)
  if (muted) {
    return selected
      ? { background: '#323232', line: '#d4d4d4', wave: '#d2d2d2', dark: '#282828', mid }
      : { background: '#3c3c3c', line: '#808080', wave: '#7a7a7a', dark: '#444444', mid }
  }
  return selected
    ? { background: c(30, 235), line: c(195, 210), wave: c(182, 230), dark: c(25, 210), mid }
    : { background: c(80, 77), line: c(130, 36), wave: c(135, 62), dark: c(48, 46), mid }
}

/** The y of a track's top, with the tracks scrolled up by `scrollPx`. */
export const trackTop = (track: number, scrollPx: number, pitch = TRACK_PITCH) => track * pitch - scrollPx

/** The track under `y`, or -1 past the first or last of `count` tracks. */
export function trackAt(y: number, scrollPx: number, count: number, pitch = TRACK_PITCH): number {
  const t = Math.floor((y + scrollPx) / pitch)
  return t >= 0 && t < count ? t : -1
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Where a block on `track` draws: across its frames in the view, down the track but its separator. */
export function blockRect(b: WaveBlock, track: number, view: View, scrollPx: number, pitch = TRACK_PITCH): Rect {
  const x = (b.start - view.start) / view.spp
  return { x, y: trackTop(track, scrollPx, pitch), w: b.length / view.spp, h: pitch - TRACK_SEPARATOR }
}

export interface Lane {
  top: number
  height: number
}

/**
 * A block's channel lanes, from its top: one, or two halves for stereo. Each ends on the block's dark line. A block whose
 * source isn't loaded has no channels and gets no lanes.
 */
export function lanes(height: number, channels: number): Lane[] {
  if (channels < 1) return []
  if (channels < 2) return [{ top: 0, height }]
  const half = Math.floor(height / 2)
  return [
    { top: 0, height: half },
    { top: half, height: height - half },
  ]
}

/** An envelope's y (0..1) as pixels down a block, held clear of the bottom row so its shadow shows. */
export const envelopePx = (y: number, height: number) => Math.min(height - 2, Math.round((1 - y) * height))

/** The y (0..1) a point dragged to pixel `py` down a block of `height` gets: Cool Edit keeps 2 px clear at each edge. */
export const envelopeYAt = (py: number, height: number) => Math.min(1, Math.max(0, (height - py - 2) / (height - 4)))

/**
 * The index of the envelope point nearest (`x`, `y`) within `radius` pixels on both axes, or -1. `xOf` and `yOf` place
 * a point's frame and y in pixels.
 */
export function envelopePointAt(
  points: readonly EnvelopePoint[],
  xOf: (frame: number) => number,
  yOf: (y: number) => number,
  x: number,
  y: number,
  radius: number,
): number {
  let best = -1
  let bestDistance = Infinity
  points.forEach((p, i) => {
    const dx = Math.abs(xOf(p.frame) - x)
    const dy = Math.abs(yOf(p.y) - y)
    if (dx > radius || dy > radius) return
    const d = dx + dy
    if (d < bestDistance) {
      best = i
      bestDistance = d
    }
  })
  return best
}

/** The frames the horizontal view spans when zoomed out: the session, or a minute when it is shorter. */
export const sessionExtent = (frames: number, sampleRate: number) => Math.max(frames, sampleRate * 60)

/** How far the tracks scroll before the last one reaches the bottom. */
export const maxScroll = (count: number, pitch: number, height: number) => Math.max(0, count * pitch - height)

/** A menu label with its `%d` filled in with the 1-based current track. */
export const fillTrackNumber = (label: string, currentTrack: number) => label.replace('%d', String(currentTrack + 1))

/** A menu label with its `%d` filled in: the empty track for Mix Down to Empty Track, else the current track. An empty track of -1 (none) shows 0, as Cool Edit does. */
export const fillMenuLabel = (label: string, currentTrack: number, emptyTrack: number) =>
  fillTrackNumber(label, label.includes('Empty Track') ? emptyTrack : currentTrack)

/** The Sel boxes' begin, end and length in frames: the time range, or the cursor with no end and a length of 0. */
export function selectionFields(
  range: { start: number; end: number } | null,
  cursor: number,
): { begin: number; end: number | null; length: number } {
  return range
    ? { begin: range.start, end: range.end, length: range.end - range.start }
    : { begin: cursor, end: null, length: 0 }
}

/** The time selection and cursor after a time typed into one Sel box. An empty range clears it and leaves the cursor there. */
export function typedSelection(
  field: SelectionField,
  frames: number,
  range: { start: number; end: number } | null,
  cursor: number,
): { range: { start: number; end: number } | null; cursor: number } {
  const r = editSelection(field, Math.max(0, frames), range, cursor)
  const start = Math.min(r.start, r.end)
  const end = Math.max(r.start, r.end)
  return { range: start === end ? null : { start, end }, cursor: start }
}

/** One row of the block right-click menu: an action to run, or a separator. */
export type BlockMenuRow = { id: string; label: string; enabled: boolean; checked: boolean } | '-'

/**
 * The right-click menu of the selected blocks, after Cool Edit's SingleWave and MultipleWaves menus, with the items
 * the app has: each id is the action it runs. Mute and Lock in Time are checked when every block has them on, and
 * Trim, Cut, Adjust Boundaries and the Crossfades need a time range. The menu has no submenus, so the four Crossfade
 * items follow a greyed label. Align Left and Right show only with more than one block.
 */
export function blockMenuRows(selected: readonly WaveBlock[], hasRange: boolean): BlockMenuRow[] {
  const many = selected.length > 1
  const any = selected.length > 0
  const row = (id: string, label: string, enabled = any, checked = false): BlockMenuRow => ({
    id,
    label,
    enabled,
    checked,
  })
  return [
    row('mixdown-selected', 'Mix Down to File'),
    row('mixdown-selected-mono', 'Mix Down to File (Mono)'),
    '-',
    row('group-blocks', 'Group Blocks', many, sharedGroup(selected) > 0),
    '-',
    row('crossfade', 'Crossfade', false),
    row('crossfade-linear', 'Linear', any && hasRange),
    row('crossfade-sine', 'Sinusoidal', any && hasRange),
    row('crossfade-log-in', 'Logarithmic In', any && hasRange),
    row('crossfade-log-out', 'Logarithmic Out', any && hasRange),
    row('loop-duplicate', 'Loop Duplicate...'),
    '-',
    row('mute-blocks', many ? 'Mute Blocks' : 'Mute Block', any, any && selected.every((b) => b.mute)),
    row('lock-blocks', 'Lock in Time', any, any && selected.every((b) => b.locked)),
    row('lock-play-only', 'Lock for Play Only', any, any && selected.every((b) => b.playOnly)),
    '-',
    row('split-blocks', 'Split'),
    row('merge-split', 'Merge/Rejoin Split', selected.length === 1),
    ...(many ? [row('align-left-blocks', 'Align Left'), row('align-right-blocks', 'Align Right')] : []),
    row('adjust-boundaries', 'Adjust Boundaries', any && hasRange),
    row('trim-blocks', 'Trim', any && hasRange),
    row('cut-blocks', 'Cut', any && hasRange),
    row('full-blocks', 'Full'),
    '-',
    row('remove-blocks', many ? 'Remove Blocks' : 'Remove Block'),
    '-',
    row('wave-block-props', 'Wave Block Properties...', selected.length === 1),
  ]
}

/** One row of the track right-click menu: an item to pick, or a separator. */
export type TrackMenuRow = { id: string; label: string; enabled: boolean; checked: boolean } | '-'

function trackRow(id: string, label: string, enabled = true, checked = false): TrackMenuRow {
  return { id, label, enabled, checked }
}

/**
 * The right-click menu of a track's controls, after Cool Edit's Track menu. The menu has no submenus, so the four
 * Mix Down to Track (Bounce) items follow a greyed label as plain rows, on when the session has blocks (all) or a
 * block is selected (selected). Effects Settings, Playback Device and Insert/Delete Time aren't built. Mute, Solo and Arm are checked from the track, and Solo Current Track
 * Only is checked when this is the one soloed track.
 */
export function trackMenuRows(
  track: Pick<Track, 'mute' | 'solo' | 'armed'>,
  onlySoloed: boolean,
  bounce: { all: boolean; selected: boolean } = { all: false, selected: false },
): TrackMenuRow[] {
  return [
    trackRow('bounce', 'Mix Down to Track (Bounce)', false),
    trackRow('bounce-all', 'All Waves', bounce.all),
    trackRow('bounce-selected', 'Selected Waves', bounce.selected),
    trackRow('bounce-all-mono', 'All Waves (Mono)', bounce.all),
    trackRow('bounce-selected-mono', 'Selected Waves (Mono)', bounce.selected),
    '-',
    trackRow('track-mute', 'Mute Track', true, track.mute),
    trackRow('track-solo', 'Solo Track', true, track.solo),
    trackRow('track-solo-only', 'Solo Current Track Only', true, onlySoloed),
    trackRow('track-arm', 'Arm Track for Record', true, track.armed),
    '-',
    trackRow('track-info', 'Track Volume...'),
    trackRow('track-info', 'Track Pan...'),
    trackRow('effects-settings', 'Effects Settings...', false),
    trackRow('track-rack', 'Rack Settings...'),
    trackRow('playback-device', 'Playback Device...', false),
    trackRow('track-record-device', 'Recording Device...'),
    '-',
    trackRow('track-eq', 'Track Equalizer...'),
    trackRow('track-info', 'Track Properties...'),
    '-',
    trackRow('select-track-blocks', 'Select All Blocks in Track'),
    trackRow('insert-delete-time', 'Insert/Delete Time...', false),
  ]
}

/** One row of the time ruler's right-click menu: an item to run, or a separator. */
export type RulerMenuRow = { id: string; label: string; enabled: boolean; checked: boolean; radio?: boolean } | '-'

const row = (id: string, label: string, enabled = true, checked = false): RulerMenuRow => ({
  id,
  label,
  enabled,
  checked,
})

/**
 * The right-click menu of the time ruler, after Cool Edit's HRuler menu. The menu has no submenus, so each group
 * follows a greyed label row. Display Time Format items are radios, with the formats the app has enabled. Snapping
 * has the toggles the app has: Cues, Loop Endpoints and Frames are greyed. Zoom to Selection and the two edge zooms
 * need a time range. Edit Tempo opens the session's tempo; Define Custom Frames isn't built.
 */
export function rulerMenuRows(
  format: TimeFormat,
  snapping: { blocks: boolean; rulerCoarse: boolean; rulerFine: boolean },
  hasRange: boolean,
): RulerMenuRow[] {
  return [
    row('format-label', 'Display Time Format', false),
    ...TIME_FORMATS.map((f): RulerMenuRow => ({
      id: `format:${f.id}`,
      label: f.label,
      enabled: f.enabled,
      checked: f.id === format,
      radio: true,
    })),
    '-',
    row('snapping-label', 'Snapping', false),
    row('snap-cues', 'Snap to Cues', false),
    row('snap-ruler-coarse', 'Snap to Ruler (Coarse)', true, snapping.rulerCoarse),
    row('snap-ruler-fine', 'Snap to Ruler (Fine)', true, snapping.rulerFine),
    row('snap-blocks', 'Snap to Blocks', true, snapping.blocks),
    row('snap-loop', 'Snap to Loop Endpoints', false),
    row('snap-frames', 'Snap to Frames (Always)', false),
    '-',
    row('zooming-label', 'Zooming', false),
    row('zoom-in', 'Zoom In'),
    row('zoom-out', 'Zoom Out'),
    row('zoom-fit', 'Zoom Full'),
    row('zoom-sel', 'Zoom to Selection', hasRange),
    row('zoom-left', 'Zoom In to Left', hasRange),
    row('zoom-right', 'Zoom In to Right', hasRange),
    '-',
    row('edit-tempo', 'Edit Tempo...'),
    row('define-custom-frames', 'Define Custom Frames...', false),
  ]
}

/**
 * The ruler tick frames either side of `frame` (rounded, never below 0) for ruler snapping: the time ruler's major
 * ticks every `stepSamples` (coarse), or its minor ticks halfway between them (fine), counted from `origin`, which is the
 * song start in Bars and Beats.
 */
export function rulerTicksNear(frame: number, stepSamples: number, mode: 'coarse' | 'fine', origin = 0): number[] {
  const step = mode === 'fine' ? stepSamples / 2 : stepSamples
  if (!(step > 0)) return []
  const at = origin + Math.floor((frame - origin) / step) * step
  const low = at >= 0 ? at : Math.max(0, at + step)
  return [Math.round(low), Math.round(low + step)]
}
