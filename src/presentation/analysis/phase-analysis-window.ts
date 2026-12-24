// Analyze > Show Phase Analysis: Cool Edit's modeless phase scope. It plots a block of left against right
// samples around the cursor, the selection's center, or the play position. The template isn't in cool-edit-ui.ts,
// so it is written out here by hand, with its custom toggle buttons as push buttons. Its
// right-click menu has Allow Drawing, which shows the Draw tool after a confirm, Spin, and Edit Spin Rate.

import type { DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import { openCheckMenu } from '../shell/context-menu.ts'
import { layoutDialog } from '../dialog-layout.ts'
import { drawRuler, placeBox, rulerColours } from './ruler.ts'
import type { RulerView } from './ruler.ts'
import { PA_ID, PA_MIN_HEIGHT, PA_MIN_WIDTH, phaseAnalysisLayout } from './phase-analysis-layout.ts'
import type { PaBase } from './phase-analysis-layout.ts'
import {
  clampPhaseAnalysisSettings,
  defaultPhaseAnalysisSettings,
  phaseAnalysisBlockStart,
  phaseAnalysisPairs,
  phaseAnalysisPlot,
} from '../../domain/phase-analysis.ts'
import type { PhaseAnalysisSettings } from '../../domain/phase-analysis.ts'
import type { AnalysisWindow, AnalysisWindowOptions } from './frequency-analysis-window.ts'
import {
  PHASE_MODES,
  PHASE_SAMPLE_SIZES,
  phaseAxisLabels,
  formatSpinRate,
  parseSpinRate,
  phaseBlockRange,
  phaseDrawPair,
  phaseMenuItems,
  phaseModeAfterSpinToggle,
  phasePenCss,
} from './phase-analysis-model.ts'

const ID = { ...PA_ID, midSide: 3127 } as const

const DROP_LIST = 1344339971
const HIDDEN_PUSH = 1073807361

export const PHASE_ANALYSIS_TEMPLATE: DialogTemplate = {
  caption: 'Phase Analysis',
  w: 262,
  h: 178,
  style: 2429026496,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['STATIC', 3281, 175, 163, 28, 8, '&Samples', 1342308354],
    ['COMBOBOX', ID.samples, 215, 162, 44, 77, '', DROP_LIST],
    ['STATIC', ID.graph, 4, 4, 254, 152, '', 1342177287],
    ['PUSH', ID.normalize, 4, 164, 40, 10, '&Normalize', 1342242816],
    ['PUSH', ID.draw, 47, 164, 23, 10, '&Draw', HIDDEN_PUSH],
    ['PUSH', ID.midSide, 73, 164, 23, 10, '&M-S', HIDDEN_PUSH],
    ['COMBOBOX', ID.mode, 107, 161, 44, 77, '', DROP_LIST],
  ],
}

/** The Edit Spin Rate dialog. */
export const SPIN_RATE_TEMPLATE: DialogTemplate = {
  caption: 'Phase Plot Spinning Rate',
  w: 181,
  h: 39,
  style: 2429026496,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['EDIT', 3524, 51, 12, 30, 12, '', 1350631552],
    ['PUSH', 1, 144, 4, 33, 14, 'OK', 1342242817],
    ['PUSH', 2, 144, 21, 33, 14, 'Cancel', 1342242816],
    ['STATIC', 3097, 83, 14, 10, 8, 'Hz', 1342308352],
    ['STATIC', 3099, 7, 14, 40, 8, 'Spin Axis at', 1342308354],
  ],
}

const VISIBLE_CHILD = 0x50000000
const PUSH = VISIBLE_CHILD | 0x00010000

/** Allow Drawing's confirm, with Cool Edit's text, caption and Yes/No buttons. */
export const ALLOW_DRAW_TEMPLATE: DialogTemplate = {
  caption: 'Power User feature',
  w: 260,
  h: 92,
  style: 0,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    [
      'STATIC',
      65535,
      10,
      8,
      240,
      42,
      "This feature provides a 'Draw' button, which can allow direct manipulation of stereo audio samples by drawing " +
        'them into the phase plot.  This operation is destructive (it changes the underlying samples - similar to what ' +
        "happens during a 'record' operation).",
      VISIBLE_CHILD,
    ],
    ['STATIC', 65535, 10, 52, 240, 10, 'Are you sure you want to enable this feature?', VISIBLE_CHILD],
    ['PUSH', 6, 76, 70, 48, 14, '&Yes', PUSH | 1],
    ['PUSH', 7, 136, 70, 48, 14, '&No', PUSH],
  ],
}

/** The Draw tool's use cases on the open file. */
export interface PhaseDrawActions {
  begin: () => boolean
  frame: (left: number, right: number) => boolean
  end: () => number
}

export interface PhaseAnalysisOptions extends AnalysisWindowOptions {
  draw: PhaseDrawActions
}

/** The diagonals' pen: COLORREF 0x96, a dark red. */
const DIAGONAL = '#960000'

// Kept for the session, as Cool Edit keeps them in its settings.
let settings: PhaseAnalysisSettings = { ...defaultPhaseAnalysisSettings }
// Cool Edit's MS flag, which Spin keeps, and Allow Drawing (ShowDraw).
let midSide = false
let allowDraw = false
let prefsChanged: () => void = () => {}

/** The window's saved choices: its settings and the MS flag. Allow Drawing starts off each run. */
export function phaseAnalysisPrefs(): PhaseAnalysisSettings & { midSide: boolean } {
  return { ...settings, midSide }
}

/** Restores saved choices before the window opens. */
export function restorePhaseAnalysisPrefs(p: PhaseAnalysisSettings & { midSide: boolean }): void {
  settings = clampPhaseAnalysisSettings(p)
  midSide = p.midSide
}

/** Calls `fn` after the window changes one of its saved choices. */
export function onPhaseAnalysisPrefsChange(fn: () => void): void {
  prefsChanged = fn
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** Opens the Phase Analysis window. */
export function openPhaseAnalysis(o: PhaseAnalysisOptions): AnalysisWindow {
  const h = openDialog(PHASE_ANALYSIS_TEMPLATE, {
    modeless: true,
    resizable: { minWidth: PA_MIN_WIDTH, minHeight: PA_MIN_HEIGHT },
  })
  const canvas = h.control(ID.graph) as HTMLCanvasElement
  const ctx = canvas.getContext('2d')
  canvas.parentElement?.classList.add('takes-pointer')
  canvas.classList.add('phase-plot')
  const rulerX = document.createElement('canvas')
  const rulerY = document.createElement('canvas')
  for (const r of [rulerX, rulerY]) {
    r.className = 'dlg-ruler'
    r.setAttribute('aria-hidden', 'true')
    h.body.append(r)
  }
  const frame0 = document.createElement('div')
  frame0.className = 'dlg-analysis-frame'
  h.body.append(frame0)
  const sizes = new Map(layoutDialog(PHASE_ANALYSIS_TEMPLATE).controls.map((c) => [c.id, c.rect]))
  const base: PaBase = {
    samplesLabel: { w: sizes.get(ID.samplesLabel)?.w ?? 0 },
    samples: { w: sizes.get(ID.samples)?.w ?? 0 },
  }
  const applyLayout = () => {
    const l = phaseAnalysisLayout({ width: h.size.width, height: h.size.height, showDraw: allowDraw, base })
    for (const [id, b] of l.rects) h.setRect(id, b)
    for (const id of [ID.normalize, ID.mode, ID.draw]) h.setVisible(id, !l.hidden.has(id))
    placeBox(rulerX, l.rulerX)
    placeBox(rulerY, l.rulerY)
    placeBox(frame0, l.frame)
  }
  let frame = 0
  // The Draw tool starts off each time the window opens.
  let drawOn = false
  // The pointer making the stroke under way, so another finger can't write into it or end it.
  let strokePointer: number | null = null

  h.control(ID.normalize)?.classList.add('dlg-tool')
  h.control(ID.normalize)?.setAttribute('aria-pressed', String(settings.normalize))
  h.control(ID.draw)?.classList.add('dlg-tool')
  const showDrawButton = () => {
    applyLayout()
    if (!allowDraw) drawOn = false
    h.control(ID.draw)?.setAttribute('aria-pressed', String(drawOn))
  }
  const updateDrawEnabled = () => {
    const stereo = o.source()?.channels.length === 2
    h.setEnabled(ID.draw, stereo)
    if (!stereo && drawOn) {
      drawOn = false
      h.control(ID.draw)?.setAttribute('aria-pressed', 'false')
    }
  }
  showDrawButton()
  h.setOptions(ID.samples, PHASE_SAMPLE_SIZES.map(String), PHASE_SAMPLE_SIZES.indexOf(settings.samples))
  h.setOptions(
    ID.mode,
    PHASE_MODES.map((m) => m.label),
    PHASE_MODES.findIndex((m) => m.mode === settings.mode),
  )

  const drawBackground = () => {
    if (!ctx) return
    const w = canvas.width
    const hgt = canvas.height
    const labels = phaseAxisLabels(settings.mode, midSide)
    const colours = rulerColours()
    const xView: RulerView = { start: -1, end: 1, kind: 'linear', caption: labels.x }
    const yView: RulerView = { start: 1, end: -1, kind: 'linear', caption: labels.y }
    const xTicks = drawRuler(rulerX, xView, false, colours)
    const yTicks = drawRuler(rulerY, yView, true, colours)
    ctx.fillStyle = css('--wave-bg')
    ctx.fillRect(0, 0, w, hgt)
    ctx.strokeStyle = css('--wave-grid')
    ctx.beginPath()
    for (const t of xTicks) {
      if (!t.major) continue
      const x = Math.round((t.pos * w) / rulerX.width) + 0.5
      ctx.moveTo(x, 0)
      ctx.lineTo(x, hgt)
    }
    for (const t of yTicks) {
      if (!t.major) continue
      const y = Math.round((t.pos * hgt) / rulerY.height) + 0.5
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
    }
    ctx.stroke()
    if (settings.mode !== 'spin') {
      ctx.strokeStyle = DIAGONAL
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(w, hgt)
      ctx.moveTo(w, 0)
      ctx.lineTo(0, hgt)
      ctx.stroke()
    }
  }

  const draw = () => {
    frame = 0
    if (h.closed || !ctx) return
    updateDrawEnabled()
    drawBackground()
    const s = o.source()
    if (!s || !s.channels.length || !(s.channels[0]?.length > 0)) return
    const range = phaseBlockRange(s.cursor, s.selection, s.playhead)
    const blockStart = phaseAnalysisBlockStart(range.start, range.end, settings.samples)
    const { left, right } = phaseAnalysisPairs(s.channels, blockStart, settings.samples, s.edit)
    const w = canvas.width
    const hgt = canvas.height
    const plot = phaseAnalysisPlot(left, right, {
      mode: settings.mode,
      normalize: settings.normalize,
      spinRate: settings.spinRate,
      sampleRate: s.sampleRate,
      blockStart,
      width: w,
      height: hgt,
      xMin: -1,
      xMax: 1,
      yMin: -1,
      yMax: 1,
    })
    const p = plot.points
    for (let i = 0; i < plot.pens.length; i++) {
      ctx.strokeStyle = phasePenCss(plot.pens[i])
      ctx.beginPath()
      ctx.moveTo(p[2 * i] + 0.5, hgt - p[2 * i + 1] - 0.5)
      ctx.lineTo(p[2 * i + 2] + 0.5, hgt - p[2 * i + 3] - 0.5)
      ctx.stroke()
    }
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

  const setMode = (mode: PhaseAnalysisSettings['mode']) => {
    if (mode !== 'spin') midSide = mode === 'midSide'
    settings = { ...settings, mode }
    prefsChanged()
    h.setOptions(
      ID.mode,
      PHASE_MODES.map((m) => m.label),
      PHASE_MODES.findIndex((m) => m.mode === mode),
    )
    refresh()
  }

  const editSpinRate = () => {
    const d = openDialog(SPIN_RATE_TEMPLATE)
    d.setValue(3524, formatSpinRate(Math.max(1, settings.spinRate)))
    d.onCommand(1, () => {
      settings = { ...settings, spinRate: parseSpinRate(String(d.value(3524))) }
      prefsChanged()
      d.close('close')
      refresh()
    })
  }

  const toggleAllowDraw = () => {
    if (allowDraw) {
      allowDraw = false
      showDrawButton()
      refresh()
      return
    }
    const d = openDialog(ALLOW_DRAW_TEMPLATE)
    d.onCommand(6, () => {
      allowDraw = true
      d.close('close')
      showDrawButton()
      updateDrawEnabled()
      refresh()
    })
    d.onCommand(7, () => d.close('close'))
  }

  h.root.addEventListener('contextmenu', (e) => {
    if (!(e instanceof MouseEvent)) return
    e.preventDefault()
    openCheckMenu(e, phaseMenuItems(allowDraw, settings.mode === 'spin'), (id) => {
      if (id === 'allow-draw') toggleAllowDraw()
      else if (id === 'spin') setMode(phaseModeAfterSpinToggle(settings.mode, midSide))
      else if (id === 'spin-rate') editSpinRate()
    })
  })

  h.onCommand(ID.draw, () => {
    drawOn = !drawOn
    h.control(ID.draw)?.setAttribute('aria-pressed', String(drawOn))
  })

  // A point in the plot, in CSS pixels from its top left, or null outside it.
  const plotPoint = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    if (x < 0 || y < 0 || x >= r.width || y >= r.height) return null
    return { x, y, w: r.width, h: r.height }
  }
  const endStroke = () => {
    if (strokePointer === null) return
    strokePointer = null
    o.draw.end()
    refresh()
  }
  const liftPointer = (e: PointerEvent) => {
    if (e.pointerId === strokePointer) endStroke()
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!drawOn || strokePointer !== null || e.button !== 0 || !plotPoint(e)) return
    if (o.source()?.channels.length !== 2) return
    // The Sel fields apply on blur, and the cancelled mousedown would keep the focus in them.
    const focused = document.activeElement
    if (focused instanceof HTMLElement && !h.root.contains(focused)) focused.blur()
    if (!o.draw.begin()) return
    strokePointer = e.pointerId
    canvas.setPointerCapture(e.pointerId)
  })
  // Stops a stroke selecting text. Cancelling pointerdown would also drop this event, which closes open menus.
  canvas.addEventListener('mousedown', (e) => {
    if (strokePointer !== null) e.preventDefault()
  })
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== strokePointer) return
    const p = plotPoint(e)
    if (!p) return
    const pair = phaseDrawPair(p.x, p.y, p.w, p.h, settings.mode === 'spin' ? midSide : settings.mode === 'midSide')
    if (o.draw.frame(pair.left, pair.right)) refresh()
  })
  canvas.addEventListener('pointerup', liftPointer)
  canvas.addEventListener('pointercancel', liftPointer)
  canvas.addEventListener('lostpointercapture', liftPointer)

  const readSettings = () => {
    const mode = PHASE_MODES.find((m) => m.label === h.value(ID.mode))?.mode ?? settings.mode
    if (mode !== 'spin') midSide = mode === 'midSide'
    settings = clampPhaseAnalysisSettings({ ...settings, mode, samples: Number(h.value(ID.samples)) })
    prefsChanged()
    refresh()
  }
  h.onCommand(ID.samples, readSettings)
  h.onCommand(ID.mode, readSettings)
  h.onCommand(ID.normalize, () => {
    settings = { ...settings, normalize: !settings.normalize }
    h.setValue(ID.normalize, settings.normalize)
    prefsChanged()
    refresh()
  })
  h.onResize(() => {
    applyLayout()
    refresh()
  })
  h.onClose(() => {
    endStroke()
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
