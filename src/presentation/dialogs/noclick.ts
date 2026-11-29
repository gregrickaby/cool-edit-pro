// Click/Pop Eliminator (noclick/500): detection levels and thresholds with their graph, verification options, and
// correction settings. Find Threshold Levels Only measures the selection's levels, and Auto Find All Levels its levels
// and thresholds. Fill Single Click Now isn't implemented, so it stays off.

import { errorText } from '../../domain/error-text.ts'
import {
  CLICK_POP_ELIMINATOR_DEFAULTS,
  applyClickPopEliminator,
  clampClickPopEliminator,
  clickFftSize,
  type ClickPopEliminatorSettings,
} from '../../domain/effects/click-pop-eliminator.ts'
import {
  clickThresholdAt,
  clickThresholdTables,
  findClickThresholdLevels,
} from '../../domain/effects/click-pop-detector.ts'
import { fillSingleClick } from '../../domain/effects/click-pop-fill-single.ts'
import { autoFindClickLevels } from '../../domain/effects/click-pop-autofind.ts'
import type { Channels } from '../../domain/audio.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'
import { measuring } from './measure.ts'

const ID = {
  ok: 1,
  help: 300,
  preview: 9,
  /** The template has no Bypass box, so Preview always plays the effect. */
  bypass: -1,
  autoFind: 1047,
  findLevels: 1036,
  fillSingle: 1029,
  sensitivity: 1048,
  discrimination: 1049,
  presets: 1045,
  graph: 1038,
  second: 1031,
  pulse: 1053,
  link: 1054,
  smooth: 1046,
  bigCheck: 1041,
  bigValue: 1042,
  multiCheck: 1032,
  multiValue: 1033,
  autoFft: 1034,
  fftSize: 111,
  oversamples: 1026,
  runSize: 1028,
}

const LEVEL_IDS = {
  max: { db: 113, detect: 110, reject: 1030 },
  avg: { db: 1037, detect: 115, reject: 1039 },
  min: { db: 114, detect: 112, reject: 1035 },
} as const

// The limits Cool Edit's dialog clamps each box to when it reads it.
export const THRESHOLD_SPEC: ValueSpec = { min: 1, max: 150, decimals: 1 }
export const LEVEL_DB_SPEC: ValueSpec = { min: -120, max: 10, decimals: 1 }
export const SENSITIVITY_SPEC: ValueSpec = { min: 4, max: 50, decimals: 1 }
export const DISCRIMINATION_SPEC: ValueSpec = { min: 2, max: 100, decimals: 1 }
export const BIG_POPS_SPEC: ValueSpec = { min: 30, max: 200, decimals: 1 }
export const PASSES_SPEC: ValueSpec = { min: 1, max: 32, decimals: 0 }
export const FFT_SPEC: ValueSpec = { min: 8, max: 4096, decimals: 0 }
export const OVERSAMPLES_SPEC: ValueSpec = { min: 0, max: 300, decimals: 0 }
export const RUN_SIZE_SPEC: ValueSpec = { min: 0, max: 1000, decimals: 0 }

export const GRAPH_DB = { min: -80, max: 0 }
export const GRAPH_THRESHOLD = { min: 0, max: 65 }

export interface ControlState {
  reject: boolean
  bigPops: boolean
  passes: boolean
  fftSize: boolean
}

/** Cool Edit's enable rules: the reject boxes need Second Level Verification, the FFT size is typed only without Auto. */
export function controlState(p: ClickPopEliminatorSettings): ControlState {
  return { reject: p.secondLevel, bigPops: p.bigPops, passes: p.multiplePass, fftSize: !p.fftAuto }
}

/** Why the settings can't run, such as threshold levels that don't differ, or '' when they can. */
export function settingsError(p: ClickPopEliminatorSettings): string {
  try {
    applyClickPopEliminator([], 44100, p)
    return ''
  } catch (e) {
    return errorText(e)
  }
}

/** The detect and reject curves the graph shows, from the effect's own threshold tables. */
export function thresholdCurves(p: ClickPopEliminatorSettings): { detect: Pt[]; reject: Pt[] } {
  const t = clickThresholdTables(clampClickPopEliminator(p))
  const detect: Pt[] = []
  const reject: Pt[] = []
  for (let db = GRAPH_DB.min; db <= GRAPH_DB.max; db += 0.5) {
    detect.push({ x: db, y: clickThresholdAt(t.detect, db) })
    reject.push({ x: db, y: clickThresholdAt(t.reject, db) })
  }
  return { detect, reject }
}

/** Find Threshold Levels Only: the max, min and average threshold dB measured from `audio`, or null when it's too short. */
export function withFoundLevels(
  p: ClickPopEliminatorSettings,
  audio: Channels,
  sampleRate: number,
): ClickPopEliminatorSettings | null {
  const got = findClickThresholdLevels(audio, sampleRate)
  if (!got) return null
  return { ...p, maxThresholdDb: got.maxDb, minThresholdDb: got.minDb, avgThresholdDb: got.avgDb }
}

/** Auto Find All Levels: the three threshold dB and the six thresholds measured from `audio`. */
export function withAutoFoundLevels(
  p: ClickPopEliminatorSettings,
  audio: Channels,
  sampleRate: number,
): ClickPopEliminatorSettings {
  const got = autoFindClickLevels(audio, sampleRate, p)
  return {
    ...p,
    maxThresholdDb: got.maxDb,
    minThresholdDb: got.minDb,
    avgThresholdDb: got.avgDb,
    maxDetect: got.maxDetect,
    avgDetect: got.avgDetect,
    minDetect: got.minDetect,
    maxReject: got.maxReject,
    avgReject: got.avgReject,
    minReject: got.minReject,
  }
}

/** Fill Single Click Now runs on a selection under 5000 frames, when nothing else is processing. */
export function canFillSingle(c: { hasSelection: boolean; selectionSamples: number; canRun: boolean }): boolean {
  return c.canRun && c.hasSelection && c.selectionSamples > 0 && c.selectionSamples < 5000
}

/** Fills `frames` frames from `start` of the whole channels as one click, with the dialog's FFT settings. */
export function fillSingle(
  channels: readonly Float32Array[],
  start: number,
  frames: number,
  p: ClickPopEliminatorSettings,
): Float32Array[] {
  return fillSingleClick(channels, start, start + frames - 1, {
    fftSize: clickFftSize(Math.min(Math.max(Math.trunc(p.fftSize), 8), 4096)),
    fftAuto: p.fftAuto,
  })
}

export const steps = (p: ClickPopEliminatorSettings): EffectStep[] => [
  { effect: 'click-pop-eliminator', params: structuredClone(p) },
]

export const openClickPop: EffectDialogOpener = (ctx) => {
  let p: ClickPopEliminatorSettings = structuredClone(CLICK_POP_ELIMINATOR_DEFAULTS)
  const h = openDialog(ctx.key, {
    disabled: [
      ID.help,
      ...(canFillSingle(ctx) ? [] : [ID.fillSingle]),
      ...(ctx.canRun ? [] : [ID.ok]),
      ...(ctx.selectionSamples >= 2 ? [] : [ID.findLevels]),
    ],
  })
  const swatches = h.root.querySelectorAll<HTMLElement>('.dlg-image')
  const swatchClasses = ['swatch-curve', 'swatch-selected']
  swatches.forEach((el, i) => {
    if (swatchClasses[i]) el.classList.add(swatchClasses[i])
  })

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { ...GRAPH_DB, scale: 'linear' },
          y: { ...GRAPH_THRESHOLD, scale: 'linear' },
          xTicks: () => [-70, -60, -50, -40, -30, -20, -10, 0],
          yTicks: () => [20, 40, 60],
          xLabel: (v) => String(v),
          yLabel: (v) => String(v),
          gutter: { right: 22, bottom: 14 },
        })
      : null

  let error = ''
  const redraw = () => {
    if (!graph || !(canvas instanceof HTMLCanvasElement)) return
    if (error) return graph.draw({ curve: [] })
    const curves = thresholdCurves(p)
    graph.draw({ curve: curves.detect })
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0)
    const r = graph.plot
    ctx2d.save()
    ctx2d.beginPath()
    ctx2d.rect(r.x, r.y, r.w, r.h)
    ctx2d.clip()
    ctx2d.strokeStyle = getComputedStyle(canvas).getPropertyValue('--graph-selected').trim() || '#e03030'
    ctx2d.lineWidth = 1.25
    ctx2d.beginPath()
    curves.reject.forEach((pt, i) => {
      const q = graph.toPx(pt)
      if (i === 0) ctx2d.moveTo(q.x, q.y)
      else ctx2d.lineTo(q.x, q.y)
    })
    ctx2d.stroke()
    ctx2d.restore()
  }

  const bound: Bound[] = []
  const update = () => {
    const cs = controlState(p)
    for (const l of Object.values(LEVEL_IDS)) h.setEnabled(l.reject, cs.reject)
    h.setEnabled(ID.bigValue, cs.bigPops)
    h.setEnabled(ID.multiValue, cs.passes)
    h.setEnabled(ID.fftSize, cs.fftSize)
    const next = settingsError(p)
    if (next && next !== error) ctx.status(next)
    error = next
    redraw()
  }
  const num = (id: number, spec: ValueSpec, get: () => number, set: (v: number) => void) =>
    bound.push(
      bindNumber(h, id, spec, get, (v) => {
        set(v)
        update()
      }),
    )
  const check = (id: number, get: () => boolean, set: (v: boolean) => void) =>
    bound.push(
      bindCheck(h, id, get, (v) => {
        set(v)
        update()
      }),
    )

  num(
    ID.sensitivity,
    SENSITIVITY_SPEC,
    () => p.sensitivity,
    (v) => (p.sensitivity = v),
  )
  num(
    ID.discrimination,
    DISCRIMINATION_SPEC,
    () => p.discrimination,
    (v) => (p.discrimination = v),
  )
  const levels = [
    ['max', 'maxThresholdDb', 'maxDetect', 'maxReject'],
    ['avg', 'avgThresholdDb', 'avgDetect', 'avgReject'],
    ['min', 'minThresholdDb', 'minDetect', 'minReject'],
  ] as const
  for (const [key, db, detect, reject] of levels) {
    const ids = LEVEL_IDS[key]
    num(
      ids.db,
      LEVEL_DB_SPEC,
      () => p[db],
      (v) => (p[db] = v),
    )
    num(
      ids.detect,
      THRESHOLD_SPEC,
      () => p[detect],
      (v) => (p[detect] = v),
    )
    num(
      ids.reject,
      THRESHOLD_SPEC,
      () => p[reject],
      (v) => (p[reject] = v),
    )
  }
  check(
    ID.second,
    () => p.secondLevel,
    (v) => (p.secondLevel = v),
  )
  check(
    ID.pulse,
    () => p.pulseTrain,
    (v) => (p.pulseTrain = v),
  )
  check(
    ID.link,
    () => p.linkChannels,
    (v) => (p.linkChannels = v),
  )
  check(
    ID.smooth,
    () => p.smoothCrackle,
    (v) => (p.smoothCrackle = v),
  )
  check(
    ID.bigCheck,
    () => p.bigPops,
    (v) => (p.bigPops = v),
  )
  num(
    ID.bigValue,
    BIG_POPS_SPEC,
    () => p.bigPopsLevel,
    (v) => (p.bigPopsLevel = v),
  )
  check(
    ID.multiCheck,
    () => p.multiplePass,
    (v) => (p.multiplePass = v),
  )
  num(
    ID.multiValue,
    PASSES_SPEC,
    () => p.passes,
    (v) => (p.passes = v),
  )
  check(
    ID.autoFft,
    () => p.fftAuto,
    (v) => (p.fftAuto = v),
  )
  num(
    ID.fftSize,
    FFT_SPEC,
    () => p.fftSize,
    (v) => (p.fftSize = v),
  )
  const fftBox = bound[bound.length - 1]
  h.control(ID.fftSize)?.addEventListener('blur', () => {
    p.fftSize = clickFftSize(p.fftSize)
    fftBox.refresh()
  })
  num(
    ID.oversamples,
    OVERSAMPLES_SPEC,
    () => p.popOversamples,
    (v) => (p.popOversamples = v),
  )
  num(
    ID.runSize,
    RUN_SIZE_SPEC,
    () => p.runSize,
    (v) => (p.runSize = v),
  )

  h.onCommand(
    ID.findLevels,
    () =>
      void measuring(() => {
        const next = withFoundLevels(p, ctx.targetAudio(), ctx.sampleRate)
        if (!next) return ctx.status('Select at least two samples to find the threshold levels.')
        p = next
        for (const b of bound) b.refresh()
        update()
      }, ctx.status),
  )

  h.onCommand(
    ID.autoFind,
    () =>
      void measuring(() => {
        p = withAutoFoundLevels(p, ctx.targetAudio(), ctx.sampleRate)
        for (const b of bound) b.refresh()
        update()
      }, ctx.status),
  )

  h.onCommand(
    ID.fillSingle,
    () =>
      void measuring(
        () => ctx.rewrite((channels) => fillSingle(channels, ctx.targetStart, ctx.selectionSamples, p)),
        ctx.status,
      ),
  )

  const chain = () => steps({ ...p, fftSize: clickFftSize(p.fftSize) })
  mountPreview(h, ctx.preview, ID, chain)

  h.onCommand(ID.ok, () => {
    const message = settingsError(p)
    if (message) return ctx.status(message)
    const run = chain()
    h.close('close')
    ctx.run(run, 'Click/Pop Eliminator')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'click-pop-eliminator',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(p),
    apply: (next) => {
      p = structuredClone(next)
      error = ''
      for (const b of bound) b.refresh()
      update()
    },
    status: ctx.status,
  })
  for (const b of bound) b.refresh()
  update()
  return h
}
