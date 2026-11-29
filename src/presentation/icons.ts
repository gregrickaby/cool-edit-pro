// Toolbar icons, drawn for this app on a 16x16 grid. Each value is the inner markup of an `<svg viewBox="0 0 16 16">`.

import type { ToolbarButtonView } from './shell/toolbar-model.ts'

const INK = '#000'
const TEAL = '#08746c'
const NAVY = '#00007b'
const RED = '#c00'
const GOLD = '#e8c34a'
const BLUE = '#3a3a9c'

const wave = (stroke: string, y = 8, width = 1.2) =>
  `<path d="M1 ${y}l2-3 2 6 2-5 2 4 2-3 2 1" fill="none" stroke="${stroke}" stroke-width="${width}"/>`
const page = (fill: string) =>
  `<path d="M3.5 1.5h6l3 3v10h-9z" fill="${fill}" stroke="${INK}"/><path d="M9.5 1.5v3h3" fill="none" stroke="${INK}"/>`
const disk = `<path d="M2.5 2.5h11v11h-11z" fill="${BLUE}" stroke="${INK}"/><path d="M4.5 2.5h7v4h-7z" fill="#fff" stroke="${INK}"/>`
const magnifier = `<circle cx="6.5" cy="6.5" r="4.5" fill="#fff" stroke="${INK}" stroke-width="1.3"/><path d="M10 10l4.5 4.5" stroke="${INK}" stroke-width="2.2"/>`
const panel = (extra: string) =>
  `<path d="M1.5 2.5h13v11h-13z" fill="#fff" stroke="${INK}"/><path d="M1.5 2.5h13v2h-13z" fill="${NAVY}"/>${extra}`
const clipPaper = `<path d="M7.5 6.5h7v8h-7z" fill="#fff" stroke="${INK}"/><path d="M9 9h4M9 11h4" stroke="${NAVY}"/>`

/** A wave block: a tinted bar with a wave across it. */
const block = (x: number, y: number, w: number, fill: string) =>
  `<path d="M${x}.5 ${y}.5h${w - 1}v5h-${w - 1}z" fill="${fill}" stroke="${INK}"/><path d="M${x + 1.5} ${y + 3}h${w - 3}" stroke="#fff" stroke-width=".8"/>`
/** An envelope line with its points, for the Show Envelopes buttons. */
const envelope = (stroke: string) =>
  `<path d="M1 12L5 4l4 3 6-5" fill="none" stroke="${stroke}" stroke-width="1.3"/><path d="M4 3h2v2H4zM8 6h2v2H8z" fill="#fff" stroke="${INK}" stroke-width=".7"/>`

/** Icons for Cool Edit commands, by command id. */
const COMMAND_ICONS: Record<number, string> = {
  1050: page('#f8e060'),
  1100: `<path d="M1.5 4.5h4l1 1h6v8h-11z" fill="${GOLD}" stroke="${INK}"/><path d="M3 7.5h12l-2 6H1.5z" fill="#f8de7c" stroke="${INK}"/>`,
  1151: `${disk}<path d="M4.5 9.5h7v4h-7z" fill="#ccc" stroke="${INK}"/>`,
  1150: `${disk}${wave('#4bf3a7', 10, 1)}`,
  114: `${disk}<path d="M4.5 8.5h7v5h-7z" fill="${NAVY}"/><path d="M6 11h4" stroke="#fff"/>`,
  724: `<circle cx="8" cy="8" r="6.5" fill="#d8dce6" stroke="${INK}"/><circle cx="8" cy="8" r="2" fill="#fff" stroke="${INK}"/><path d="M8 3a5 5 0 0 1 5 5" fill="none" stroke="#7aa0e0" stroke-width="1.2"/>`,
  102: `<path d="M4 7h6a3 3 0 0 1 0 6H6" fill="none" stroke="${TEAL}" stroke-width="2"/><path d="M1 7l4-4v8z" fill="${TEAL}"/>`,
  791: `<path d="M12 7H6a3 3 0 0 0 0 6h4" fill="none" stroke="${TEAL}" stroke-width="2"/><path d="M15 7l-4-4v8z" fill="${TEAL}"/>`,
  2200: `<path d="M3 3l10 10M13 3L3 13" stroke="${RED}" stroke-width="2.5"/>`,
  2210: `<path d="M1 8h3M12 8h3" stroke="${TEAL}" stroke-width="1.3"/><path d="M4.5 2.5h7v11h-7z" fill="#fff" stroke="${INK}"/>${wave(TEAL, 8, 1).replace('M1 8', 'M5 8')}`,
  2050: `<path d="M1.5 1.5h7v9h-7z" fill="#fff" stroke="${INK}"/>${clipPaper}`,
  2150: `<circle cx="4.5" cy="12" r="2.5" fill="none" stroke="${INK}" stroke-width="1.5"/><circle cx="11.5" cy="12" r="2.5" fill="none" stroke="${INK}" stroke-width="1.5"/><path d="M6 10.5L11 1M10 10.5L5 1" stroke="${INK}" stroke-width="1.2"/>`,
  2100: `<path d="M1.5 2.5h10v12h-10z" fill="#c6a85a" stroke="${INK}"/><path d="M4 1.5h5v2H4z" fill="#ccc" stroke="${INK}"/>${clipPaper}`,
  2110: `<path d="M1.5 2.5h10v12h-10z" fill="#c6a85a" stroke="${INK}"/><path d="M4 1.5h5v2H4z" fill="#ccc" stroke="${INK}"/><path d="M7.5 6.5h7v8h-7z" fill="#fff" stroke="${INK}"/><path d="M11 8v5M8.5 10.5h5" stroke="#0a8a2a" stroke-width="1.5"/>`,
  312: `<path d="M1 8h14" stroke="${RED}"/><path d="M2 12C5 12 5 4 8 4s3 8 6 8" fill="none" stroke="${TEAL}" stroke-width="1.3"/><path d="M8 1v14" stroke="${NAVY}" stroke-dasharray="1 1"/>`,
  120: `<path d="M1.5 3.5h5v9h-5z" fill="#fff" stroke="${INK}"/><path d="M9.5 3.5h5v9h-5z" fill="#c8d8f8" stroke="${INK}"/><path d="M6.5 8h3M8.5 6l2 2-2 2" fill="none" stroke="${RED}" stroke-width="1.2"/>`,
  311: `<path d="M3.5 1.5v13" stroke="${INK}" stroke-width="1.3"/><path d="M4 2h9l-2 3 2 3H4z" fill="#f8e060" stroke="${INK}"/>`,
  2211: `<path d="M1.5 2.5h13v11h-13z" fill="#101030" stroke="${INK}"/><path d="M2 13l4-4 3 2 5-7" fill="none" stroke="#f0e03a"/>${wave('#4bf3a7', 6, 1)}`,
  5050: `${page('#fff')}<path d="M6 8h4M6 10h4M6 12h3" stroke="${NAVY}"/>`,
  341: `<path d="M1.5 1.5h13v6h-13z" fill="#101030" stroke="${INK}"/><path d="M1.5 8.5h13v6h-13z" fill="#4a4a60" stroke="${INK}"/>${wave('#4bf3a7', 4.5, 1)}`,
  342: `<path d="M1.5 1.5h13v6h-13z" fill="#4a4a60" stroke="${INK}"/><path d="M1.5 8.5h13v6h-13z" fill="#101030" stroke="${INK}"/>${wave('#4bf3a7', 11.5, 1)}`,
  340: `<path d="M1.5 1.5h13v6h-13z" fill="#101030" stroke="${INK}"/><path d="M1.5 8.5h13v6h-13z" fill="#101030" stroke="${INK}"/>${wave('#4bf3a7', 4.5, 1)}${wave('#4bf3a7', 11.5, 1)}`,
  5040: `<path d="M1 4h14M1 8h14M1 12h14" stroke="${INK}"/><path d="M4 2.5h2v3H4zM10 6.5h2v3h-2zM6 10.5h2v3H6z" fill="${BLUE}" stroke="${INK}"/>`,
  113: `<path d="M3.5 1.5h9v13h-9z" fill="#fff" stroke="${INK}"/><path d="M5 4h6M5 6.5h6M5 9h6M5 11.5h3" stroke="${NAVY}"/>`,
  544: `<path d="M1.5 1.5h13v13h-13z" fill="#f8e060" stroke="${INK}"/><path d="M5.5 6a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 2" fill="none" stroke="${NAVY}" stroke-width="1.6"/><path d="M8 12v1.5" stroke="${NAVY}" stroke-width="1.8"/>`,
  672: panel(`<path d="M2 4.5h4v9H2z" fill="#a8b0c0"/><path d="M7 7h6M7 9h6M7 11h5" stroke="${NAVY}"/>`),
  137: panel(
    `<path d="M3 7h10M3 9.5h10M3 12h10" stroke="${NAVY}"/><path d="M3 5.5v4" stroke="${RED}" stroke-width="1.5"/>`,
  ),
  136: panel(`<path d="M3 7h6M3 9.5h6M3 12h6" stroke="${NAVY}"/><path d="M10 7l3.5 2.5L10 12z" fill="#0b9a2a"/>`),
  728: `<path d="M1.5 3.5h13v9h-13z" fill="#626c7b" stroke="${INK}"/><path d="M4 6l4 2-4 2zM9 6h2v4H9z" fill="#f0f0f0"/><circle cx="13" cy="8" r="1.2" fill="#d01010"/>`,
  734: `${magnifier}<path d="M4 6.5h5M6.5 4v5" stroke="${INK}" stroke-width="1.3"/>`,
  729: `<path d="M1.5 4.5h13v7h-13z" fill="#49545f" stroke="${INK}"/><path d="M4 6.5v3M6 6.5v3M8 6.5v3M10 6.5v3M12 6.5v3" stroke="#e4e4e4" stroke-dasharray="2 1"/>`,
  730: `<path d="M1.5 2.5h13v4h-13zM1.5 9.5h13v4h-13z" fill="#49545f" stroke="${INK}"/><path d="M4 4.5h3M9 4.5h4M4 11.5h5M11 11.5h2" stroke="#e4e4e4"/>`,
  469: `<path d="M1.5 3.5h13v9h-13z" fill="${INK}" stroke="${INK}"/><path d="M3 5h8M3 7.5h10M3 10h6" stroke="#3bd16f" stroke-width="1.5"/><path d="M11 5h2" stroke="#ff3b3b" stroke-width="1.5"/>`,
  468: `<path d="M1.5 2.5h13v11h-13z" fill="#fff" stroke="${INK}"/><path d="M1.5 10.5h13v3h-13z" fill="#a8b0c0" stroke="${INK}"/><path d="M3 12h4" stroke="${NAVY}"/>`,
  // The Multitrack View's toolbars.
  434: `<path d="M1.5 4.5h4l1 1h6v8h-11z" fill="${GOLD}" stroke="${INK}"/>${block(3, 8, 8, TEAL)}`,
  489: `${disk}${block(5, 9, 6, TEAL)}`,
  433: `${disk}${block(5, 9, 6, TEAL)}<path d="M11 12l3 3M14 12v3h-3" fill="none" stroke="${RED}" stroke-width="1.2"/>`,
  507: `${block(1, 5, 6, TEAL)}${block(9, 5, 6, TEAL)}<path d="M8 1v14" stroke="${RED}" stroke-dasharray="2 1"/>`,
  497: `<path d="M1 8h3M12 8h3" stroke="#888" stroke-dasharray="1 1"/>${block(4, 5, 8, TEAL)}<path d="M4.5 2v12M11.5 2v12" stroke="${INK}"/>`,
  559: `${block(4, 5, 8, TEAL)}<path d="M1 8h3M12 8h3M3 6L1 8l2 2M13 6l2 2-2 2" fill="none" stroke="${RED}" stroke-width="1.2"/>`,
  498: `${block(1, 5, 4, TEAL)}${block(11, 5, 4, TEAL)}<path d="M6 4l4 8M10 4l-4 8" stroke="${RED}" stroke-width="1.4"/>`,
  528: `${block(1, 1, 6, TEAL)}${block(1, 6, 6, BLUE)}<path d="M8 4h3v8M8 8h3" fill="none" stroke="${INK}"/><path d="M9 10l2 2.5 2-2.5" fill="none" stroke="${INK}"/><path d="M8.5 13.5h7" stroke="${RED}" stroke-width="1.6"/>`,
  547: `<path d="M1 3C7 3 9 13 15 13" fill="none" stroke="${TEAL}" stroke-width="1.4"/><path d="M1 13C7 13 9 3 15 3" fill="none" stroke="${RED}" stroke-width="1.4"/>`,
  506: `${block(1, 5, 14, TEAL)}<path d="M5 2v12M11 2v12" stroke="${INK}"/><circle cx="8" cy="8" r="2.2" fill="${RED}"/>`,
  447: `${block(1, 5, 14, '#999')}<path d="M3 3l10 10" stroke="${RED}" stroke-width="1.8"/>`,
  403: `${block(1, 8, 14, TEAL)}<path d="M5.5 8V5a2.5 2.5 0 0 1 5 0v3" fill="none" stroke="${INK}" stroke-width="1.4"/><path d="M4.5 8.5h7v5h-7z" fill="${GOLD}" stroke="${INK}"/>`,
  584: `${block(2, 2, 7, TEAL)}${block(7, 9, 7, BLUE)}<path d="M.5 .5h15v15h-15z" fill="none" stroke="${INK}" stroke-dasharray="2 1"/>`,
  487: `${block(1, 2, 7, TEAL)}${block(8, 9, 7, BLUE)}<path d="M8 1v14" stroke="${RED}"/>`,
  738: `<path d="M8 1v14" stroke="${RED}"/><path d="M3 5a3 3 0 1 0 0 6h3M13 5a3 3 0 1 1 0 6h-3" fill="none" stroke="${TEAL}" stroke-width="1.4"/>`,
  515: `<path d="M8 1v14" stroke="${RED}"/><path d="M8 2h6l-2 2.5 2 2.5H8z" fill="#f8e060" stroke="${INK}"/>`,
  3435: `<path d="M1 11.5h14M2.5 11v-4M5.5 11V9M8.5 11v-4M11.5 11V9M14.5 11v-4" stroke="${INK}"/><path d="M8 1v5M6 4l2 2.5L10 4" fill="none" stroke="${RED}" stroke-width="1.2"/>`,
  483: `${envelope('#5a7a10')}<path d="M9 9h1.5a2 2 0 0 1 0 4H9zM12.5 9v4" fill="none" stroke="${INK}"/>`,
  482: `${envelope('#2a6ab0')}<path d="M9 13V9h2a1.2 1.2 0 0 1 0 2.4H9" fill="none" stroke="${INK}"/>`,
  694: `${envelope('#a05ab0')}<path d="M8.5 9l1 4 1.2-3 1.2 3 1-4" fill="none" stroke="${INK}"/>`,
  731: `${envelope('#b06a2a')}<path d="M9 13V9h2.5M9 11h2M12.5 9l3 4M15.5 9l-3 4" fill="none" stroke="${INK}"/>`,
  775: `${envelope(RED)}<path d="M9 13V9h1.5a1 1 0 0 1 0 2H9h2a1 1 0 0 1 0 2z" fill="none" stroke="${INK}"/>`,
  484: `${envelope(TEAL)}<path d="M10 14l1-3 3.5-3.5 2 2L13 13z" fill="${GOLD}" stroke="${INK}" stroke-width=".8"/>`,
  735: `${block(4, 5, 8, TEAL)}<path d="M1 8h5M3 6L1 8l2 2M15 8h-5M13 6l2 2-2 2" fill="none" stroke="${INK}" stroke-width="1.2"/>`,
  790: panel(`<path d="M3.5 7h9M3.5 9.5h9M3.5 12h5" stroke="${INK}"/>`),
  697: panel(
    `<path d="M4.5 6v7M8 6v7M11.5 6v7" stroke="#888"/><path d="M3.5 10h2v2h-2zM7 7h2v2H7zM10.5 9h2v2h-2z" fill="${GOLD}" stroke="${INK}"/>`,
  ),
  732: panel(`<path d="M2.5 11c2 0 2-4 4-4s2 5 4 5 2-3 3-3" fill="none" stroke="${TEAL}" stroke-width="1.3"/>`),
  733: panel(`${block(3, 6, 5, TEAL)}<path d="M9.5 7.5h3M9.5 10h3M3.5 12.5h9" stroke="${INK}"/>`),
  461: `<circle cx="8" cy="8" r="6.5" fill="#fff" stroke="${INK}"/><path d="M8 4v4l3 2" fill="none" stroke="${NAVY}" stroke-width="1.4"/><path d="M11 13l4-0M13 11v4" stroke="${RED}" stroke-width="1.2"/>`,
}

/** Icons for effects that read well at 16 pixels, by effect name. */
const EFFECT_ICONS: Record<string, string> = {
  Normalize: `<path d="M1 3h14" stroke="${RED}"/><path d="M3 13V6M6 13V4M9 13V8M12 13V5" stroke="${TEAL}" stroke-width="2"/>`,
  'Dynamics Processing': `<path d="M1.5 14.5h13v-13" fill="none" stroke="${INK}"/><path d="M2 14l6-6 6-3" fill="none" stroke="${TEAL}" stroke-width="1.6"/><path d="M8 8v6" stroke="${RED}" stroke-dasharray="1 1"/>`,
  'FFT Filter': `<path d="M1.5 14.5h13v-13" fill="none" stroke="${INK}"/><path d="M2 12C5 12 5 4 8 4s3 6 6 8" fill="none" stroke="${TEAL}" stroke-width="1.6"/>`,
}

/** The look of an effect group: a color and a motif, used when an effect has no icon of its own. */
const GROUP_ICONS: Record<string, string> = {
  Analyze: `<path d="M1.5 1.5v13h13" fill="none" stroke="${INK}"/><path d="M4 13V8M7 13V4M10 13V9M13 13V6" stroke="#7a2aa8" stroke-width="2"/>`,
  Generate: `<path d="M1 8c2-8 4-8 6 0s4 8 6 0" fill="none" stroke="#0b8a2a" stroke-width="1.8"/><path d="M1 8h14" stroke="#9ab" stroke-width=".8"/>`,
  Amplitude: `<path d="M1 8h14" stroke="#9ab"/><path d="M2 6l2 4 2-8 2 12 2-8 2 4 2-4" fill="none" stroke="${TEAL}" stroke-width="1.4"/><path d="M13 2v4M11 4h4" stroke="${RED}" stroke-width="1.2"/>`,
  'Delay Effects': `<path d="M2 3v10" stroke="${NAVY}" stroke-width="2"/><path d="M6 4v8" stroke="#4060c0" stroke-width="2"/><path d="M10 5.5v5" stroke="#7a94e0" stroke-width="2"/><path d="M14 7v2" stroke="#a8b8f0" stroke-width="2"/>`,
  Filters: `<path d="M1 3h14L10 9v5l-4-2V9z" fill="#c8d8f8" stroke="${NAVY}"/>`,
  'Noise Reduction': `<path d="M1 8h14" stroke="#9ab"/><path d="M1 8l2-1 2 2 2-1 2 1 2-1 2 1 2 0" fill="none" stroke="#b05a10" stroke-width="1"/><path d="M4 3l8 10" stroke="${RED}" stroke-width="1.8"/>`,
  Special: `<path d="M8 1l2 5 5 .5-4 3.5 1.5 5L8 12 3.5 15 5 10 1 6.5 6 6z" fill="#f0c020" stroke="${INK}" stroke-linejoin="round"/>`,
  'Time/Pitch': `<circle cx="8" cy="8" r="6.5" fill="#fff" stroke="${INK}"/><path d="M8 4v4l3 2" fill="none" stroke="${NAVY}" stroke-width="1.4"/><path d="M13 2l1 3-3 0" fill="none" stroke="${RED}" stroke-width="1.2"/>`,
}

const GENERIC = `<path d="M1.5 3.5h13v9h-13z" fill="#e8e6e1" stroke="${INK}"/>${wave(TEAL, 8, 1)}`

/** Inner SVG markup for a toolbar button: its own icon, else its group's look, else a generic one. */
export function iconMarkup(button: ToolbarButtonView, group: string): string {
  if (button.commandId !== null) return COMMAND_ICONS[button.commandId] ?? GROUP_ICONS[group] ?? GENERIC
  return (button.effect && EFFECT_ICONS[button.effect]) ?? GROUP_ICONS[group] ?? GENERIC
}

/** Icons for the Organizer's Files tab buttons and file rows. */
const ORGANIZER_ICONS = {
  open: COMMAND_ICONS[1100] ?? GENERIC,
  close: `<path d="M1.5 3.5h13v10h-13z" fill="#d8d6d0" stroke="${INK}"/><path d="M5 6.5l6 5M11 6.5l-6 5" stroke="${RED}" stroke-width="2"/>`,
  multitrack: `<path d="M1.5 2.5h8v3h-8zM1.5 7.5h8v3h-8zM1.5 12.5h8v2h-8z" fill="#fff" stroke="${INK}"/><path d="M11 5l3 3-3 3" fill="none" stroke="${TEAL}" stroke-width="1.6"/>`,
  display: `<path d="M1.5 2.5h13v9h-13z" fill="#101030" stroke="${INK}"/>${wave('#4bf3a7', 7, 1)}<path d="M5 13.5h6" stroke="${INK}" stroke-width="1.5"/>`,
  advanced: `<path d="M1 4h14M1 8h14M1 12h14" stroke="${INK}"/><path d="M4 2.5h2v3H4zM10 6.5h2v3h-2zM6 10.5h2v3H6z" fill="${GOLD}" stroke="${INK}"/>`,
  help: `<path d="M1.5 1.5h13v13h-13z" fill="#f8e060" stroke="${INK}"/><path d="M5.5 6a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 2" fill="none" stroke="${NAVY}" stroke-width="1.6"/><path d="M8 12v1.5" stroke="${NAVY}" stroke-width="1.8"/>`,
  wavefile: `<path d="M.5 3.5h15v9H.5z" fill="#000" stroke="#4bf3a7"/>${wave('#4bf3a7', 8, 1)}`,
}

export type OrganizerIcon = keyof typeof ORGANIZER_ICONS

/** Inner SVG markup for an Organizer icon. */
export function organizerIcon(name: OrganizerIcon): string {
  return ORGANIZER_ICONS[name]
}

const SWITCH_LIT = '#00f0b8'
const SWITCH_DIM = '#005848'
const lane = (y: number) => `<path d="M1 ${y}h46" stroke="#204060"/>`

/** A teal clip on the Multitrack picture: a dark block with a lit centre line and bumps above and below it. */
const switchClip = (x: number, y: number, w: number) =>
  `<path d="M${x} ${y}h${w}v5h-${w}z" fill="${SWITCH_DIM}"/><path d="M${x} ${y + 2.5}h${w}" stroke="${SWITCH_LIT}"/>` +
  `<path d="M${x + 2} ${y + 2.5}h${w - 6}" stroke="${SWITCH_LIT}" stroke-width="3" stroke-dasharray="4 1 2 2 3 1"/>`

/**
 * The view switch's art on a 48x20 grid, to sit on the button face: three tracks with clips for Switch to Multitrack
 * View, or one wave for Switch to Edit View. The inner markup of an `<svg viewBox="0 0 48 20">`.
 */
export function viewSwitchIcon(toMultitrack: boolean): string {
  if (!toMultitrack) {
    const top =
      'M1 9.0 2 7.8 3 5.5 4 6.2 5 7.2 6 7.1 7 6.6 8 3.0 9 4.2 10 5.9 11 6.3 12 7.4 13 6.5 14 7.3 15 8.2 16 6.5 17 7.8 18 8.3 19 8.4 20 8.4 21 8.4 22 6.6 23 2.5 24 4.2 25 5.9 26 6.3 27 7.4 28 7.9 29 8.2 30 8.4 31 8.4 32 5.8 33 0.5 34 2.3 35 4.1 36 4.7 37 6.1 38 6.7 39 6.7 40 7.6 41 7.9 42 8.2 43 8.3 44 8.4 45 8.6 46 8.7'
    const bottom =
      'M46 10.3 45 10.3 44 10.5 43 10.6 42 10.7 41 10.9 40 11.2 39 11.9 38 11.9 37 12.5 36 13.6 35 14.1 34 15.7 33 17.2 32 12.7 31 10.5 30 10.5 29 10.7 28 11.0 27 11.3 26 12.3 25 12.6 24 14.1 23 15.5 22 12.0 21 10.5 20 10.5 19 10.5 18 10.6 17 11.0 16 12.1 15 10.7 14 11.5 13 12.1 12 11.3 11 12.3 10 12.6 9 14.1 8 15.1 7 12.0 6 11.6 5 11.5 4 12.4 3 13.0 2 11.0 1 10.0'
    return (
      `<path d="${top}${bottom.replace('M', 'L')}z" fill="#00a078"/>` +
      `<path d="${top}" fill="none" stroke="${SWITCH_LIT}"/>` +
      `<path d="${bottom}" fill="none" stroke="#007858"/>`
    )
  }
  return (
    '<path d="M1 1h46v18H1z" fill="#808080"/>' +
    `${lane(7.5)}${lane(13.5)}` +
    switchClip(11, 2, 28) +
    '<path d="M1 8h15v5H1z" fill="#000"/><path d="M2 10.5h14" stroke="#c0c0c0"/><path d="M3 10.5h10" stroke="#c0c0c0" stroke-width="3" stroke-dasharray="1 2 2 1 1 1 3 2"/>' +
    switchClip(31, 14, 12)
  )
}
