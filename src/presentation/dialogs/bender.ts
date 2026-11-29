// Pitch Bender (bender/501): a bend graph over the selection, the range in semitones or in BPM around a base tempo,
// and the quality. Points are in Cool Edit's units: x 0..2000 across the selection, y 0..2000 with 1000 for no change.
// bender/500 is an earlier layout of the same effect and isn't shown.

import {
  PITCH_BENDER_BASE_BPM_MAX,
  PITCH_BENDER_BASE_BPM_MIN,
  PITCH_BENDER_BPM_MAX,
  PITCH_BENDER_BPM_MIN,
  PITCH_BENDER_CENTER_Y as CENTER,
  PITCH_BENDER_GRAPH_MAX as MAX,
  PITCH_BENDER_SEMITONES_MAX,
  PITCH_BENDER_SEMITONES_MIN,
  clampPitchBender,
  pitchBenderDefaults,
  pitchBenderRate,
  type PitchBenderPoint,
  type PitchBenderSettings,
} from '../../domain/effects/pitch-bender.ts'
import { valueAtX } from '../../domain/effects/fft-filter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import { clamp, formatNumber, QUALITY_LEVELS, selectionSeconds } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, moveEnvelopePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  bypass: 1032,
  graph: 1026,
  presets: 1025,
  spline: 111,
  flat: 4,
  zeroEnds: 5,
  readout: 1027,
  quality: 1028,
  rangeSemitones: 1029,
  rangeBpm: 1030,
  semitones: 110,
  bpm: 112,
  base: 113,
  length: 1031,
}

export const SEMITONES: ValueSpec = { min: PITCH_BENDER_SEMITONES_MIN, max: PITCH_BENDER_SEMITONES_MAX, decimals: 0 }
export const BPM_RANGE: ValueSpec = { min: PITCH_BENDER_BPM_MIN, max: PITCH_BENDER_BPM_MAX, decimals: 0 }
export const BASE_BPM: ValueSpec = { min: PITCH_BENDER_BASE_BPM_MIN, max: PITCH_BENDER_BASE_BPM_MAX, decimals: 2 }

const RANGE_RADIOS = [ID.rangeSemitones, ID.rangeBpm]
// The dialog reads the graph this many times for Final Length, as Cool Edit does.
const LENGTH_READS = 4000

const roundGraph = (p: Pt): Pt => ({ x: clamp(Math.round(p.x), 0, MAX), y: clamp(Math.round(p.y), 0, MAX) })

/** The Flat button: two points at no change. */
export const flatBend = (): PitchBenderPoint[] => [
  { x: 0, y: CENTER },
  { x: MAX, y: CENTER },
]

/** The Zero Ends button: the first and last points at no change. */
export const zeroBendEnds = (points: readonly Pt[]): Pt[] =>
  points.map((q, i) => (i === 0 || i === points.length - 1 ? { ...q, y: CENTER } : { ...q }))

/** Moves a point to whole graph units. The end points keep their x; inner points stay sorted. */
export const moveBendPoint = (points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } =>
  moveEnvelopePoint(points, index, roundGraph(to), { xMin: 0, xMax: MAX, yMin: 0, yMax: MAX })

/** Adds a point between the end points. Returns index -1 when `at` is on or past an end. */
export function addBendPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= points[0].x || q.x >= points[points.length - 1].x) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The end points stay. */
export function removeBendPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

/** The curve the effect reads, as `count` graph (x, y) pairs across the graph. */
export function bendCurve(points: readonly Pt[], spline: boolean, count = 240): Pt[] {
  return Array.from({ length: count }, (_, i) => {
    const x = (MAX * i) / (count - 1)
    return { x, y: valueAtX({ points: [...points], spline }, x) }
  })
}

/** What graph `y` means: semitones from no change, or the tempo in BPM. */
export function bendValue(p: PitchBenderSettings, y: number): { value: number; unit: 'semi' | 'BPM' } {
  const c = clampPitchBender(p)
  if (c.rangeMode === 'semitones') return { value: (y / CENTER - 1) * c.rangeSemitones, unit: 'semi' }
  const low = Math.max(10, c.baseBpm - c.bpmRange)
  return { value: low + (c.baseBpm + c.bpmRange - low) * (y / MAX), unit: 'BPM' }
}

/** About how long the selection will be after the bend, from 4000 reads of the graph, in seconds. */
export function finalSeconds(p: PitchBenderSettings, seconds: number): number {
  if (!(seconds > 0)) return 0
  let sum = 0
  for (let i = 0; i < LENGTH_READS; i++) {
    const y = valueAtX(p, (MAX - 1) * (i / LENGTH_READS))
    sum += 1 / pitchBenderRate(p, y)
  }
  return (seconds * sum) / LENGTH_READS
}

/** The Final Length line. Empty with nothing to bend. */
export function lengthText(p: PitchBenderSettings, seconds: number): string {
  if (!(seconds > 0)) return ''
  return `Length will change from ${formatNumber(seconds, 2)} sec to about ${formatNumber(finalSeconds(p, seconds), 2)} sec`
}

/** The chain OK and Preview run. */
export const benderSteps = (p: PitchBenderSettings): EffectStep[] => [
  { effect: 'pitch-bender', params: structuredClone(p) },
]

export const openBender: EffectDialogOpener = (ctx) => {
  const key = ctx.keys.find((k) => k.endsWith('/501')) ?? ctx.key
  const h = openDialog(key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })
  const hasAudio = ctx.selectionSamples > 0 && ctx.sampleRate > 0
  const duration = selectionSeconds(ctx.selectionSamples, ctx.sampleRate)
  let params: PitchBenderSettings = structuredClone(pitchBenderDefaults)

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: MAX, scale: 'linear' },
          y: { min: 0, max: MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, MAX, 10),
          yTicks: () => [0, CENTER, MAX],
          xLabel: (x) => formatNumber((x / MAX) * duration, 2),
          yLabel: (y) => formatNumber(bendValue(params, y).value, 0),
          gutter: { right: 30, bottom: 14 },
        })
      : null
  const redraw = () => {
    graph?.draw({ curve: bendCurve(params.points, params.spline), points: params.points })
    setLabel(h, ID.length, hasAudio ? lengthText(params, duration) : '')
  }
  const setPoints = (points: Pt[]) => {
    params = { ...params, points }
    redraw()
  }
  const set = (patch: Partial<PitchBenderSettings>) => {
    params = { ...params, ...patch }
    showRange()
    redraw()
  }

  const showRange = () => {
    const bpm = params.rangeMode === 'bpm'
    selectRadio(h, RANGE_RADIOS, bpm ? 1 : 0)
    h.setEnabled(ID.semitones, !bpm)
    h.setEnabled(ID.bpm, bpm)
    h.setEnabled(ID.base, bpm)
  }

  const bound = [
    bindNumber(
      h,
      ID.semitones,
      SEMITONES,
      () => params.rangeSemitones,
      (v) => set({ rangeSemitones: v }),
    ),
    bindNumber(
      h,
      ID.bpm,
      BPM_RANGE,
      () => params.bpmRange,
      (v) => set({ bpmRange: v }),
    ),
    bindNumber(
      h,
      ID.base,
      BASE_BPM,
      () => params.baseBpm,
      (v) => set({ baseBpm: v }),
    ),
    bindCheck(
      h,
      ID.spline,
      () => params.spline,
      (v) => set({ spline: v }),
    ),
  ]
  onRadio(h, RANGE_RADIOS, (i) => set({ rangeMode: i === 1 ? 'bpm' : 'semitones' }))

  h.setOptions(ID.quality, QUALITY_LEVELS, params.quality)
  h.onCommand(ID.quality, (v) => {
    const i = QUALITY_LEVELS.indexOf(String(v))
    params = { ...params, quality: clamp(i >= 0 ? i : Number(v) || 0, 0, QUALITY_LEVELS.length - 1) }
  })
  h.onCommand(ID.flat, () => setPoints(flatBend()))
  h.onCommand(ID.zeroEnds, () => setPoints(zeroBendEnds(params.points)))

  graph?.interact({
    points: () => params.points,
    move(index, to) {
      const r = moveBendPoint(params.points, index, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addBendPoint(params.points, at)
      setPoints(r.points)
      return r.index
    },
    remove(index) {
      setPoints(removeBendPoint(params.points, index))
    },
    hover(at) {
      if (!at) return setLabel(h, ID.readout, '')
      const { value, unit } = bendValue(params, clamp(at.y, 0, MAX))
      setLabel(h, ID.readout, `${formatNumber((at.x / MAX) * duration, 3)} sec, ${formatNumber(value, 2)} ${unit}`)
    },
  })

  const steps = (): readonly EffectStep[] => benderSteps(params)
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Pitch Bender')
  })

  const showAll = () => {
    for (const b of bound) b.refresh()
    h.setValue(ID.quality, params.quality)
    showRange()
    redraw()
  }
  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'pitch-bender',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      // Presets don't hold the BPM settings, so the current ones stay.
      params = {
        ...structuredClone(p),
        rangeMode: params.rangeMode,
        bpmRange: params.bpmRange,
        baseBpm: params.baseBpm,
      }
      showAll()
    },
    status: ctx.status,
  })
  setLabel(h, ID.readout, '')
  showAll()
  return h
}
