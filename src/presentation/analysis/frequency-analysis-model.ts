// View math for the Frequency Analysis window: the axes, the per-column reading of the spectrum, and the clipboard
// text.

import type { EditChannel } from '../../domain/audio.ts'
import { binToHz, noteName } from '../../domain/frequency-analysis.ts'
import type { FrequencyAnalysisWindow } from '../../domain/frequency-analysis.ts'

/** The dB at the top and bottom of the graph. */
export const FREQUENCY_DB_TOP = 12
export const FREQUENCY_DB_BOTTOM = -128

/** Cool Edit's view mode values: 1 bars, 2 lines, 3 area, with 8 added for left on top in stereo. */
export interface FrequencyViewMode {
  label: string
  value: number
}

export function frequencyViewModes(channels: number): FrequencyViewMode[] {
  if (channels < 2)
    return [
      { label: 'Lines', value: 2 },
      { label: 'Area', value: 3 },
      { label: 'Bars', value: 1 },
    ]
  return [
    { label: 'Lines', value: 2 },
    { label: 'Area (Left on top)', value: 11 },
    { label: 'Area (Right on top)', value: 3 },
    { label: 'Bars (Left on top)', value: 9 },
    { label: 'Bars (Right on top)', value: 1 },
  ]
}

/** How a view value draws: as lines, filled areas, or bars, and which channel goes on top. */
export function viewStyle(value: number): { kind: 'lines' | 'area' | 'bars'; leftOnTop: boolean } {
  const base = value & 7
  return { kind: base === 1 ? 'bars' : base === 3 ? 'area' : 'lines', leftOnTop: (value & 8) !== 0 }
}

const WINDOW_LABELS: Record<FrequencyAnalysisWindow, string> = {
  triangular: 'Triangular',
  hanning: 'Hanning',
  hamming: 'Hamming',
  blackmann: 'Blackmann',
  welch: 'Welch (Gaussian)',
  'blackmann-harris': 'Blackmann-Harris',
}

export const windowLabel = (w: FrequencyAnalysisWindow): string => WINDOW_LABELS[w]

export interface HzRange {
  min: number
  max: number
}

/** Linear runs 0 Hz to Nyquist. Log starts at the bin width, or at 10 Hz when the bin width is under 10. */
export function frequencyRange(linear: boolean, sampleRate: number, fftSize: number): HzRange {
  const max = sampleRate / 2
  if (linear) return { min: 0, max }
  const bin = sampleRate / fftSize
  return { min: bin < 10 ? 10 : bin, max }
}

export function hzAtX(x: number, width: number, r: HzRange, linear: boolean): number {
  const t = x / width
  return linear ? r.min + t * (r.max - r.min) : r.min * (r.max / r.min) ** t
}

export function xOfHz(hz: number, width: number, r: HzRange, linear: boolean): number {
  const t = linear ? (hz - r.min) / (r.max - r.min) : Math.log(hz / r.min) / Math.log(r.max / r.min)
  return t * width
}

/**
 * The dB a pixel column from `hz0` to `hz1` shows: the highest bin inside it, or, when no bin falls inside,
 * the straight line between the bins on each side of its center.
 */
export function columnDb(db: Float32Array, sampleRate: number, fftSize: number, hz0: number, hz1: number): number {
  const last = db.length - 1
  const k0 = (hz0 * fftSize) / sampleRate
  const k1 = (hz1 * fftSize) / sampleRate
  const a = Math.max(0, Math.ceil(k0))
  const b = Math.min(last, Math.floor(k1))
  if (a <= b) {
    let m = -Infinity
    for (let k = a; k <= b; k++) if (db[k] > m) m = db[k]
    return m
  }
  const c = Math.min(last, Math.max(0, (k0 + k1) / 2))
  const i = Math.min(last, Math.floor(c))
  const j = Math.min(last, i + 1)
  return db[i] + (db[j] - db[i]) * (c - i)
}

export function yOfDb(db: number, height: number): number {
  return ((FREQUENCY_DB_TOP - db) / (FREQUENCY_DB_TOP - FREQUENCY_DB_BOTTOM)) * height
}

export function dbAtY(y: number, height: number): number {
  return FREQUENCY_DB_TOP - (y / height) * (FREQUENCY_DB_TOP - FREQUENCY_DB_BOTTOM)
}

export function clipboardHeader(channels: number, edit: EditChannel): string {
  if (channels < 2) return 'Freq\tMono'
  if (edit === 'left') return 'Freq\tMono (left)'
  if (edit === 'right') return 'Freq\tMono (right)'
  return 'Freq\tLeft\tRight'
}

/** A tab-separated row per bin under `header`: Hz, then each spectrum's dB. */
export function frequencyClipboardText(
  spectra: readonly Float32Array[],
  sampleRate: number,
  fftSize: number,
  header: string,
): string {
  const rows = [header]
  const bins = spectra[0]?.length ?? 0
  for (let k = 0; k < bins; k++)
    rows.push([String(binToHz(k, sampleRate, fftSize)), ...spectra.map((s) => String(s[k]))].join('\t'))
  return `${rows.join('\r\n')}\r\n`
}

/** The spectra the window shows for the edit channel: both, or the one being edited. */
export function shownSpectra<T>(spectra: readonly T[], edit: EditChannel): T[] {
  if (spectra.length < 2 || edit === 'both') return [...spectra]
  return [spectra[edit === 'left' ? 0 : 1]]
}

/** A Windows COLORREF (red in the low byte) as CSS. */
export function colorrefToCss(c: number): string {
  const r = c & 0xff
  const g = (c >> 8) & 0xff
  const b = (c >> 16) & 0xff
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/** Hold 1 to 4: the left and right colours of each held spectrum. */
export const HOLD_COLOURS: readonly { left: number; right: number }[] = [
  { left: 0x80ff80, right: 0x32ff32 },
  { left: 0x8080ff, right: 0x3232ff },
  { left: 0xff8080, right: 0xff3232 },
  { left: 0x80f0f0, right: 0x32f0f0 },
]

/** printf's `%<width>.<precision>g`. */
export function formatG(v: number, width: number, precision: number): string {
  let out: string
  if (v === 0) out = '0'
  else {
    const exp = Number(v.toExponential(precision - 1).split('e')[1])
    if (exp < -4 || exp >= precision) {
      const [m, e] = v.toExponential(precision - 1).split('e')
      const mant = m.includes('.') ? m.replace(/0+$/, '').replace(/\.$/, '') : m
      const n = Number(e)
      out = `${mant}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`
    } else {
      out = v.toFixed(Math.max(0, precision - 1 - exp))
      if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '')
    }
  }
  return out.padStart(width)
}

const dominantPart = (f: number) => `${formatG(f, 7, 5)} Hz (${noteName(f)})`

/**
 * The loudest-frequency line beside the readout: each shown channel's frequency and note name. Cool Edit's formats are
 * `%7.5g Hz (%s)`, `L=%7.5g Hz (%s), R=%7.5g Hz (%s)` and the one-sided `L=...` and `R=...`.
 */
export function dominantReadout(hz: readonly number[], channels: number, edit: EditChannel): string {
  if (channels < 2) return dominantPart(hz[0] ?? 0)
  const l = `L=${dominantPart(hz[0] ?? 0)}`
  const r = `R=${dominantPart(hz[1] ?? 0)}`
  if (edit === 'left') return l
  if (edit === 'right') return r
  return `${l}, ${r}`
}

/** The big note above the graph: the first shown channel's note and cents, such as "A2 +39", or blank. */
export function noteLabel(hz: readonly number[], channels: number, edit: EditChannel): string {
  const shown = channels < 2 ? [hz[0] ?? 0] : shownSpectra(hz.slice(0, 2), edit)
  return noteName(shown[0] ?? 0)
}

/**
 * The bin the readout under the graph names for a pointer at pixel `x`: the loudest bin among the columns at x - 1,
 * x and x + 1, taken over the shown channels, as Cool Edit's mouse handler does. `db` holds one spectrum per shown channel.
 */
export function hoverBin(
  db: readonly Float32Array[],
  x: number,
  width: number,
  range: HzRange,
  linear: boolean,
  sampleRate: number,
  fftSize: number,
): number {
  const half = fftSize / 2
  const bin = (px: number) => {
    const hz = hzAtX(px, width, range, linear)
    return Math.min(half - 1, Math.max(0, Math.floor((hz * fftSize) / sampleRate)))
  }
  let lo = bin(x - 1)
  let hi = bin(x + 1)
  if (hi < lo) [lo, hi] = [hi, lo]
  let best = bin(x)
  let top = -Infinity
  for (const spectrum of db) {
    for (let k = lo; k <= hi; k++) {
      if (spectrum[k] > top) {
        top = spectrum[k]
        best = k
      }
    }
  }
  return best
}

/**
 * The readout for a hovered bin: `%6.6g Hz, %6.4g dB` for mono, `... Hz, L=%6.4g dB, R=%6.4g dB` for both channels,
 * and one-sided `L=` or `R=` for Edit Left or Right. The frequency is the bin's, cut to whole Hz.
 */
export function hoverReadout(
  bin: number,
  db: readonly Float32Array[],
  sampleRate: number,
  fftSize: number,
  channels: number,
  edit: EditChannel,
): string {
  const hz = Math.trunc((bin * sampleRate) / fftSize)
  const head = `${formatG(hz, 6, 6)} Hz,`
  const dbOf = (c: number) => formatG(db[c]?.[bin] ?? 0, 6, 4)
  if (channels < 2) return `${head} ${dbOf(0)} dB`
  if (edit === 'left' || edit === 'right') return `${head} ${edit === 'left' ? 'L' : 'R'}=${dbOf(0)} dB`
  return `${head} L=${dbOf(0)} dB, R=${dbOf(1)} dB`
}

/** The colours of a hold button as CSS: pale when up, strong when pressed. */
export function holdButtonColours(i: number): { up: string; down: string } {
  const c = HOLD_COLOURS[i]
  return { up: colorrefToCss(c.left), down: colorrefToCss(c.right) }
}

const dark = (v: number) => Math.round(v * 0.45)
const hex = (v: number) => v.toString(16).padStart(2, '0')

/** The line colour and the area fill of one channel's spectrum, from the colour the app draws that channel in. */
export function spectrumPalette(base: string): { line: string; fill: string } {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(base.trim())
  if (!m) return { line: base, fill: base }
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => Number.parseInt(h, 16))
  return { line: `#${hex(r)}${hex(g)}${hex(b)}`, fill: `#${hex(dark(r))}${hex(dark(g))}${hex(dark(b))}` }
}
