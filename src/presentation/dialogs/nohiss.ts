// Hiss Reduction (nohiss/500): the noise floor graph of the channel being viewed, in Cool Edit's units: x 0..4096 from
// 0 Hz to Nyquist and y 0..8000 in hundredths of a dB above -120 dB. The graph is a spline, as in Cool Edit.
// Get Noise Floor measures the selection and replaces both graphs.

import type { Channels } from '../../domain/audio.ts'
import {
  captureHissFloor,
  HISS_FLOOR_RESETS,
  HISS_FLOOR_X_MAX,
  HISS_FLOOR_Y_MAX,
  HISS_REDUCTION_FFT_SIZES,
  hissReductionDefaults,
  type HissFloorPoint,
  type HissReductionSettings,
} from '../../domain/effects/hiss-reduction.ts'
import { phaseGraphAt } from '../../domain/effects/graphic-phase-shifter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindNumber, bindSlider, lock, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, movePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'
import { measuring } from './measure.ts'

const ID = {
  ok: 1,
  preview: 4,
  help: 300,
  purchase: 5,
  bypass: 1035,
  graph: 1029,
  readout: 1030,
  presets: 1034,
  viewLeft: 1031,
  viewRight: 1032,
  getFloor: 1088,
  pointCount: 1033,
  resetHi: 1125,
  resetMed: 1126,
  resetLow: 1127,
  adjustSlider: 119,
  adjustEdit: 120,
  fftSize: 1024,
  precision: 111,
  transition: 110,
  decay: 1028,
  reduce: 1027,
  remove: 1025,
  keepOnly: 1026,
}

/** The FFT Size list: the domain's sizes. */
export const FFT_SIZE_OPTIONS: readonly string[] = HISS_REDUCTION_FFT_SIZES.map(String)

const FLOOR_BASE_DB = -120
const DB_PER_UNIT = 0.01

/** Noise Floor Adjust: the scroll bar runs 0..8000 in steps of 0.01 dB. */
export const ADJUST_DB: ValueSpec = { min: -40, max: 40, decimals: 2, slider: { min: 0, max: 8000 } }
const TRANSITION_DB: ValueSpec = { min: 0.5, max: 200, decimals: 2 }
const DECAY_PCT: ValueSpec = { min: 0, max: 100, decimals: 1 }
const REDUCE_DB: ValueSpec = { min: 0, max: 200, decimals: 2 }
const POINT_COUNT: ValueSpec = { min: 3, max: 50, decimals: 0 }

// Precision Factor runs from 3 to the FFT size; the setter holds it to the size picked.
const PRECISION: ValueSpec = { min: 3, max: Math.max(...HISS_REDUCTION_FFT_SIZES), decimals: 0 }

export const steps = (p: HissReductionSettings): EffectStep[] => [
  { effect: 'hiss-reduction', params: structuredClone(p) },
]

export type FloorLevel = keyof typeof HISS_FLOOR_RESETS

/** The Hi, Med and Low buttons' floor: a flat line at their y. */
export const resetFloor = (level: FloorLevel): HissFloorPoint[] => [
  { x: 0, y: HISS_FLOOR_RESETS[level] },
  { x: HISS_FLOOR_X_MAX, y: HISS_FLOOR_RESETS[level] },
]

/** Hi, Med and Low set both graphs, as in Cool Edit. */
export const withReset = (p: HissReductionSettings, level: FloorLevel): HissReductionSettings => ({
  ...p,
  leftFloor: resetFloor(level),
  rightFloor: resetFloor(level),
})

export const FLOOR_TOO_SHORT = 'Selection is too short to get a noise floor.'

/** Get Noise Floor: both graphs from the audio (the left one only on mono), or null when it's too short. */
export function withCapturedFloor(p: HissReductionSettings, audio: Channels): HissReductionSettings | null {
  const got = captureHissFloor(audio, p)
  if (!got) return null
  return { ...p, leftFloor: got.left, rightFloor: got.right ?? p.rightFloor }
}

/** The graph being viewed: the right one only on a stereo file with Right picked. */
export const floorKey = (right: boolean, channels: number): 'leftFloor' | 'rightFloor' =>
  right && channels === 2 ? 'rightFloor' : 'leftFloor'

/** The frequency in Hz at a graph x. */
export const hzAtX = (x: number, nyquistHz: number): number => (x / HISS_FLOOR_X_MAX) * nyquistHz

/** The level in dB at a graph y, before Noise Floor Adjust. */
export const dbAtY = (y: number): number => y * DB_PER_UNIT + FLOOR_BASE_DB

const yForDb = (db: number): number => (db - FLOOR_BASE_DB) / DB_PER_UNIT

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, HISS_FLOOR_X_MAX),
  y: clamp(Math.round(p.y), 0, HISS_FLOOR_Y_MAX),
})

/** Moves a point. The ends keep x 0 and 4096. */
export function moveFloorPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return movePoint(points, index, roundGraph(to), {
    xMin: 0,
    xMax: HISS_FLOOR_X_MAX,
    yMin: 0,
    yMax: HISS_FLOOR_Y_MAX,
    lockEnds: true,
  })
}

/** Adds a point between the ends. Index -1 when `at` is on or past an end. */
export function addFloorPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= 0 || q.x >= HISS_FLOOR_X_MAX) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The ends stay. */
export function removeFloorPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** The curve to draw, read with the domain's spline so the picture matches the sound. */
export function sampleFloor(points: readonly HissFloorPoint[], count = 240): Pt[] {
  const graph = { points: [...points], spline: true, logScale: false }
  return Array.from({ length: count }, (_, i) => {
    const x = (HISS_FLOOR_X_MAX * i) / (count - 1)
    return { x, y: clamp(phaseGraphAt(graph, x / HISS_FLOOR_X_MAX), 0, HISS_FLOOR_Y_MAX) }
  })
}

/** Grid lines of the y axis, as graph y values every 10 dB. */
export const dbTicks = (): number[] => linearTicks(dbAtY(0), dbAtY(HISS_FLOOR_Y_MAX), 8).map(yForDb)

/** Grid lines of the x axis, as graph x values at round Hz steps. */
export const frequencyTicks = (nyquistHz: number): number[] =>
  linearTicks(0, nyquistHz, 8).map((hz) => (hz / nyquistHz) * HISS_FLOOR_X_MAX)

// A dropdown's command value: its text or its index.
function pick(options: readonly string[], v: unknown): number {
  const i = options.indexOf(String(v))
  return i >= 0 ? i : Number(v) || 0
}

const hzText = (hz: number): string => (hz >= 1000 ? `${formatNumber(hz / 1000, 1)}k` : formatNumber(hz, 0))

export const openHissReduction: EffectDialogOpener = (ctx) => {
  const nyquist = ctx.sampleRate / 2
  const stereo = ctx.channels === 2
  let params: HissReductionSettings = structuredClone(hissReductionDefaults)
  let viewRight = false
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.selectionSamples > 0 ? [] : [ID.getFloor]), ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)

  const key = () => floorKey(viewRight, ctx.channels)
  const floor = () => params[key()]

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: HISS_FLOOR_X_MAX, scale: 'linear' },
          y: { min: 0, max: HISS_FLOOR_Y_MAX, scale: 'linear' },
          xTicks: () => frequencyTicks(nyquist),
          yTicks: dbTicks,
          xLabel: (x) => hzText(hzAtX(x, nyquist)),
          yLabel: (y) => formatNumber(dbAtY(y), 0),
          gutter: { right: 30, bottom: 16 },
        })
      : null
  const redraw = () => graph?.draw({ curve: sampleFloor(floor()), points: floor() })
  const setPoints = (points: Pt[]) => {
    params = { ...params, [key()]: points }
    redraw()
  }

  selectRadio(h, [ID.viewLeft, ID.viewRight], 0)
  if (stereo)
    onRadio(h, [ID.viewLeft, ID.viewRight], (i) => {
      viewRight = i === 1
      redraw()
    })
  else lock(h, [ID.viewRight])

  const reset = (id: number, level: FloorLevel) =>
    h.onCommand(id, () => {
      params = withReset(params, level)
      redraw()
    })
  reset(ID.resetHi, 'high')
  reset(ID.resetMed, 'medium')
  reset(ID.resetLow, 'low')
  h.onCommand(
    ID.getFloor,
    () =>
      void measuring(() => {
        const next = withCapturedFloor(params, ctx.targetAudio())
        if (!next) {
          ctx.status(FLOOR_TOO_SHORT)
          return
        }
        params = next
        redraw()
      }, ctx.status),
  )

  const field = (
    id: number,
    k: 'transitionWidthDb' | 'spectralDecayPercent' | 'reduceByDb' | 'noiseFloorPoints',
    spec: ValueSpec,
  ) =>
    bindNumber(
      h,
      id,
      spec,
      () => params[k],
      (v) => {
        params = { ...params, [k]: v }
      },
    )
  const bound: Bound[] = [
    bindSlider(
      h,
      ID.adjustSlider,
      ID.adjustEdit,
      ADJUST_DB,
      () => params.noiseFloorAdjustDb,
      (v) => {
        params = { ...params, noiseFloorAdjustDb: v }
      },
    ),
    field(ID.transition, 'transitionWidthDb', TRANSITION_DB),
    field(ID.decay, 'spectralDecayPercent', DECAY_PCT),
    field(ID.reduce, 'reduceByDb', REDUCE_DB),
    field(ID.pointCount, 'noiseFloorPoints', POINT_COUNT),
  ]
  bound.push(
    bindNumber(
      h,
      ID.precision,
      PRECISION,
      () => params.precisionFactor,
      (v) => {
        params = { ...params, precisionFactor: clamp(v, 3, params.fftSize) }
      },
    ),
  )

  h.setOptions(ID.fftSize, FFT_SIZE_OPTIONS, 0)
  const showFft = () => h.setValue(ID.fftSize, Math.max(0, FFT_SIZE_OPTIONS.indexOf(String(params.fftSize))))
  h.onCommand(ID.fftSize, (v) => {
    const fftSize = HISS_REDUCTION_FFT_SIZES[pick(FFT_SIZE_OPTIONS, v)] ?? params.fftSize
    params = { ...params, fftSize, precisionFactor: Math.min(params.precisionFactor, fftSize) }
  })
  const radios = [ID.remove, ID.keepOnly]
  onRadio(h, radios, (i) => {
    params = { ...params, keepOnlyHiss: i === 1 }
  })
  bound.push({ refresh: showFft }, { refresh: () => selectRadio(h, radios, params.keepOnlyHiss ? 1 : 0) })

  graph?.interact({
    points: floor,
    move(i, to) {
      const r = moveFloorPoint(floor(), i, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addFloorPoint(floor(), at)
      setPoints(r.points)
      return r.index
    },
    remove(i) {
      setPoints(removeFloorPoint(floor(), i))
    },
    hover(at) {
      setLabel(
        h,
        ID.readout,
        at ? `${formatNumber(hzAtX(at.x, nyquist), 0)} Hz, ${formatNumber(dbAtY(at.y), 1)} dB` : '',
      )
    },
  })

  h.setValue(ID.bypass, false)
  const run = () => steps(params)
  mountPreview(h, ctx.preview, ID, run)
  h.onCommand(ID.ok, () => {
    const chain = run()
    h.close('close')
    ctx.run(chain, 'Hiss Reduction')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'hiss-reduction',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      for (const b of bound) b.refresh()
      redraw()
    },
    status: ctx.status,
  })
  for (const b of bound) b.refresh()
  redraw()
  return h
}
