// The Settings dialog's frame and prefs, and the device list rules. No DOM here, so it runs in Node tests.

import type { RecordMode } from '../../application/session.ts'
import { dialogs } from '../cool-edit-ui.ts'
import type { Control, DialogTemplate } from '../cool-edit-ui.ts'
import { OMITTED_SETTINGS, OMITTED_SETTING_TEXTS } from '../web-omissions.ts'

/** The Settings tabs in Cool Edit's order, each with the template that holds its controls. */
export const SETTINGS_TABS = [
  { label: 'General', page: 'app/692' },
  { label: 'System', page: 'app/693' },
  { label: 'Colors', page: 'app/694' },
  { label: 'Display', page: 'app/695' },
  { label: 'Data', page: 'app/696' },
  { label: 'Multitrack', page: 'app/697' },
] as const

/** Ids of the frame's own controls. The pages never use them. */
export const FRAME_ID = { ok: 1, cancel: 2, help: 222, tab: 9000 } as const

/** Settings controls the app honors. Each id is on one page only. */
export const SETTING_ID = {
  liveUpdate: 3104,
  autoScroll: 3105,
  centerLines: 3614,
  symmetricDither: 3644,
  // Show Grid Lines (3613) and Show Boundary Lines (3611) share their ids with Colors page checks, so
  // `settingsPages` renumbers them.
  gridLines: 303613,
  boundaryLines: 303611,
  cursorArrow: 3640,
  cursorIBeam: 3641,
  highlightAfterPaste: 303,
  undoEnabled: 1002,
  undoLevels: 3527,
  selectView: 3642,
  selectEntire: 3643,
  resumeAbort: 2001,
  resumeEnter: 2002,
  resumeImmediate: 2003,
  customFps: 3525,
  boundaryDb: 3251,
  crossfadeEdits: 3265,
  crossfadeMs: 3268,
  smoothDelete: 3103,
  selTransparency: 3560,
  selInvert: 3612,
  saveScheme: 3232,
  deleteScheme: 3233,
  colorScheme: 3234,
  colorElements: 3216,
  colorSwatch: 3211,
  changeColor: 3248,
} as const

/** Labels of live settings, left enabled with them. */
export const LIVE_LABEL_IDS = [3171, 3649, 2063, 2066, 3250, 3252, 3267, 3647]

/** Settings the app already does, shown checked and greyed. */
export const FIXED_ON_IDS = [3482]

const VISIBLE_CHILD = 0x50000000
const TAB_STOP = 0x00010000
const DEFAULT_PUSH = 1
const DIALOG_STYLE = 2160591040
const UNNAMED = 65535

const push = (id: number, x: number, text: string): Control => [
  'PUSH',
  id,
  x,
  202,
  50,
  14,
  text,
  VISIBLE_CHILD | TAB_STOP | (id === FRAME_ID.ok ? DEFAULT_PUSH : 0),
]

/** The Settings dialog without its pages: a tab control, OK, Cancel, and Help. It's sized for the 306 x 175 pages. */
export function settingsFrame(): DialogTemplate {
  return {
    caption: 'Settings',
    w: 322,
    h: 222,
    style: DIALOG_STYLE,
    font: { size: 8, face: 'MS Sans Serif' },
    controls: [
      ['SysTabControl32', FRAME_ID.tab, 4, 4, 314, 194, 'Tab1', VISIBLE_CHILD | TAB_STOP],
      push(FRAME_ID.ok, 160, 'OK'),
      push(FRAME_ID.cancel, 214, 'Cancel'),
      push(FRAME_ID.help, 268, 'Help'),
    ],
  }
}

const PAGE_ID_STRIDE = 100000

/**
 * The Settings page templates in tab order. The dialog finds a control by id, so a named id that an earlier tab
 * already uses moves to `tab index * 100000 + id` on the later tab. With `omit`, the controls in `web-omissions.ts`
 * are left out.
 */
export function settingsPages(pages: Record<string, DialogTemplate> = dialogs, omit = true): DialogTemplate[] {
  const seen = new Set<number>()
  const out: DialogTemplate[] = []
  SETTINGS_TABS.forEach((tab, i) => {
    const page = pages[tab.page] ?? { caption: '', w: 0, h: 0, style: 0, controls: [] }
    const own = new Set<number>()
    const controls = page.controls.map((c): Control => {
      const id = c[1]
      if (id === UNNAMED) return c
      own.add(id)
      return seen.has(id) ? ([c[0], i * PAGE_ID_STRIDE + id, ...c.slice(2)] as Control) : c
    })
    for (const id of own) seen.add(id)
    const kept = omit
      ? controls.filter((c) => !OMITTED_SETTINGS.has(c[1]) && !OMITTED_SETTING_TEXTS.has(c[6]))
      : controls
    out.push({ ...page, controls: kept })
  })
  return out
}

/** Every named control id on the Settings pages, once each. */
export function settingsPageIds(pages: Record<string, DialogTemplate> = dialogs): number[] {
  const ids = new Set<number>()
  for (const page of settingsPages(pages)) for (const c of page.controls) if (c[1] !== UNNAMED) ids.add(c[1])
  return [...ids]
}

/** The ids to grey out: every page control except the ones the app honors. */
export function greyedIds(pages: Record<string, DialogTemplate> = dialogs): number[] {
  const live = new Set<number>([...Object.values(SETTING_ID), ...LIVE_LABEL_IDS])
  return settingsPageIds(pages).filter((id) => !live.has(id))
}

/** Display preferences the Settings dialog changes. */
export interface DisplayPrefs {
  /** Draw a take on the wave, or on the armed tracks, while it records. */
  liveUpdate: boolean
  /** Scroll the view to keep the play cursor on screen during playback and recording. */
  autoScroll: boolean
  /** Draw the line at zero amplitude. */
  centerLines: boolean
  /** Round to the nearest step when quantizing, instead of truncating. Cool Edit's `DitheringSymmetric`. */
  symmetricDither: boolean
  /** Draw the lines at the amplitude ruler's marks. */
  gridLines: boolean
  /** Draw the lines at full scale. */
  boundaryLines: boolean
  /** The mouse cursor over the waveform, away from the L and R zones. */
  mouseCursor: 'arrow' | 'ibeam'
  /** Select the pasted audio after a paste. */
  highlightAfterPaste: boolean
  undoEnabled: boolean
  /** Most undo steps kept, 1 to 999. */
  undoLevels: number
  /** What an effect runs on when nothing is selected: the frames on screen or the whole file. Cool Edit's `DefSelRange`. */
  defaultSelection: 'view' | 'entire'
  /**
   * After a manual scroll or zoom during playback: stop auto-scrolling until the next play, resume once the play
   * cursor is on screen, or resume at once. Cool Edit's `AutoScrollResume` (0, 4 and 2).
   */
  autoScrollResume: 'abort' | 'enter' | 'immediate'
  /** Frames a second of the Custom Frames time format, 1 to 32767. Cool Edit's `TimeCodeFrames`. */
  customFps: number
  /** The boundary lines' level in dB of full scale, -120 to 0. Cool Edit's `BoundaryLine`. */
  boundaryDb: number
  /** Crossfade an effect's output into the audio around it. Cool Edit's `AutoCrossfade`. */
  crossfadeEdits: boolean
  /** The crossfade length, 0 to 1000 ms. Cool Edit's `AutoCrossfadeSize`. */
  crossfadeMs: number
  /**
   * Fill the join of a cut or delete as one click. Cool Edit's `SmoothDelete`. Its ms box (`SmoothDeleteSize`) isn't
   * read on that path, so it stays greyed.
   */
  smoothDelete: boolean
  /** The wave view's colors, as `#rrggbb`. The Colors tab's Waveform list. */
  colors: WaveColors
  /** The Selection Highlight color the selection colors were mixed from. Cool Edit's `_Sel`. */
  selHighlight: string
  /** How much of the wave shows through the highlight, 0 to 100 %, or -1 to invert. Cool Edit's `STWa`. */
  selTransparency: number
  /** The color schemes the user saved, after Cool Edit's, as name and scheme string. */
  userSchemes: [name: string, values: string][]
}

export const DEFAULT_DISPLAY_PREFS: DisplayPrefs = {
  liveUpdate: true,
  autoScroll: true,
  centerLines: true,
  symmetricDither: true,
  gridLines: true,
  boundaryLines: true,
  mouseCursor: 'ibeam',
  highlightAfterPaste: false,
  undoEnabled: true,
  undoLevels: 50,
  defaultSelection: 'entire',
  autoScrollResume: 'enter',
  customFps: 30,
  boundaryDb: -1,
  crossfadeEdits: true,
  crossfadeMs: 5,
  smoothDelete: true,
  colors: {
    wave: '#84d35a',
    waveBg: '#000000',
    waveBound: '#fdfdfe',
    waveCenter: '#84d35a',
    waveGrid: '#002f00',
    waveSelBg: '#394349',
    waveSel: '#adcfad',
    cursor: '#ffffff',
  },
  selHighlight: '#ffffff',
  selTransparency: 60,
  userSchemes: [],
}

/** The wave view colors the Colors tab sets, each the value of one CSS token. */
export interface WaveColors {
  wave: string
  waveBg: string
  waveBound: string
  waveCenter: string
  waveGrid: string
  waveSelBg: string
  waveSel: string
  cursor: string
}

/** The CSS custom property each color sets. `wave-view.ts` reads them. */
export const COLOR_TOKENS: Readonly<Record<keyof WaveColors, string>> = {
  wave: '--wave',
  waveBg: '--wave-bg',
  waveBound: '--wave-bound',
  waveCenter: '--wave-center',
  waveGrid: '--wave-grid',
  waveSelBg: '--wave-sel-bg',
  waveSel: '--wave-sel',
  cursor: '--cursor',
}

/**
 * The Waveform list in Cool Edit's order, without Cue Start Marker and Cue End Marker, which the app has no use
 * for. Selection Highlight is the `highlight` entry: it mixes the selection colors rather than setting one.
 */
export const COLOR_ELEMENTS: readonly { label: string; key: keyof WaveColors | 'highlight' }[] = [
  { label: 'Waveform Foreground', key: 'wave' },
  { label: 'Waveform Background', key: 'waveBg' },
  { label: 'Boundary Lines', key: 'waveBound' },
  { label: 'Center Lines', key: 'waveCenter' },
  { label: 'Grid Lines', key: 'waveGrid' },
  { label: 'Selection Highlight', key: 'highlight' },
  { label: 'Selection Cursor', key: 'cursor' },
]

/**
 * Cool Edit's built-in color schemes, in the order it adds them to `[Presets\Colors]`, with the keys the app uses.
 * Colors are RRGGBB, and STWa is the selection transparency in hex percent, FFFFFFFF for Invert.
 */
export const COLOR_SCHEMES: readonly (readonly [name: string, values: string])[] = [
  [
    '(Default Scheme)',
    'WvFg=4BF3A7,WvBk=000000,Bndy=EDECEC,Cntr=A90404,GrdL=003500,_Sel=F6F6FF,Curs=FFFF00,STWa=FFFFFFFF',
  ],
  ['XP Blue', 'WvFg=22B893,WvBk=000000,Bndy=754107,Cntr=E85E3C,GrdL=0F0459,_Sel=FFFFFF,Curs=FFFF00,STWa=2D'],
  ['XP Silver', 'WvFg=22B893,WvBk=000000,Bndy=784308,Cntr=E85E3C,GrdL=313030,_Sel=FFFFFF,Curs=FFFF00,STWa=2D'],
  ['XP Olive', 'WvFg=D8B264,WvBk=000000,Bndy=1F5F2F,Cntr=E85E3C,GrdL=491010,_Sel=FFFFFF,Curs=FFFF00,STWa=2D'],
  ['Fire and Brick', 'WvFg=FFCE0C,WvBk=000000,Bndy=DD0000,Cntr=E85E3C,GrdL=59041C,_Sel=FFCD97,Curs=FFFF00,STWa=45'],
  ['Classic Cool', 'WvFg=1AF0AB,WvBk=000000,Bndy=7885A7,Cntr=A53038,GrdL=042C4F,_Sel=FEFEFF,Curs=FFFF00,STWa=FFFFFFFF'],
  [
    'Lipstick and Grapes',
    'WvFg=ED1EC9,WvBk=000000,Bndy=48F744,Cntr=E85E3C,GrdL=0F0459,_Sel=F2DBE8,Curs=FFFF00,STWa=46',
  ],
  ['Seattle Blues', 'WvFg=576AB4,WvBk=000000,Bndy=0013FB,Cntr=E85E3C,GrdL=0F0459,_Sel=F2DBE8,Curs=FFFF00,STWa=3C'],
  ['Midnight', 'WvFg=4FD8D1,WvBk=000000,Bndy=D10571,Cntr=E85E3C,GrdL=102E4E,_Sel=FAFFA5,Curs=FFFF00,STWa=29'],
  ['Periwinkle', 'WvFg=3565D6,WvBk=000000,Bndy=5A1C9F,Cntr=E85E3C,GrdL=0F0459,_Sel=FFC1F9,Curs=FFFF00,STWa=3C'],
  ['CEPro 1.2', 'WvFg=1BF0AB,WvBk=000000,Bndy=6F879F,Cntr=E85E3C,GrdL=042C4F,_Sel=FEFEFF,Curs=FFFF6C,STWa=FFFFFFFF'],
  ['3D', 'WvFg=FE0D0D,WvBk=000000,Bndy=5A1C9F,Cntr=E85E3C,GrdL=0F0459,_Sel=1CFE0A,Curs=FFFF00,STWa=3C'],
  ['Stealth', 'WvFg=13F774,WvBk=000000,Bndy=0013FB,Cntr=E85E3C,GrdL=010B63,_Sel=F2DBE8,Curs=FFFF00,STWa=3C'],
  [
    'Grape, Lime, and Tangerine',
    'WvFg=83F4A2,WvBk=073C2F,Bndy=FFFFFF,Cntr=616161,GrdL=555454,_Sel=F88834,Curs=FFFF00,STWa=5D',
  ],
  ['Dusty Rose', 'WvFg=B2DCA8,WvBk=000000,Bndy=EDECEC,Cntr=A90404,GrdL=003500,_Sel=AFEFFD,Curs=FFFF00,STWa=3A'],
  ['Nature Calls', 'WvFg=C7A043,WvBk=000000,Bndy=B35900,Cntr=804000,GrdL=371C00,_Sel=FFD280,Curs=FFFF00,STWa=3C'],
  ['Arctic Freeze', 'WvFg=0DE0FE,WvBk=000000,Bndy=FFFFFF,Cntr=616161,GrdL=292929,_Sel=FFFFFF,Curs=FFFF00,STWa=3C'],
  ['Midnight Blues', 'WvFg=0C55FF,WvBk=000000,Bndy=FFFFFF,Cntr=FFFFFF,GrdL=0F0459,_Sel=0080FF,Curs=FFFF00,STWa=3C'],
  ['Safari So Good', 'WvFg=D9B732,WvBk=3D2E20,Bndy=804000,Cntr=804000,GrdL=3C1E1E,_Sel=B3B366,Curs=FFFF00,STWa=3C'],
  ['Easy on the Eyes', 'WvFg=73BA51,WvBk=000000,Bndy=FFFFFF,Cntr=FFFFFF,GrdL=003500,_Sel=C6FFFF,Curs=FFFF00,STWa=3C'],
]

const HEX = /^#[0-9a-f]{6}$/

/** True for a `#rrggbb` color in lower case. */
export const isHexColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v)

/** A scheme's values: the colors as `#rrggbb` and the transparency. Keys it doesn't hold are left out. */
export interface ColorScheme {
  wave?: string
  waveBg?: string
  waveBound?: string
  waveCenter?: string
  waveGrid?: string
  cursor?: string
  highlight?: string
  transparency?: number
}

const SCHEME_KEYS: Record<string, keyof ColorScheme> = {
  WvFg: 'wave',
  WvBk: 'waveBg',
  Bndy: 'waveBound',
  Cntr: 'waveCenter',
  GrdL: 'waveGrid',
  Curs: 'cursor',
  _Sel: 'highlight',
  STWa: 'transparency',
}

/** Reads a Cool Edit scheme string, `Key=hex` pairs split by commas. Unknown keys and bad values are skipped. */
export function parseColorScheme(text: string): ColorScheme {
  const out: ColorScheme = {}
  for (const part of text.split(',')) {
    const [k, v = ''] = part.split('=')
    const key = SCHEME_KEYS[k.trim()]
    if (!key || !/^[0-9a-fA-F]{1,8}$/.test(v.trim())) continue
    const n = parseInt(v.trim(), 16)
    if (key === 'transparency') {
      if (n === 0xffffffff) out.transparency = -1
      else if (n <= 100) out.transparency = n
    } else if (n <= 0xffffff) {
      out[key] = `#${n.toString(16).padStart(6, '0')}`
    }
  }
  return out
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`

/**
 * The selection colors for a background or wave color: its inverse with a transparency of -1, else the highlight
 * mixed over it, `transparency` % of the color showing through. A plain RGB mix, close to Cool Edit's.
 */
export function selectionColor(base: string, highlight: string, transparency: number): string {
  const b = rgb(base)
  if (transparency < 0) return toHex(b.map((v) => 255 - v))
  const h = rgb(highlight)
  const t = transparency / 100
  return toHex(h.map((v, i) => v * (1 - t) + b[i] * t))
}

/** The selected background and wave mixed from the background, the wave and the highlight. */
export function withSelection(colors: WaveColors, highlight: string, transparency: number): WaveColors {
  return {
    ...colors,
    waveSelBg: selectionColor(colors.waveBg, highlight, transparency),
    waveSel: selectionColor(colors.wave, highlight, transparency),
  }
}

/** The prefs with a scheme's colors. Colors it doesn't hold keep their value, and the selection is mixed again. */
export function applyColorScheme(prefs: DisplayPrefs, scheme: ColorScheme): DisplayPrefs {
  const c = prefs.colors
  const colors: WaveColors = {
    ...c,
    wave: scheme.wave ?? c.wave,
    waveBg: scheme.waveBg ?? c.waveBg,
    waveBound: scheme.waveBound ?? c.waveBound,
    waveCenter: scheme.waveCenter ?? c.waveCenter,
    waveGrid: scheme.waveGrid ?? c.waveGrid,
    cursor: scheme.cursor ?? c.cursor,
  }
  const selHighlight = scheme.highlight ?? prefs.selHighlight
  const selTransparency = scheme.transparency ?? prefs.selTransparency
  return { ...prefs, colors: withSelection(colors, selHighlight, selTransparency), selHighlight, selTransparency }
}

/** The prefs with a new selection transparency, 0 to 100 % or -1 to invert, and the selection mixed again. */
export function setSelTransparency(prefs: DisplayPrefs, transparency: number): DisplayPrefs {
  if (transparency !== -1 && !inRange(transparency, { min: 0, max: 100, whole: true })) return prefs
  return {
    ...prefs,
    selTransparency: transparency,
    colors: withSelection(prefs.colors, prefs.selHighlight, transparency),
  }
}

const hexOf = (color: string) => color.slice(1).toUpperCase()

/** The prefs' colors as a Cool Edit scheme string, in the order of the built-in schemes. */
export function colorSchemeString(prefs: DisplayPrefs): string {
  const c = prefs.colors
  const t = prefs.selTransparency < 0 ? 'FFFFFFFF' : prefs.selTransparency.toString(16).toUpperCase()
  return [
    `WvFg=${hexOf(c.wave)}`,
    `WvBk=${hexOf(c.waveBg)}`,
    `Bndy=${hexOf(c.waveBound)}`,
    `Cntr=${hexOf(c.waveCenter)}`,
    `GrdL=${hexOf(c.waveGrid)}`,
    `_Sel=${hexOf(prefs.selHighlight)}`,
    `Curs=${hexOf(c.cursor)}`,
    `STWa=${t}`,
  ].join(',')
}

/** Cool Edit's schemes, then the user's. */
export function colorSchemes(prefs: DisplayPrefs): (readonly [name: string, values: string])[] {
  return [...COLOR_SCHEMES, ...prefs.userSchemes]
}

/**
 * Saves the prefs' colors as a user scheme, replacing one of the same name. A blank name, one over 64 characters,
 * a built-in scheme's name, or a full list leaves the prefs alone.
 */
export function saveColorScheme(prefs: DisplayPrefs, name: string): DisplayPrefs {
  const n = name.trim()
  if (!isSchemeName(n)) return prefs
  const rest = prefs.userSchemes.filter(([s]) => s !== n)
  if (rest.length >= MAX_USER_SCHEMES) return prefs
  return { ...prefs, userSchemes: [...rest, [n, colorSchemeString(prefs)]] }
}

/** Deletes a user scheme. Cool Edit's schemes can't be deleted. */
export function deleteColorScheme(prefs: DisplayPrefs, name: string): DisplayPrefs {
  if (!prefs.userSchemes.some(([n]) => n === name)) return prefs
  return { ...prefs, userSchemes: prefs.userSchemes.filter(([n]) => n !== name) }
}

/** The color an element of the Waveform list shows. */
export function elementColor(prefs: DisplayPrefs, key: keyof WaveColors | 'highlight'): string {
  return key === 'highlight' ? prefs.selHighlight : prefs.colors[key]
}

/** The prefs with one element's new color. A new highlight mixes the selection again. */
export function setElementColor(prefs: DisplayPrefs, key: keyof WaveColors | 'highlight', color: string): DisplayPrefs {
  if (!isHexColor(color)) return prefs
  if (key === 'highlight')
    return { ...prefs, selHighlight: color, colors: withSelection(prefs.colors, color, prefs.selTransparency) }
  return { ...prefs, colors: { ...prefs.colors, [key]: color } }
}

/** The CSS custom properties and values to set for the colors. */
export function colorProperties(colors: WaveColors): [name: string, value: string][] {
  return (Object.keys(COLOR_TOKENS) as (keyof WaveColors)[]).map((k) => [COLOR_TOKENS[k], colors[k]])
}

/** A number field's range. `whole` truncates the value. */
export interface FieldRange {
  min: number
  max: number
  whole?: boolean
}

export const CUSTOM_FPS_RANGE: FieldRange = { min: 1, max: 32767, whole: true }
export const BOUNDARY_DB_RANGE: FieldRange = { min: -120, max: 0 }
export const CROSSFADE_MS_RANGE: FieldRange = { min: 0, max: 1000 }

/** Reads a number field, truncated with `whole` and capped at `max`. Text that isn't a number or is under `min` gives `fallback`. */
export function parseNumberField(text: string, fallback: number, range: FieldRange): number {
  const t = text.trim()
  const v = t ? Number(t) : NaN
  const n = range.whole ? Math.trunc(v) : v
  if (!Number.isFinite(n)) return fallback
  if (n < range.min) return range.whole ? fallback : range.min
  return Math.min(range.max, n)
}

const inRange = (v: unknown, range: FieldRange): v is number =>
  typeof v === 'number' &&
  Number.isFinite(v) &&
  v >= range.min &&
  v <= range.max &&
  (!range.whole || Number.isInteger(v))

const MAX_UNDO_LEVELS = 999

/** Reads the Undo Levels field as a whole number from 1 to 999. Text that isn't a positive number gives `fallback`. */
export function parseUndoLevels(text: string, fallback: number): number {
  const n = Math.floor(Number(text.trim()))
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(MAX_UNDO_LEVELS, n)
}

/** The undo steps the editor keeps: the levels, or 0 with undo off. */
export function undoLimit(prefs: DisplayPrefs): number {
  return prefs.undoEnabled ? prefs.undoLevels : 0
}

/** The editor's range for effects with nothing selected: the view with View, or null for the whole file. */
export function defaultRange(
  prefs: DisplayPrefs,
  visible: () => { start: number; end: number },
): (() => { start: number; end: number }) | null {
  return prefs.defaultSelection === 'view' ? visible : null
}

/** Reads saved prefs. A missing or broken value gives its default. */
export function parseDisplayPrefs(text: string | null): DisplayPrefs {
  const d = DEFAULT_DISPLAY_PREFS
  let o: Record<string, unknown> = {}
  try {
    const v: unknown = text ? JSON.parse(text) : null
    if (typeof v === 'object' && v !== null) o = v as Record<string, unknown>
  } catch {
    return { ...d }
  }
  const bool = (k: keyof DisplayPrefs, fallback: boolean) => (typeof o[k] === 'boolean' ? o[k] : fallback)
  const levels = o.undoLevels
  return {
    liveUpdate: bool('liveUpdate', d.liveUpdate),
    autoScroll: bool('autoScroll', d.autoScroll),
    centerLines: bool('centerLines', d.centerLines),
    symmetricDither: bool('symmetricDither', d.symmetricDither),
    gridLines: bool('gridLines', d.gridLines),
    boundaryLines: bool('boundaryLines', d.boundaryLines),
    mouseCursor: o.mouseCursor === 'arrow' || o.mouseCursor === 'ibeam' ? o.mouseCursor : d.mouseCursor,
    highlightAfterPaste: bool('highlightAfterPaste', d.highlightAfterPaste),
    undoEnabled: bool('undoEnabled', d.undoEnabled),
    undoLevels:
      typeof levels === 'number' && Number.isInteger(levels) && levels >= 1 && levels <= MAX_UNDO_LEVELS
        ? levels
        : d.undoLevels,
    defaultSelection:
      o.defaultSelection === 'view' || o.defaultSelection === 'entire' ? o.defaultSelection : d.defaultSelection,
    autoScrollResume:
      o.autoScrollResume === 'abort' || o.autoScrollResume === 'enter' || o.autoScrollResume === 'immediate'
        ? o.autoScrollResume
        : d.autoScrollResume,
    customFps: inRange(o.customFps, CUSTOM_FPS_RANGE) ? o.customFps : d.customFps,
    boundaryDb: inRange(o.boundaryDb, BOUNDARY_DB_RANGE) ? o.boundaryDb : d.boundaryDb,
    crossfadeEdits: bool('crossfadeEdits', d.crossfadeEdits),
    crossfadeMs: inRange(o.crossfadeMs, CROSSFADE_MS_RANGE) ? o.crossfadeMs : d.crossfadeMs,
    smoothDelete: bool('smoothDelete', d.smoothDelete),
    colors: parseColors(o.colors),
    selHighlight: isHexColor(o.selHighlight) ? o.selHighlight : d.selHighlight,
    selTransparency:
      o.selTransparency === -1 || inRange(o.selTransparency, { min: 0, max: 100, whole: true })
        ? o.selTransparency
        : d.selTransparency,
    userSchemes: parseUserSchemes(o.userSchemes),
  }
}

const MAX_USER_SCHEMES = 100
const MAX_SCHEME_NAME = 64
const MAX_SCHEME_TEXT = 200

const isSchemeName = (name: string) =>
  name.length > 0 && name.length <= MAX_SCHEME_NAME && !COLOR_SCHEMES.some(([n]) => n === name)

function parseUserSchemes(v: unknown): [string, string][] {
  if (!Array.isArray(v)) return []
  const out: [string, string][] = []
  for (const item of v) {
    if (out.length >= MAX_USER_SCHEMES) break
    if (!Array.isArray(item) || item.length !== 2) continue
    const [name, values] = item as unknown[]
    if (typeof name !== 'string' || typeof values !== 'string' || values.length > MAX_SCHEME_TEXT) continue
    if (isSchemeName(name) && !out.some(([n]) => n === name)) out.push([name, values])
  }
  return out
}

function parseColors(v: unknown): WaveColors {
  const d = DEFAULT_DISPLAY_PREFS.colors
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}
  const out = { ...d }
  for (const k of Object.keys(d) as (keyof WaveColors)[]) {
    const c = o[k]
    if (isHexColor(c)) out[k] = c
  }
  return out
}

/** Where Options > Settings keeps the display prefs. */
export const DISPLAY_KEY = 'cool-edit-pro-display'

export function serializeDisplayPrefs(prefs: DisplayPrefs): string {
  return JSON.stringify(prefs)
}

/** A recording device the browser lists. */
export interface DeviceInfo {
  id: string
  label: string
}

/** The device to keep selected after a new list arrives: `current` if it's still there, else the first, else ''. */
export function keepDevice(devices: readonly DeviceInfo[], current: string): string {
  if (current && devices.some((d) => d.id === current)) return current
  return devices[0]?.id ?? ''
}

/** The record modes in the order the Devices dialog lists them. */
export const RECORD_MODES: readonly { mode: RecordMode; label: string }[] = [
  { mode: 'new', label: 'New file' },
  { mode: 'insert', label: 'Insert at cursor' },
]
