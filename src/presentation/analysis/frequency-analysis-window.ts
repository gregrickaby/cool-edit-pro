// Analyze > Show Frequency Analysis: Cool Edit's modeless spectrum window. It shows the spectrum at the
// cursor or the selection's center, and the live spectrum during playback. The template isn't in cool-edit-ui.ts,
// so it is written out here by hand, with its custom toggle buttons as push buttons.

import { errorText } from '../../domain/error-text.ts'
import type { DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { layoutDialog } from '../dialog-layout.ts'
import { drawRuler, placeBox, rulerColours } from './ruler.ts'
import type { RulerView } from './ruler.ts'
import { FA_ID, FA_MIN_HEIGHT, FA_MIN_WIDTH, frequencyAnalysisLayout } from './frequency-analysis-layout.ts'
import type { FaBase } from './frequency-analysis-layout.ts'
import type { EditChannel } from '../../domain/audio.ts'
import {
  FREQUENCY_ANALYSIS_FFT_SIZES,
  FREQUENCY_ANALYSIS_SCAN_MIN_FRAMES,
  FREQUENCY_ANALYSIS_WINDOWS,
  analyzeFrequency,
  clampFrequencyAnalysisSettings,
  dominantFrequency,
  frequencyAnalysisDefaults,
  liveFrequency,
  scanFrequency,
} from '../../domain/frequency-analysis.ts'
import type { FrequencyAnalysisSettings } from '../../domain/frequency-analysis.ts'
import {
  FREQUENCY_DB_BOTTOM,
  FREQUENCY_DB_TOP,
  HOLD_COLOURS,
  clipboardHeader,
  colorrefToCss,
  columnDb,
  dominantReadout,
  frequencyClipboardText,
  frequencyRange,
  frequencyViewModes,
  holdButtonColours,
  hoverBin,
  hoverReadout,
  hzAtX,
  noteLabel,
  spectrumPalette,
  shownSpectra,
  viewStyle,
  windowLabel,
  yOfDb,
} from './frequency-analysis-model.ts'

const ID = FA_ID

const VISIBLE_PUSH = 1342242816
const DROP_LIST = 1344339971

export const FREQUENCY_ANALYSIS_TEMPLATE: DialogTemplate = {
  caption: 'Frequency Analysis',
  w: 302,
  h: 194,
  style: 2429026496,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['CHECK', ID.linear, 4, 4, 53, 10, 'Linear View', 1342242819],
    ['STATIC', 3101, 219, 5, 20, 8, 'Hold', 1342308354],
    ['PUSH', ID.holds[0], 244, 4, 12, 9, '1', VISIBLE_PUSH],
    ['PUSH', ID.holds[1], 258, 4, 12, 9, '2', VISIBLE_PUSH],
    ['PUSH', ID.holds[2], 272, 4, 12, 9, '3', VISIBLE_PUSH],
    ['PUSH', ID.holds[3], 286, 4, 12, 9, '4', VISIBLE_PUSH],
    ['STATIC', ID.graph, 4, 16, 294, 106, '', 1342177287],
    ['STATIC', ID.hover, 4, 124, 145, 10, '', 1342308352],
    ['STATIC', ID.peak, 154, 124, 144, 10, ' ', 1342308352],
    ['COMBOBOX', ID.view, 4, 138, 80, 83, '', DROP_LIST],
    ['STATIC', 3281, 4, 159, 29, 8, 'FFT Size', 1342308354],
    ['COMBOBOX', ID.fftSize, 38, 157, 42, 105, '', DROP_LIST],
    ['COMBOBOX', ID.window, 82, 157, 86, 81, '', DROP_LIST],
    ['STATIC', 3100, 4, 179, 34, 8, 'Reference', 1342308354],
    ['EDIT', ID.reference, 42, 178, 23, 12, '', 1342242944],
    ['STATIC', 3099, 68, 180, 18, 8, 'dBFS', 1342308352],
    ['PUSH', ID.copy, 95, 179, 62, 10, 'Copy to Clipboard', VISIBLE_PUSH],
    ['PUSH', ID.scan, 209, 138, 40, 10, 'Scan', VISIBLE_PUSH],
    ['PUSH', ID.advanced, 258, 137, 40, 10, 'Advanced', VISIBLE_PUSH],
    ['STATIC', ID.note, 105, 4, 46, 10, '', 1342308352],
  ],
}

/** What the window reads from the open file. */
export interface AnalysisSource {
  channels: readonly Float32Array[]
  sampleRate: number
  cursor: number
  selection: { start: number; end: number } | null
  edit: EditChannel
  /** The play position, or null when not playing. */
  playhead: number | null
}

export interface AnalysisWindowOptions {
  /** The open file, or null when there's no audio. */
  source: () => AnalysisSource | null
  status: (message: string) => void
}

export interface AnalysisWindow {
  /** Redraws on the next animation frame. */
  refresh(): void
  focus(): void
  readonly closed: boolean
}

// Kept for the session, as Cool Edit keeps them in its settings.
let settings: FrequencyAnalysisSettings = { ...frequencyAnalysisDefaults }
let viewValue = 2
let advanced = false
let prefsChanged: () => void = () => {}

/** The window's saved choices: its settings, the view list and Advanced. */
export function frequencyAnalysisPrefs(): FrequencyAnalysisSettings & { view: number; advanced: boolean } {
  return { ...settings, view: viewValue, advanced }
}

/** Restores saved choices before the window opens. */
export function restoreFrequencyAnalysisPrefs(
  p: FrequencyAnalysisSettings & { view: number; advanced: boolean },
): void {
  settings = clampFrequencyAnalysisSettings(p)
  viewValue = p.view
  advanced = p.advanced
}

/** Calls `fn` after the window changes one of its saved choices. */
export function onFrequencyAnalysisPrefsChange(fn: () => void): void {
  prefsChanged = fn
}

/** The controls the layout can hide: the Advanced ones, the view list and the note. */
const LAYOUT_IDS = [ID.fftLabel, ID.fftSize, ID.window, ID.refLabel, ID.reference, ID.dbfs, ID.copy, ID.view, ID.note]

/** The template's control sizes in pixels, which the layout keeps. */
function baseSizes(): FaBase {
  const sizes = new Map(layoutDialog(FREQUENCY_ANALYSIS_TEMPLATE).controls.map((c) => [c.id, c.rect]))
  const rect = (id: number) => sizes.get(id) ?? { x: 0, y: 0, w: 0, h: 0 }
  return {
    linear: { w: rect(ID.linear).w, h: rect(ID.linear).h },
    holdLabel: { w: rect(ID.holdLabel).w },
    advanced: { w: rect(ID.advanced).w, h: rect(ID.advanced).h },
    view: { w: rect(ID.view).w },
    fftLabel: { w: rect(ID.fftLabel).w },
    fftSize: { w: rect(ID.fftSize).w },
    refLabel: { w: rect(ID.refLabel).w },
    reference: { w: rect(ID.reference).w },
    dbfs: { w: rect(ID.dbfs).w },
  }
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** Opens the Frequency Analysis window. */
export function openFrequencyAnalysis(o: AnalysisWindowOptions): AnalysisWindow {
  const h: DialogHandle = openDialog(FREQUENCY_ANALYSIS_TEMPLATE, {
    modeless: true,
    resizable: { minWidth: FA_MIN_WIDTH, minHeight: FA_MIN_HEIGHT },
  })
  const canvas = h.control(ID.graph) as HTMLCanvasElement
  const ctx = canvas.getContext('2d')
  canvas.parentElement?.classList.add('takes-pointer')
  const rulerX = document.createElement('canvas')
  const rulerY = document.createElement('canvas')
  for (const r of [rulerX, rulerY]) {
    r.className = 'dlg-ruler'
    r.setAttribute('aria-hidden', 'true')
    h.body.append(r)
  }
  const frames = [0, 1, 2].map(() => {
    const f = document.createElement('div')
    f.className = 'dlg-analysis-frame'
    h.body.append(f)
    return f
  })
  const base = baseSizes()
  const applyLayout = () => {
    const l = frequencyAnalysisLayout({
      width: h.size.width,
      height: h.size.height,
      advanced,
      bigNotes: true,
      base,
    })
    for (const [id, b] of l.rects) h.setRect(id, b)
    for (const id of LAYOUT_IDS) h.setVisible(id, !l.hidden.has(id))
    placeBox(rulerX, l.rulerX)
    placeBox(rulerY, l.rulerY)
    placeBox(frames[0], l.frame)
    placeBox(frames[1], l.hoverFrame)
    placeBox(frames[2], l.peakFrame)
  }
  const holds: (Float32Array[] | null)[] = [null, null, null, null]
  let spectra: Float32Array[] = []
  let live: Float32Array[] | null = null
  let scanned: { key: string; spectra: Float32Array[] } | null = null
  let channels = 0
  let frame = 0
  let current: AnalysisSource | null = null

  for (const id of [...ID.holds, ID.scan, ID.copy]) h.control(id)?.classList.add('dlg-tool')
  ID.holds.forEach((id, i) => {
    const el = h.control(id)
    el?.setAttribute('aria-pressed', 'false')
    el?.classList.add('dlg-hold')
    const colours = holdButtonColours(i)
    el?.style.setProperty('--hold-up', colours.up)
    el?.style.setProperty('--hold-down', colours.down)
  })
  for (const id of [ID.hover, ID.peak]) h.control(id)?.classList.add('dlg-readout')
  h.control(ID.advanced)?.classList.add('dlg-tool')
  h.control(ID.note)?.classList.add('dlg-big-note')
  const showAdvanced = () => {
    h.control(ID.advanced)?.setAttribute('aria-pressed', String(advanced))
    applyLayout()
  }
  showAdvanced()
  h.onResize(() => {
    applyLayout()
    refresh()
  })
  let dominant: { key: string; text: string; note: string } | null = null

  h.setValue(ID.linear, settings.linearView)
  h.setOptions(
    ID.fftSize,
    FREQUENCY_ANALYSIS_FFT_SIZES.map(String),
    FREQUENCY_ANALYSIS_FFT_SIZES.indexOf(settings.fftSize as never),
  )
  h.setOptions(
    ID.window,
    FREQUENCY_ANALYSIS_WINDOWS.map(windowLabel),
    FREQUENCY_ANALYSIS_WINDOWS.indexOf(settings.window),
  )
  h.setValue(ID.reference, String(settings.referenceDb))

  const fillViews = (count: number) => {
    const modes = frequencyViewModes(count)
    if (!modes.some((m) => m.value === viewValue)) viewValue = 2
    h.setOptions(
      ID.view,
      modes.map((m) => m.label),
      modes.findIndex((m) => m.value === viewValue),
    )
  }

  const rangeKey = (s: AnalysisSource) =>
    `${s.selection ? `${s.selection.start}:${s.selection.end}` : s.cursor}:${s.channels[0]?.length}`

  const compute = (s: AnalysisSource) => {
    const shown = shownSpectra([...s.channels], s.edit)
    if (s.playhead !== null) {
      const h2 = settings.fftSize / 2
      const prev =
        live && live.length === shown.length && live[0].length === h2
          ? live
          : shown.map(() => new Float32Array(h2).fill(-300))
      live = liveFrequency(shown, s.playhead, settings, prev)
      return live
    }
    live = null
    if (scanned && scanned.key === rangeKey(s)) return scanned.spectra
    scanned = null
    const start = s.selection?.start ?? s.cursor
    const end = s.selection?.end ?? s.cursor
    return analyzeFrequency(shown, start, end, settings)
  }

  const showDominant = (s: AnalysisSource) => {
    const key = `${rangeKey(s)}:${settings.fftSize}:${settings.window}:${s.sampleRate}:${s.edit}`
    if (dominant?.key !== key) {
      const start = s.selection?.start ?? s.cursor
      const end = s.selection?.end ?? s.cursor
      const hz = s.channels.slice(0, 2).map((c) => dominantFrequency(c, start, end, settings, s.sampleRate))
      dominant = {
        key,
        text: dominantReadout(hz, s.channels.length, s.edit),
        note: noteLabel(hz, s.channels.length, s.edit),
      }
    }
    const line = h.control(ID.peak)
    if (line) line.textContent = dominant.text
    const note = h.control(ID.note)
    if (note) note.textContent = dominant.note
  }

  const drawSpectrum = (
    db: Float32Array,
    palette: { line: string; fill: string },
    kind: 'lines' | 'area' | 'bars',
    s: AnalysisSource,
  ) => {
    if (!ctx) return
    const w = canvas.width
    const hgt = canvas.height
    const range = frequencyRange(settings.linearView, s.sampleRate, settings.fftSize)
    const bar = kind === 'bars' ? 4 : 1
    ctx.strokeStyle = palette.line
    ctx.fillStyle = kind === 'lines' ? palette.line : palette.fill
    ctx.beginPath()
    for (let x = 0; x < w; x += bar) {
      const hz0 = hzAtX(x, w, range, settings.linearView)
      const hz1 = hzAtX(x + bar, w, range, settings.linearView)
      const y = Math.max(0, Math.min(hgt, yOfDb(columnDb(db, s.sampleRate, settings.fftSize, hz0, hz1), hgt)))
      if (kind === 'bars') ctx.rect(x, y, bar - 1, hgt - y)
      else if (x === 0) ctx.moveTo(x + 0.5, y)
      else ctx.lineTo(x + 0.5, y)
    }
    if (kind === 'lines') ctx.stroke()
    else if (kind === 'area') {
      ctx.stroke()
      ctx.lineTo(w, hgt)
      ctx.lineTo(0, hgt)
      ctx.closePath()
      ctx.fill()
      ctx.beginPath()
      for (let x = 0; x < w; x += bar) {
        const hz0 = hzAtX(x, w, range, settings.linearView)
        const hz1 = hzAtX(x + bar, w, range, settings.linearView)
        const y = Math.max(0, Math.min(hgt, yOfDb(columnDb(db, s.sampleRate, settings.fftSize, hz0, hz1), hgt)))
        if (x === 0) ctx.moveTo(x + 0.5, y)
        else ctx.lineTo(x + 0.5, y)
      }
      ctx.stroke()
    } else ctx.fill()
  }

  /** Draws both rulers, then the grid on the lines of their labelled ticks. */
  const drawGrid = (sampleRate: number) => {
    if (!ctx) return
    const w = canvas.width
    const hgt = canvas.height
    const range = frequencyRange(settings.linearView, sampleRate, settings.fftSize)
    const xView: RulerView = {
      start: range.min,
      end: range.max,
      kind: settings.linearView ? 'linear' : 'log',
      caption: 'Hz',
    }
    const yView: RulerView = { start: FREQUENCY_DB_TOP, end: FREQUENCY_DB_BOTTOM, kind: 'db', caption: 'dB' }
    const colours = rulerColours()
    const xTicks = drawRuler(rulerX, xView, false, colours)
    const yTicks = drawRuler(rulerY, yView, true, colours)
    ctx.fillStyle = css('--wave-bg')
    ctx.fillRect(0, 0, w, hgt)
    ctx.strokeStyle = css('--wave-grid')
    ctx.beginPath()
    const xScale = w / rulerX.width
    const yScale = hgt / rulerY.height
    for (const t of xTicks) {
      if (!t.major) continue
      const x = Math.round(t.pos * xScale) + 0.5
      ctx.moveTo(x, 0)
      ctx.lineTo(x, hgt)
    }
    for (const t of yTicks) {
      if (!t.major) continue
      const y = Math.round(t.pos * yScale) + 0.5
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
    }
    ctx.stroke()
  }

  const draw = () => {
    frame = 0
    if (h.closed) return
    const s = o.source()
    current = s
    drawGrid(s?.sampleRate ?? 44100)
    if (!s || !s.channels.length || !(s.channels[0]?.length > 0)) {
      spectra = []
      h.setEnabled(ID.scan, false)
      h.setEnabled(ID.copy, false)
      return
    }
    if (s.channels.length !== channels) {
      channels = s.channels.length
      fillViews(channels)
    }
    spectra = compute(s)
    if (s.playhead === null) showDominant(s)
    const len = s.selection ? s.selection.end - s.selection.start : 0
    h.setEnabled(ID.scan, len > FREQUENCY_ANALYSIS_SCAN_MIN_FRAMES && s.playhead === null)
    h.setEnabled(ID.copy, true)
    const { kind, leftOnTop } = viewStyle(viewValue)
    holds.forEach((held, i) => {
      if (!held) return
      held.forEach((d, c) => {
        if (d.length === settings.fftSize / 2) {
          const colour = colorrefToCss(c ? HOLD_COLOURS[i].right : HOLD_COLOURS[i].left)
          drawSpectrum(d, { line: colour, fill: colour }, 'lines', s)
        }
      })
    })
    const palettes =
      spectra.length > 1
        ? [spectrumPalette(css('--wave')), spectrumPalette(css('--wave-sel'))]
        : [spectrumPalette(css('--wave'))]
    const order = spectra.length > 1 && leftOnTop ? [1, 0] : spectra.map((_, i) => i)
    for (const c of order) drawSpectrum(spectra[c], palettes[c], kind, s)
  }

  let frameView = h.view
  const refresh = () => {
    if (h.closed) return
    if (frame) {
      if (frameView === h.view) return
      frameView.cancelAnimationFrame(frame)
    }
    frameView = h.view
    frame = frameView.requestAnimationFrame(draw)
  }

  const readSettings = () => {
    const ref = Number.parseFloat(String(h.value(ID.reference)))
    const size = Number(h.value(ID.fftSize))
    const win = FREQUENCY_ANALYSIS_WINDOWS.find((w) => windowLabel(w) === h.value(ID.window)) ?? settings.window
    settings = clampFrequencyAnalysisSettings({
      fftSize: size,
      window: win,
      referenceDb: Number.isFinite(ref) ? ref : 0,
      linearView: Boolean(h.value(ID.linear)),
    })
    scanned = null
    prefsChanged()
    refresh()
  }

  h.onCommand(ID.linear, readSettings)
  h.onCommand(ID.window, readSettings)
  h.onCommand(ID.reference, readSettings)
  h.onCommand(ID.fftSize, () => {
    holds.fill(null)
    for (const id of ID.holds) h.setValue(id, false)
    readSettings()
  })
  h.onCommand(ID.view, (label) => {
    viewValue = frequencyViewModes(channels).find((m) => m.label === label)?.value ?? 2
    prefsChanged()
    refresh()
  })

  ID.holds.forEach((id, i) => {
    h.onCommand(id, () => {
      const on = !holds[i]
      holds[i] = on ? spectra.map((d) => d.slice()) : null
      h.setValue(id, on)
      refresh()
    })
  })

  h.onCommand(ID.advanced, () => {
    advanced = !advanced
    prefsChanged()
    showAdvanced()
    refresh()
  })

  h.onCommand(ID.scan, () => {
    const s = current
    if (!s?.selection) return
    try {
      const shown = shownSpectra([...s.channels], s.edit)
      scanned = { key: rangeKey(s), spectra: scanFrequency(shown, s.selection.start, s.selection.end, settings) }
    } catch (e) {
      o.status(errorText(e))
    }
    refresh()
  })

  h.onCommand(ID.copy, () => {
    const s = current
    if (!s || !spectra.length) return
    const text = frequencyClipboardText(
      spectra,
      s.sampleRate,
      settings.fftSize,
      clipboardHeader(s.channels.length, s.edit),
    )
    navigator.clipboard
      .writeText(text)
      .then(() => o.status('Copied the frequency analysis.'))
      .catch(() => o.status('The browser didn’t allow copying to the clipboard.'))
  })

  canvas.addEventListener('pointermove', (e) => {
    const s = current
    if (!s || !spectra.length) return
    const r = canvas.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * canvas.width
    const range = frequencyRange(settings.linearView, s.sampleRate, settings.fftSize)
    const bin = hoverBin(spectra, x, canvas.width, range, settings.linearView, s.sampleRate, settings.fftSize)
    const el = h.control(ID.hover)
    if (el) el.textContent = hoverReadout(bin, spectra, s.sampleRate, settings.fftSize, s.channels.length, s.edit)
  })
  canvas.addEventListener('pointerleave', () => {
    const el = h.control(ID.hover)
    if (el) el.textContent = ''
  })

  h.onClose(() => {
    if (frame) frameView.cancelAnimationFrame(frame)
    frame = 0
  })

  draw()
  return {
    refresh,
    focus: () => (h.root.querySelector('.dlg') as HTMLElement | null)?.focus(),
    get closed() {
      return h.closed
    },
  }
}
