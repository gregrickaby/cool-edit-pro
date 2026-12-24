// View math for the waveform canvas. `start` is the first visible sample,
// `spp` is samples per pixel.

import {
  DEFAULT_TEMPO,
  barsRulerLabel,
  beatFrames,
  formatBars,
  formatBarsLength,
  parseBars,
  startFrames,
  type Tempo,
} from '../domain/tempo.ts'

export interface View {
  start: number
  spp: number
}

export const MIN_SPP = 1 / 32

const maxSpp = (length: number, width: number) => Math.max(length / width, 1)

export function fitView(length: number, width: number): View {
  return { start: 0, spp: maxSpp(length, width) }
}

export function clampView(view: View, length: number, width: number): View {
  const spp = Math.min(maxSpp(length, width), Math.max(MIN_SPP, view.spp))
  const start = Math.min(Math.max(0, length - width * spp), Math.max(0, view.start))
  return { start, spp }
}

export const xToSample = (view: View, x: number) => view.start + x * view.spp
export const sampleToX = (view: View, sample: number) => (sample - view.start) / view.spp

/** A canvas's backing size in device pixels, and the pixel ratio it was drawn at. */
export interface DrawnSize {
  width: number
  height: number
  dpr: number
}

/** True when a canvas `css` pixels across, at pixel ratio `dpr`, no longer matches the size it was last drawn at. */
export function sizeDiffers(css: { width: number; height: number }, dpr: number, drawn: DrawnSize): boolean {
  return (
    dpr !== drawn.dpr ||
    Math.max(1, Math.round(css.width * dpr)) !== drawn.width ||
    Math.max(1, Math.round(css.height * dpr)) !== drawn.height
  )
}

/**
 * Clears a playhead canvas `w` by `h` CSS pixels and draws the line at `sample`, or nothing when it is null or out of
 * view.
 */
export function drawPlayhead(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  view: View,
  sample: number | null,
  color: string,
): void {
  // A pixel past the CSS size covers a backing store rounded up.
  g.clearRect(0, 0, w + 1, h + 1)
  if (sample === null) return
  const x = Math.round(sampleToX(view, sample)) + 0.5
  if (x < 0 || x > w) return
  g.strokeStyle = color
  g.beginPath()
  g.moveTo(x, 0)
  g.lineTo(x, h)
  g.stroke()
}

export function zoomAt(view: View, factor: number, anchorX: number, length: number, width: number): View {
  const anchor = xToSample(view, anchorX)
  const spp = clampView({ start: 0, spp: view.spp * factor }, length, width).spp
  return clampView({ start: anchor - anchorX * spp, spp }, length, width)
}

export function scrollBy(view: View, dx: number, length: number, width: number): View {
  return clampView({ start: view.start + dx * view.spp, spp: view.spp }, length, width)
}

/**
 * The view after a two-finger move. `from` and `to` are both fingers' x positions at the start
 * and now. The sample under the start midpoint stays under the current one, and the zoom follows
 * the change in the fingers' spread.
 */
export function touchView(
  view: View,
  from: [number, number],
  to: [number, number],
  length: number,
  width: number,
): View {
  const d0 = Math.abs(from[1] - from[0])
  const d1 = Math.abs(to[1] - to[0])
  const factor = d0 > 0 && d1 > 0 ? d0 / d1 : 1
  const anchor = xToSample(view, (from[0] + from[1]) / 2)
  const spp = clampView({ start: 0, spp: view.spp * factor }, length, width).spp
  return clampView({ start: anchor - ((to[0] + to[1]) / 2) * spp, spp }, length, width)
}

// [min, max] pairs, one per pixel column.
export function computePeaks(samples: Float32Array, view: View, width: number): Float32Array {
  const out = new Float32Array(width * 2)
  for (let x = 0; x < width; x++) {
    const a = Math.floor(view.start + x * view.spp)
    const b = Math.min(samples.length, Math.max(a + 1, Math.floor(view.start + (x + 1) * view.spp)))
    if (a >= samples.length) break
    let min = Infinity
    let max = -Infinity
    for (let i = a; i < b; i++) {
      const s = samples[i]
      if (s < min) min = s
      if (s > max) max = s
    }
    out[x * 2] = min
    out[x * 2 + 1] = max
  }
  return out
}

const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

// Ruler step in seconds so labels sit at least `minPx` apart.
export function tickStep(spp: number, sampleRate: number, minPx = 80): number {
  for (const s of STEPS) if ((s * sampleRate) / spp >= minPx) return s
  return STEPS[STEPS.length - 1]
}

export function formatTime(seconds: number): string {
  const ms = Math.round(Math.max(0, seconds) * 1000)
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${m}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
}

export function visibleRange(view: View, length: number, width: number): { start: number; end: number } {
  const start = Math.min(length, Math.max(0, view.start))
  return { start, end: Math.min(length, start + width * view.spp) }
}

const AMP_DB = [0, -3, -6, -9, -12, -18, -24]

// dB marks for the amplitude axis. `halfPx` is the height from the top to the
// center line. Marks closer than `minPx` to the previous mark or to the
// center line are dropped.
export function ampTicks(halfPx: number, minPx = 16): { db: number; amp: number }[] {
  const out: { db: number; amp: number }[] = []
  let lastY = -Infinity
  for (const db of AMP_DB) {
    const amp = Math.pow(10, db / 20)
    const y = halfPx * (1 - amp)
    if (y - lastY < minPx || halfPx * amp < minPx) continue
    out.push({ db, amp })
    lastY = y
  }
  return out
}

export const METER_FLOOR_DB = 72

export function meterFraction(db: number, floorDb = METER_FLOOR_DB): number {
  return Math.min(1, Math.max(0, (floorDb + db) / floorDb))
}

export type TimeFormat =
  | 'decimal'
  | 'cd75'
  | 'smpte30'
  | 'smpte-drop'
  | 'smpte2997'
  | 'smpte25'
  | 'smpte24'
  | 'samples'
  | 'bars'
  | 'custom'

/** The Display Time Format menu. `abbr` is the label in the ruler's corner box, `command` the View menu item's id. */
export const TIME_FORMATS: { id: TimeFormat; label: string; abbr: string; enabled: boolean; command: number }[] = [
  { id: 'decimal', label: 'Decimal (mm:ss.ddd)', abbr: 'hms', enabled: true, command: 351 },
  { id: 'cd75', label: 'Compact Disc 75 fps', abbr: '75 fps', enabled: true, command: 622 },
  { id: 'smpte30', label: 'SMPTE 30 fps', abbr: '30 fps', enabled: true, command: 619 },
  { id: 'smpte-drop', label: 'SMPTE Drop (29.97 fps)', abbr: '29.97d', enabled: false, command: 354 },
  { id: 'smpte2997', label: 'SMPTE 29.97 fps', abbr: '29.97', enabled: false, command: 618 },
  { id: 'smpte25', label: 'SMPTE 25 fps (EBU)', abbr: '25 fps', enabled: true, command: 620 },
  { id: 'smpte24', label: 'SMPTE 24 fps (Film)', abbr: '24 fps', enabled: true, command: 621 },
  { id: 'samples', label: 'Samples', abbr: 'smpl', enabled: true, command: 353 },
  { id: 'bars', label: 'Bars and Beats', abbr: 'bars', enabled: true, command: 358 },
  { id: 'custom', label: 'Custom Frames (mm:ss:ff)', abbr: 'custom', enabled: true, command: 352 },
]

const FRAME_RATES: Partial<Record<TimeFormat, number>> = { cd75: 75, smpte30: 30, smpte25: 25, smpte24: 24 }

/** Cool Edit's default Custom Time Code frame rate. */
export const DEFAULT_CUSTOM_FPS = 30

const frameRate = (format: TimeFormat, customFps: number) => (format === 'custom' ? customFps : FRAME_RATES[format])

/**
 * Formats a position in samples in the given time format. Custom Frames counts `customFps` frames a second, and Bars
 * and Beats reads `tempo`. Unimplemented formats fall back to decimal.
 */
export function formatTimeAs(
  format: TimeFormat,
  samples: number,
  sampleRate: number,
  customFps = DEFAULT_CUSTOM_FPS,
  tempo: Tempo = DEFAULT_TEMPO,
): string {
  if (format === 'bars') return formatBars(samples, sampleRate, tempo)
  if (format === 'samples') return String(Math.max(0, Math.round(samples)))
  const fps = frameRate(format, customFps)
  if (!fps) return formatTime(samples / sampleRate)
  const frames = Math.floor(Math.max(0, samples / sampleRate) * fps + 1e-9)
  const ff = frames % fps
  const totalSec = Math.floor(frames / fps)
  const s = totalSec % 60
  return `${Math.floor(totalSec / 60)}:${String(s).padStart(2, '0')}:${String(ff).padStart(2, '0')}`
}

/** A length in the given time format: as a position, except Bars and Beats counts from 0 with no song start. */
export function formatLengthAs(
  format: TimeFormat,
  samples: number,
  sampleRate: number,
  customFps = DEFAULT_CUSTOM_FPS,
  tempo: Tempo = DEFAULT_TEMPO,
): string {
  return format === 'bars'
    ? formatBarsLength(samples, sampleRate, tempo)
    : formatTimeAs(format, samples, sampleRate, customFps, tempo)
}

const SAMPLE_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000]

/**
 * The Bars and Beats ruler step in samples: the first of a tick, 2, 4, 8... ticks, a beat, then 1, 2, 4... bars that
 * leaves the ticks `minPx` apart.
 */
export function barsTickStep(spp: number, sampleRate: number, minPx: number, tempo: Tempo): number {
  const beat = beatFrames(sampleRate, tempo)
  const fits = (step: number) => step / spp >= minPx
  for (let n = 1; n < tempo.ticksPerBeat; n *= 2)
    if (fits((beat * n) / tempo.ticksPerBeat)) return (beat * n) / tempo.ticksPerBeat
  if (fits(beat)) return beat
  let bars = 1
  while (bars < 2 ** 30 && !fits(beat * tempo.beatsPerBar * bars)) bars *= 2
  return beat * tempo.beatsPerBar * bars
}

/** The sample the ruler's ticks count from: the song start in Bars and Beats, else 0. */
export function timeTickOrigin(format: TimeFormat, sampleRate: number, tempo: Tempo = DEFAULT_TEMPO): number {
  return format === 'bars' ? startFrames(sampleRate, tempo) : 0
}

/** Ruler step in samples so labels sit at least `minPx` apart. */
export function timeTickStepSamples(
  format: TimeFormat,
  spp: number,
  sampleRate: number,
  minPx = 80,
  customFps = DEFAULT_CUSTOM_FPS,
  tempo: Tempo = DEFAULT_TEMPO,
): number {
  if (format === 'bars') return barsTickStep(spp, sampleRate, minPx, tempo)
  if (format === 'samples') {
    for (const s of SAMPLE_STEPS) if (s / spp >= minPx) return s
    return SAMPLE_STEPS[SAMPLE_STEPS.length - 1]
  }
  const step = tickStep(spp, sampleRate, minPx)
  const fps = frameRate(format, customFps)
  if (!fps) return step * sampleRate
  return (Math.max(1, Math.ceil(step * fps - 1e-9)) * sampleRate) / fps
}

/** A ruler tick's label. Decimal labels drop the digits the step doesn't need. */
export function rulerLabel(
  format: TimeFormat,
  samples: number,
  sampleRate: number,
  stepSamples: number,
  customFps: number,
  tempo: Tempo = DEFAULT_TEMPO,
): string {
  if (format === 'bars') return barsRulerLabel(samples, sampleRate, tempo, stepSamples)
  const s = formatTimeAs(format, samples, sampleRate, customFps)
  if (format !== 'decimal') return s
  const step = stepSamples / sampleRate
  if (step >= 1) return s.slice(0, -4)
  if (step >= 0.1) return s.slice(0, -2)
  if (step >= 0.01) return s.slice(0, -1)
  return s
}

export type AmpFormat = 'samples' | 'normalized' | 'percent' | 'decibels'

/** The Vertical Scale Format menu. `command` is the View menu item's id. */
export const AMP_FORMATS: { id: AmpFormat; label: string; enabled: boolean; command: number }[] = [
  { id: 'samples', label: 'Sample Values', enabled: true, command: 378 },
  { id: 'normalized', label: 'Normalized Values', enabled: true, command: 379 },
  { id: 'percent', label: 'Percentage', enabled: true, command: 380 },
  { id: 'decibels', label: 'Decibels', enabled: true, command: 383 },
]

/** The time and amplitude ruler formats the user picked. */
export interface RulerFormats {
  time: TimeFormat
  amp: AmpFormat
}

const DEFAULT_RULER_FORMATS: RulerFormats = { time: 'decimal', amp: 'decibels' }

/** Reads saved ruler formats. Missing, unknown, or disabled ids get the defaults: decimal time and decibels. */
export function parseRulerFormats(text: string | null): RulerFormats {
  let raw: unknown = null
  try {
    raw = text ? JSON.parse(text) : null
  } catch {
    // Unreadable text gets the defaults.
  }
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const time = TIME_FORMATS.find((f) => f.enabled && f.id === o.time)?.id ?? DEFAULT_RULER_FORMATS.time
  const amp = AMP_FORMATS.find((f) => f.enabled && f.id === o.amp)?.id ?? DEFAULT_RULER_FORMATS.amp
  return { time, amp }
}

export const serializeRulerFormats = (f: RulerFormats): string => JSON.stringify(f)

const LINEAR_FRACTIONS = [1, 0.75, 0.5, 0.25]

const linearLabel = (format: AmpFormat, f: number) =>
  format === 'samples'
    ? String(Math.round(f * 32768))
    : format === 'percent'
      ? `${f * 100}%`
      : Number.isInteger(f)
        ? f.toFixed(1)
        : String(f)

/** Labelled marks above the center line, as fractions of full scale. `halfPx` is the height from the top to the center. */
export function ampAxisTicks(format: AmpFormat, halfPx: number, minPx = 16): { amp: number; label: string }[] {
  if (format === 'decibels') return ampTicks(halfPx, minPx).map(({ db, amp }) => ({ amp, label: String(db) }))
  const out: { amp: number; label: string }[] = []
  let lastY = -Infinity
  for (const amp of LINEAR_FRACTIONS) {
    const y = halfPx * (1 - amp)
    if (y - lastY < minPx || halfPx * amp < minPx) continue
    out.push({ amp, label: linearLabel(format, amp) })
    lastY = y
  }
  return out
}

/** The label at the center line of the amplitude ruler. */
export const ampCenterLabel = (format: AmpFormat) =>
  format === 'decibels' ? '-∞' : format === 'percent' ? '0%' : format === 'normalized' ? '0.0' : '0'

const OVERVIEW_MIN_PX = 8

/** The highlighted range in the overview bar: left edge and width in pixels along a track `trackPx` wide. */
export function overviewThumb(view: View, length: number, width: number, trackPx: number): { x: number; w: number } {
  const visible = width * view.spp
  if (!length || visible >= length) return { x: 0, w: trackPx }
  const w = Math.min(trackPx, Math.max(OVERVIEW_MIN_PX, (visible / length) * trackPx))
  const max = length - visible
  return { x: (Math.min(max, Math.max(0, view.start)) / max) * (trackPx - w), w }
}

/** The first visible sample when the thumb's left edge is at `thumbX` pixels. */
export function overviewStartAt(thumbX: number, spp: number, length: number, width: number, trackPx: number): number {
  const visible = width * spp
  const max = Math.max(0, length - visible)
  if (!max) return 0
  const { w } = overviewThumb({ start: 0, spp }, length, width, trackPx)
  const room = trackPx - w
  return room > 0 ? (Math.min(room, Math.max(0, thumbX)) / room) * max : 0
}

/**
 * Reads a time typed in the given format, as a sample position. Returns null when the text isn't a valid time.
 * Unimplemented formats read as decimal, as `formatTimeAs` writes them. Bars and Beats reads a position from the
 * song start, or with `absolute` false a length from 0.
 */
export function parseTimeAs(
  format: TimeFormat,
  text: string,
  sampleRate: number,
  customFps = DEFAULT_CUSTOM_FPS,
  tempo: Tempo = DEFAULT_TEMPO,
  absolute = true,
): number | null {
  const t = text.trim()
  if (!t) return null
  if (format === 'bars') return parseBars(t, sampleRate, tempo, absolute)
  if (format === 'samples') return /^\d+$/.test(t) ? Number(t) : null
  const parts = t.split(':')
  if (parts.length > 4) return null
  const fps = frameRate(format, customFps)
  const decimalLast = !fps
  if (!parts.every((p, i) => (i === parts.length - 1 && decimalLast ? /^\d+(\.\d*)?$|^\.\d+$/ : /^\d+$/).test(p)))
    return null
  const nums = parts.map(Number)
  if (fps) {
    const frames = nums.pop() as number
    if (frames >= fps) return null
    const seconds = nums.reduce((acc, n) => acc * 60 + n, 0)
    return Math.round(((seconds * fps + frames) / fps) * sampleRate)
  }
  if (parts.length > 3) return null
  return Math.round(nums.reduce((acc, n) => acc * 60 + n, 0) * sampleRate)
}

export type SelectionField = 'begin' | 'end' | 'length'

/** The range after the user types `value` (in samples) into one Sel field. With no selection, Begin is the cursor. */
export function editSelection(
  field: SelectionField,
  value: number,
  sel: { start: number; end: number } | null,
  cursor: number,
): { start: number; end: number } {
  const start = sel ? sel.start : cursor
  if (field === 'begin') return { start: value, end: sel ? sel.end : value }
  if (field === 'end') return { start, end: value }
  return { start, end: start + value }
}

/** The view for a typed begin and end, or null when the range is empty or backwards. */
export function viewFromRange(beginSamples: number, endSamples: number, width: number, length: number): View | null {
  if (endSamples <= beginSamples) return null
  return clampView({ start: beginSamples, spp: (endSamples - beginSamples) / width }, length, width)
}

/** Zooms in 4x with `edgeSamples` in the middle of the view. */
export function edgeView(view: View, edgeSamples: number, length: number, width: number): View {
  const spp = clampView({ start: 0, spp: view.spp / 4 }, length, width).spp
  return clampView({ start: edgeSamples - (width * spp) / 2, spp }, length, width)
}

export const MAX_AMP_ZOOM = 32

/** One step of vertical zoom: `dir` is 1 to zoom in and -1 to zoom out. */
export function stepAmpZoom(zoom: number, dir: 1 | -1): number {
  return Math.min(MAX_AMP_ZOOM, Math.max(1, dir > 0 ? zoom * 2 : zoom / 2))
}

/** Amplitude marks that fit in the view. `scalePx` is the full-scale height at zoom 1, `halfPx` the center-to-edge height. */
export function visibleAmpTicks(
  format: AmpFormat,
  scalePx: number,
  zoom: number,
  halfPx: number,
  minPx = 16,
): { amp: number; label: string }[] {
  return ampAxisTicks(format, scalePx * zoom, minPx).filter((t) => scalePx * zoom * t.amp <= halfPx + 0.5)
}

export interface Lane {
  /** Channel index drawn in this lane. */
  channel: number
  topPx: number
  heightPx: number
  midPx: number
}

/** One lane per channel, stacked from the top and sharing the canvas height. */
export function laneLayout(heightPx: number, channels: number): Lane[] {
  const count = Math.max(1, channels)
  const h = heightPx / count
  return Array.from({ length: count }, (_, channel) => ({
    channel,
    topPx: channel * h,
    heightPx: h,
    midPx: channel * h + h / 2,
  }))
}

export type LaneZone = 'left' | 'right' | 'both'

/** Where y falls: the top quarter of the left lane and the bottom quarter of the right lane pick one channel. */
export function laneZoneAt(yPx: number, heightPx: number, channels: number): { zone: LaneZone; channel: number } {
  if (channels < 2) return { zone: 'both', channel: 0 }
  const lane = heightPx / 2
  const channel = yPx < lane ? 0 : 1
  if (channel === 0 && yPx < lane / 4) return { zone: 'left', channel }
  if (channel === 1 && yPx >= heightPx - lane / 4) return { zone: 'right', channel }
  return { zone: 'both', channel }
}

/** The channels a selection highlights: the active channel, or all of them. */
export function highlightedChannels(active: LaneZone, channels: number): number[] {
  if (channels < 2 || active === 'both') return Array.from({ length: Math.max(1, channels) }, (_, i) => i)
  return [active === 'left' ? 0 : 1]
}

/** A CSS cursor: a boxed L or R for the one-channel zones, the I-beam or the arrow elsewhere. */
export function laneCursor(zone: LaneZone, pointer: 'arrow' | 'ibeam' = 'ibeam'): string {
  const plain = pointer === 'arrow' ? 'default' : 'text'
  if (zone === 'both') return plain
  const glyph =
    zone === 'left'
      ? '<path d="M8 6v12h8" fill="none" stroke="black" stroke-width="2.5"/>'
      : '<path d="M8 18V6h5a3.5 3.5 0 0 1 0 7H8m5 0 4 5" fill="none" stroke="black" stroke-width="2.5"/>'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect x="1.5" y="1.5" width="21" height="21" fill="white" stroke="black"/>${glyph}</svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, ${plain}`
}

/**
 * Whether auto-scroll still waits after a manual scroll or zoom during playback. With `enter` it waits until the play
 * cursor is on screen; with `abort` until playback stops, which clears `held`; with `immediate` never.
 */
export function autoScrollHeld(
  resume: 'abort' | 'enter' | 'immediate',
  held: boolean,
  playheadInView: boolean,
): boolean {
  if (!held || resume === 'immediate') return false
  return resume === 'abort' || !playheadInView
}

/** The boundary lines' level as a fraction of full scale, from Display Lines at (dB). */
export function boundaryLevel(db: number): number {
  return 10 ** (db / 20)
}
