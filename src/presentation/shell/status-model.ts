// The status bar's fields and formatting, and which deck parts are shown. All pure.

export type FieldId = 'cursor' | 'format' | 'size-k' | 'size-time' | 'free-k' | 'free-time' | 'modifiers'
export type PanelId = 'transport' | 'zoom' | 'time' | 'selview' | 'meters' | 'status'

/** The status fields in Cool Edit's order, with the labels of its right-click menu. */
export const STATUS_FIELDS: { id: FieldId; label: string }[] = [
  { id: 'cursor', label: 'Data Under Cursor' },
  { id: 'format', label: 'Sample Format' },
  { id: 'size-k', label: 'File Size (K)' },
  { id: 'size-time', label: 'File Size (time)' },
  { id: 'free-k', label: 'Free Space (K)' },
  { id: 'free-time', label: 'Free Space (time)' },
  { id: 'modifiers', label: 'Keyboard Modifiers' },
]

export interface Layout {
  panels: Record<PanelId, boolean>
  fields: Record<FieldId, boolean>
}

export const DEFAULT_LAYOUT: Layout = {
  panels: { transport: true, zoom: true, time: true, selview: true, meters: true, status: true },
  fields: {
    cursor: true,
    format: true,
    'size-k': true,
    'size-time': false,
    'free-k': true,
    'free-time': false,
    modifiers: false,
  },
}

/** Cool Edit command ids for the Window Toggles buttons and the View menu items. */
export const COMMAND_PANELS: Record<number, PanelId> = {
  728: 'transport',
  734: 'zoom',
  729: 'time',
  730: 'selview',
  469: 'meters',
  468: 'status',
  659: 'status',
}

export interface Modifiers {
  ctrl: boolean
  shift: boolean
  alt: boolean
}

export function togglePanel(layout: Layout, id: PanelId): Layout {
  return { ...layout, panels: { ...layout.panels, [id]: !layout.panels[id] } }
}

export function toggleField(layout: Layout, id: FieldId): Layout {
  return { ...layout, fields: { ...layout.fields, [id]: !layout.fields[id] } }
}

/** The modifier keys held in a keyboard event. */
export function modifiersFrom(
  _previous: Modifiers,
  e: { ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
): Modifiers {
  return { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }
}

/** "44100 · 16-bit · Stereo". */
export function formatFormat(sampleRateHz: number, bits: number, channels: number): string {
  return `${sampleRateHz} · ${bits}-bit · ${channels === 1 ? 'Mono' : 'Stereo'}`
}

/** Bytes as "308 K" below 1 MB, then "42.03 MB" or "6.10 GB". */
export function formatBytes(bytes: number): string {
  const mb = bytes / 1024 ** 2
  if (mb < 1) return `${Math.round(bytes / 1024)} K`
  if (mb < 1024) return `${mb.toFixed(2)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

/** Seconds as minutes:seconds.milliseconds, with no limit on the minutes: "680:44.736". */
export function formatLongTime(seconds: number): string {
  const ms = Math.round(Math.max(0, seconds) * 1000)
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${m}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
}

/** "R: -15dB @ 0:02:57:49": the channel (stereo only), the level, and the time as h:mm:ss:hundredths. */
export function formatCursorData(amp: number, seconds: number, channel?: 'L' | 'R'): string {
  const db = amp > 0 ? Math.round(20 * Math.log10(amp)) || 0 : null
  const level = db === null ? '-inf dB' : `${db}dB`
  const cs = Math.floor(Math.max(0, seconds) * 100 + 1e-6)
  const h = Math.floor(cs / 360000)
  const m = Math.floor((cs % 360000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  const time = `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(cs % 100).padStart(2, '0')}`
  return `${channel ? `${channel}: ` : ''}${level} @ ${time}`
}

export function serializeLayout(layout: Layout): string {
  return JSON.stringify(layout)
}

function pick<K extends string>(defaults: Record<K, boolean>, saved: unknown): Record<K, boolean> {
  const src = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {}
  const out = { ...defaults }
  for (const key of Object.keys(defaults) as K[]) if (typeof src[key] === 'boolean') out[key] = src[key]
  return out
}

/** Reads a saved layout. Any entry that is missing or not a boolean keeps its default. */
export function parseLayout(json: string | null): Layout {
  if (!json) return DEFAULT_LAYOUT
  try {
    const data: unknown = JSON.parse(json)
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return DEFAULT_LAYOUT
    const { panels, fields } = data as { panels?: unknown; fields?: unknown }
    return { panels: pick(DEFAULT_LAYOUT.panels, panels), fields: pick(DEFAULT_LAYOUT.fields, fields) }
  } catch {
    return DEFAULT_LAYOUT
  }
}
