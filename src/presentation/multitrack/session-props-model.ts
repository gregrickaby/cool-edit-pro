// The view logic of Advanced Session Properties (Cool Edit's property sheet, dialogs 363, 783, 780, 781 and 782) and
// of Customize Metronome Time Signature (723): the frame and pages, the ids on each tab, the General tab's offset
// text, and the Metronome tab's signature list and fields. No DOM here, so it runs in Node tests.

import {
  BUILT_IN_SIGNATURES,
  MAX_PATTERN,
  MAX_SIGNATURE_NAME,
  NOTE_LEN_RANGE,
  clampMetronome,
  parsePattern,
  type Metronome,
  type Signature,
} from '../../domain/metronome.ts'
import type { Control, DialogTemplate } from '../cool-edit-ui.ts'
import { DIALOG_TEMPLATES } from '../dialog-templates.ts'
import { atof, atoi, formatG } from '../edit-dialogs/edit-tempo-model.ts'
import { formatTimeAs, parseTimeAs, type TimeFormat } from '../waveform.ts'
import type { Tempo } from '../../domain/tempo.ts'

/** The tabs in Cool Edit's order, each with the template that holds its controls. */
export const SESSION_TABS = [
  { id: 'general', label: 'General', page: 'app/363' },
  { id: 'mixing', label: 'Mixing', page: 'app/783' },
  { id: 'tempo', label: 'Tempo', page: 'app/780' },
  { id: 'metronome', label: 'Metronome', page: 'app/781' },
  { id: 'notes', label: 'Notes', page: 'app/782' },
] as const

export type SessionTab = (typeof SESSION_TABS)[number]['id']

/** Ids of the frame's own controls. The pages never use them. */
export const SESSION_FRAME_ID = { ok: 1, cancel: 2, help: 222, tab: 9000 } as const

const VISIBLE_CHILD = 0x50000000
const TAB_STOP = 0x00010000
const DEFAULT_PUSH = 1
const DIALOG_STYLE = 2160591040
const UNNAMED = 65535
const PAGE_ID_STRIDE = 100000

const push = (id: number, x: number, y: number, text: string): Control => [
  'PUSH',
  id,
  x,
  y,
  50,
  14,
  text,
  VISIBLE_CHILD | TAB_STOP | (id === SESSION_FRAME_ID.ok ? DEFAULT_PUSH : 0),
]

/** The dialog without its pages: a tab control, OK, Cancel and Help, sized for the 245 x 102 pages. */
export function sessionFrame(): DialogTemplate {
  const tabHeight = 102 + 19
  const buttons = 4 + tabHeight + 4
  return {
    caption: 'Advanced Session Properties',
    w: 261,
    h: buttons + 14 + 6,
    style: DIALOG_STYLE,
    font: { size: 8, face: 'MS Sans Serif' },
    controls: [
      ['SysTabControl32', SESSION_FRAME_ID.tab, 4, 4, 253, tabHeight, 'Tab1', VISIBLE_CHILD | TAB_STOP],
      push(SESSION_FRAME_ID.ok, 99, buttons, 'OK'),
      push(SESSION_FRAME_ID.cancel, 153, buttons, 'Cancel'),
      push(SESSION_FRAME_ID.help, 207, buttons, 'Help'),
    ],
  }
}

/**
 * The page templates in tab order. The dialog finds a control by id, so a named id that an earlier tab already
 * uses moves to `tab index * 100000 + id` on the later tab. `idMap` gives each tab's ids as they end up.
 */
export function renumberPages(pages: readonly DialogTemplate[]): { pages: DialogTemplate[]; ids: Map<string, number> } {
  const seen = new Set<number>()
  const ids = new Map<string, number>()
  const out = pages.map((page, i) => {
    const own = new Set<number>()
    const controls = page.controls.map((c): Control => {
      const id = c[1]
      if (id === UNNAMED) return c
      own.add(id)
      const next = seen.has(id) ? i * PAGE_ID_STRIDE + id : id
      ids.set(`${i}/${id}`, next)
      return next === id ? c : ([c[0], next, ...c.slice(2)] as Control)
    })
    for (const id of own) seen.add(id)
    return { ...page, controls }
  })
  return { pages: out, ids }
}

const dialogTemplate = (key: string): DialogTemplate => {
  const t = DIALOG_TEMPLATES[key]
  if (!t) throw new Error(`There is no dialog named "${key}".`)
  return t
}

const renumbered = renumberPages(SESSION_TABS.map((t) => dialogTemplate(t.page)))

/** The pages of the dialog, with colliding ids renumbered. */
export const sessionPages = (): DialogTemplate[] => renumbered.pages

/** A control's id on `tab` as the dialog has it, given its id in Cool Edit's template. */
export function sessionId(tab: SessionTab, templateId: number): number {
  const index = SESSION_TABS.findIndex((t) => t.id === tab)
  return renumbered.ids.get(`${index}/${templateId}`) ?? templateId
}

/** The control ids of each tab, in Cool Edit's numbering. */
export const GENERAL_ID = { offset: 3524, format: 3658, key: 3090, formatButton: 3088 } as const
export const MIXING_ID = {
  bits16: 3426,
  bits32: 3427,
  panLog: 3518,
  panSine: 3519,
  masterPre: 3520,
  masterPost: 3521,
  setDefault: 3088,
} as const
export const TEMPO_TAB_ID = {
  bpm: 3525,
  beatsPerBar: 3526,
  beatLength: 3532,
  ticks: 3527,
  beatAt: 3528,
  reset: 3091,
  startMs: 3529,
} as const
export const METRONOME_ID = {
  enable: 3036,
  soundSet: 3089,
  outputTo: 2021,
  volume: 3524,
  signature: 3090,
  addCustom: 3126,
  delete: 3127,
  pattern: 3530,
  beats: 3531,
  noteLen: 3532,
} as const
export const NOTES_ID = { text: 3525 } as const
export const CUSTOM_SIGNATURE_ID = { name: 3531, pattern: 3530, beatsPerBar: 3526, noteLen: 3527 } as const

/** The Key for Voiced Loops list: none, then C to B. */
export const KEY_NAMES: readonly string[] = ['(none)', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const FRAME_RATES: Partial<Record<TimeFormat, number>> = { cd75: 75, smpte30: 30, smpte25: 25, smpte24: 24 }

/** The time format the SMPTE offset is written in: Bars and Beats reads as decimal, which needs no tempo. */
const offsetFormat = (format: TimeFormat): TimeFormat => (format === 'bars' ? 'decimal' : format)

/** The note under the SMPTE offset: the format's name and its pattern, on two lines. */
export function formatDescription(format: TimeFormat, customFps: number): string {
  const f = offsetFormat(format)
  switch (f) {
    case 'decimal':
      return 'Decimal\n(hh:mm:ss.ddd)'
    case 'samples':
      return 'Samples\n(n)'
    case 'smpte-drop':
      return 'SMPTE Drop (29.97 fps)\n(hh:mm:ss:ff)'
    case 'smpte2997':
      return 'SMPTE 29.97 fps\n(hh:mm:ss:ff)'
    default:
      return `SMPTE ${f === 'custom' ? customFps : (FRAME_RATES[f] ?? 30)} fps\n(hh:mm:ss:ff)`
  }
}

/** Where the offset's text gets its format and rate. */
export interface OffsetContext {
  format: TimeFormat
  customFps: number
  sampleRate: number
  tempo: Tempo
}

/** The SMPTE Start Time Offset as text in the session's time format. */
export function offsetText(ms: number, o: OffsetContext): string {
  const frames = (Math.max(0, ms) * o.sampleRate) / 1000
  return formatTimeAs(offsetFormat(o.format), frames, o.sampleRate, o.customFps, o.tempo)
}

/** The offset in ms for text in the session's time format, or `fallback` when the text isn't a time. */
export function offsetFromText(text: string, o: OffsetContext, fallback: number): number {
  const frames = parseTimeAs(offsetFormat(o.format), text, o.sampleRate, o.customFps, o.tempo)
  return frames === null || !Number.isFinite(frames) ? fallback : Math.max(0, (frames * 1000) / o.sampleRate)
}

/** The built-in signatures, then the custom ones, then the session's own when it is neither. */
export function signatureList(custom: readonly Signature[], current: Metronome): Signature[] {
  const list = [...BUILT_IN_SIGNATURES, ...custom]
  if (!list.some((s) => s.name === current.signature)) {
    list.push({
      name: current.signature,
      pattern: current.pattern,
      beatsPerBar: parsePattern(current.pattern).length,
      noteLen: current.noteLen,
    })
  }
  return list
}

/** What the Pattern, beats and note length boxes show for a signature. */
export function signatureFields(s: Signature): { pattern: string; beats: string; noteLen: string } {
  return { pattern: s.pattern, beats: formatG(s.beatsPerBar), noteLen: formatG(s.noteLen) }
}

/** Whether Delete applies to a signature: the built-in ones, and the session's own that is in no list, stay. */
export const canDeleteSignature = (name: string, custom: readonly Signature[]): boolean =>
  custom.some((s) => s.name === name)

/** What the Metronome tab holds when OK is pressed. */
export interface MetronomeFields {
  enabled: boolean
  soundSet: number
  outDev: number
  volume: string
  signature: string
  pattern: string
  noteLen: string
}

/** The metronome OK keeps: the fields held to their limits, the volume and note length read as Cool Edit does. */
export function metronomeFromFields(f: MetronomeFields, base: Metronome): Metronome {
  const noteLen = atoi(f.noteLen)
  return clampMetronome({
    ...base,
    enabled: f.enabled,
    soundSet: f.soundSet,
    outDev: f.outDev,
    volumeDb: atof(f.volume),
    signature: f.signature,
    pattern: f.pattern,
    noteLen: noteLen < NOTE_LEN_RANGE.min ? base.noteLen : noteLen,
  })
}

/** The volume box's text. */
export const volumeText = (db: number): string => formatG(db)

/** What Add Custom's dialog holds. */
export interface CustomSignatureFields {
  name: string
  pattern: string
  beatsPerBar: string
  noteLen: string
}

export const MAX_CUSTOM_SIGNATURES = 99

/** A new custom signature from the dialog's fields, or the message that says what is wrong. */
export function customSignature(
  f: CustomSignatureFields,
  existing: readonly Signature[],
): { signature: Signature } | { error: string } {
  const name = f.name.trim()
  if (name === '') return { error: 'Enter a name for the signature.' }
  if (name.length > MAX_SIGNATURE_NAME) return { error: `A name holds at most ${MAX_SIGNATURE_NAME} characters.` }
  if (name.includes('~')) return { error: 'A name can not hold a ~.' }
  if (BUILT_IN_SIGNATURES.some((s) => s.name.toLowerCase() === name.toLowerCase()))
    return { error: 'That name belongs to a built-in signature.' }
  if (f.pattern.length > MAX_PATTERN) return { error: `A pattern holds at most ${MAX_PATTERN} characters.` }
  if (!/^[0-3 ]*[0-3][0-3 ]*$/.test(f.pattern)) return { error: 'A pattern holds 0, 1, 2 and 3, and spaces.' }
  const beatsPerBar = atoi(f.beatsPerBar)
  if (beatsPerBar < 1 || beatsPerBar > 64) return { error: 'Beats per bar is 1 to 64.' }
  const noteLen = atoi(f.noteLen)
  if (noteLen < NOTE_LEN_RANGE.min || noteLen > NOTE_LEN_RANGE.max) return { error: 'Beat length is 1 to 64.' }
  const others = existing.filter((s) => s.name.toLowerCase() !== name.toLowerCase())
  if (others.length >= MAX_CUSTOM_SIGNATURES) return { error: 'There is no room for another signature.' }
  return { signature: { name, pattern: f.pattern, beatsPerBar, noteLen } }
}

/** The custom list with `s` added, or in place of the one of the same name. */
export function withSignature(custom: readonly Signature[], s: Signature): Signature[] {
  const i = custom.findIndex((c) => c.name.toLowerCase() === s.name.toLowerCase())
  return i < 0 ? [...custom, s] : custom.map((c, j) => (j === i ? s : c))
}

/** The custom signatures as the text the browser keeps. */
export const customSignaturesToJson = (custom: readonly Signature[]): string => JSON.stringify(custom)

/** The custom signatures from stored text. Entries that don't check out are left out. */
export function parseCustomSignatures(text: string | null): Signature[] {
  if (!text) return []
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(v)) return []
  const out: Signature[] = []
  for (const e of v.slice(0, MAX_CUSTOM_SIGNATURES)) {
    if (typeof e !== 'object' || e === null) continue
    const o = e as Record<string, unknown>
    if (typeof o.name !== 'string' || typeof o.pattern !== 'string') continue
    const r = customSignature(
      {
        name: o.name,
        pattern: o.pattern,
        beatsPerBar: String(o.beatsPerBar),
        noteLen: String(o.noteLen),
      },
      out,
    )
    if ('signature' in r) out.push(r.signature)
  }
  return out
}
