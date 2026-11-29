// Dynamic Range Processing (dynamics/10): the Graphic, Traditional, Attack/Release, and Band Limiting pages.
// The graph holds any number of points on Cool Edit's 0 to 1000 axes (1000 is 0 dB, 10 units per dB). The Traditional
// page edits one knee: its threshold and ratio apply while the graph has that shape. The controls for more sections stay off.

import {
  DYNAMICS_GRAPH_MAX,
  curveAt,
  curveOutputDb,
  graphToDb,
  kneeOf,
  kneePoints,
} from '../../domain/effects/dynamics.ts'
import type { DynamicsPoint, DynamicsSettings } from '../../domain/effects/dynamics.ts'
import { compressor, type EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, lock, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, movePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 1200,
  graph: 308,
  presets: 1037,
  description: 1033,
  readout: 1017,
  splines: 1041,
  flat: 1028,
  invert: 125,
  bypass: 1040,
  envelope: 1035,
  threshold: 1046,
  ratioAbove: 1049,
  ratioBelow: 1054,
  sectionRadios: [1051, 1052, 1056, 1057, 1060],
  softKnee: 1073,
  makeUp: 1243,
  outputGain: 1030,
  attack: 1095,
  release: 1096,
  jointChannels: 1036,
  inputGain: 1029,
  detectorAttack: 615,
  detectorRelease: 616,
  peak: 1027,
  rms: 1026,
  auto: 609,
  gate: 619,
  lookahead: 1031,
  lowCutoff: 1038,
  highCutoff: 1039,
}

/** Rows for sections 3 to 6, and the section type lists, which the one-knee model has no use for. */
const UNUSED_ROWS = [
  1212, 1214, 1227, 1216, 1217, 1225, 1058, 1059, 1063, 1064, 1077, 604, 1084, 611, 1048, 1062, 1067, 1068, 1079, 606,
  612, 1087,
]

const DB: ValueSpec = { min: -100, max: 0, decimals: 1 }
const RATIO: ValueSpec = { min: 0.1, max: 100, decimals: 2 }
const GAIN_DB: ValueSpec = { min: -40, max: 40, decimals: 1 }
const ATTACK_MS: ValueSpec = { min: 0, max: 500, decimals: 1 }
const RELEASE_MS: ValueSpec = { min: 0, max: 2000, decimals: 1 }
const LOOKAHEAD_MS: ValueSpec = { min: 0, max: 30, decimals: 1 }
const CUTOFF_HZ: ValueSpec = { min: 0, max: 96000, decimals: 1 }

const DETECTORS: readonly DynamicsSettings['detector'][] = ['peak', 'rms']
const CURVE_SAMPLES = 201

const roundGraph = (v: Pt): Pt => ({
  x: Math.round(v.x),
  y: clamp(Math.round(v.y), 0, DYNAMICS_GRAPH_MAX),
})

/** Moves one graph point to graph (x, y), rounded to whole units. The end points keep their x. */
export function moveDynamicsPoint(
  s: DynamicsSettings,
  index: number,
  to: Pt,
): { params: DynamicsSettings; index: number } {
  const r = movePoint(s.points, index, roundGraph(to), {
    xMin: 0,
    xMax: DYNAMICS_GRAPH_MAX,
    yMin: 0,
    yMax: DYNAMICS_GRAPH_MAX,
    lockEnds: true,
  })
  return { params: { ...s, points: r.points }, index: r.index }
}

/** Adds a graph point between the end points. Returns the new settings and its index, or -1 outside them. */
export function addDynamicsPoint(s: DynamicsSettings, at: Pt): { params: DynamicsSettings; index: number } {
  const last = s.points[s.points.length - 1].x
  const to = roundGraph(at)
  if (to.x <= s.points[0].x || to.x >= last) return { params: s, index: -1 }
  const r = insertPoint(s.points, to)
  return { params: { ...s, points: r.points }, index: r.index }
}

/** Drops a graph point. The end points stay. */
export function removeDynamicsPoint(s: DynamicsSettings, index: number): DynamicsSettings {
  if (index <= 0 || index >= s.points.length - 1) return s
  return { ...s, points: removePoint(s.points, index) }
}

/** The Flat button: a straight 1:1 line from -100 dB to 0 dB. */
export function flatten(s: DynamicsSettings): DynamicsSettings {
  return {
    ...s,
    points: [
      { x: 0, y: 0 },
      { x: DYNAMICS_GRAPH_MAX, y: DYNAMICS_GRAPH_MAX },
    ],
  }
}

/** The curve the effect uses, as graph (x, y) pairs. The host reads it at 999 / 1000 of a level, so 0 dB in sits at y = 899.5 for the defaults. */
export function sampleCurve(s: Pick<DynamicsSettings, 'points' | 'spline'>, count = CURVE_SAMPLES): DynamicsPoint[] {
  return Array.from({ length: count }, (_, i) => {
    const f = i / (count - 1)
    return { x: DYNAMICS_GRAPH_MAX * f, y: curveAt(s, f) }
  })
}

/** The settings with a new threshold or ratio on one knee. A graph of another shape is replaced by the knee. */
export function withKnee(
  s: DynamicsSettings,
  patch: Partial<{ thresholdDb: number; ratio: number }>,
): DynamicsSettings {
  const knee = { thresholdDb: -20, ratio: 2, ...kneeOf(s.points), ...patch }
  return { ...s, points: kneePoints(knee.thresholdDb, clamp(knee.ratio, 0.1, RATIO.max)) }
}

/** The text in the dialog's settings box: one line per section of the graph, loudest first. */
export function describeCurve(points: readonly DynamicsPoint[]): string {
  const lines: string[] = []
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i - 1]
    const b = points[i]
    if (b.x <= a.x) continue
    const slope = (b.y - a.y) / (b.x - a.x)
    const range = `${formatNumber(graphToDb(a.x), 1)} to ${formatNumber(graphToDb(b.x), 1)} dB`
    if (Math.abs(slope - 1) < 0.005) lines.push(`flat  1 : 1  ${range}`)
    else if (slope <= 0) lines.push(`cmp  inf : 1  ${range}`)
    else if (slope < 1) lines.push(`cmp  ${formatNumber(1 / slope, 2)} : 1  ${range}`)
    else lines.push(`exp  1 : ${formatNumber(slope, 2)}  ${range}`)
  }
  return lines.join('\n')
}

/** The line under the graph while the pointer is over it. */
export function readoutText(s: Pick<DynamicsSettings, 'points' | 'spline'>, at: Pt | null): string {
  if (!at) return ''
  const inDb = graphToDb(at.x)
  return `${formatNumber(inDb, 1)} dB in, ${formatNumber(curveOutputDb(s, inDb), 1)} dB out`
}

export const openDynamics: EffectDialogOpener = (ctx) => {
  const { name: _name, ...initial } = compressor
  let params: DynamicsSettings = structuredClone(initial)
  const h = openDialog(ctx.key, {
    tabs: [
      { label: 'Graphic', page: 'dynamics/107' },
      { label: 'Traditional', page: 'dynamics/105' },
      { label: 'Attack/Release', page: 'dynamics/106' },
      { label: 'Band Limiting', page: 'dynamics/108' },
    ],
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })

  for (const id of UNUSED_ROWS) h.setVisible(id, false)
  selectRadio(h, ID.sectionRadios, 0)
  lock(h, ID.sectionRadios)
  lock(h, [ID.ratioBelow], '1')
  lock(h, [ID.softKnee, ID.invert])
  lock(h, [ID.makeUp], '0')
  selectRadio(h, [ID.peak, ID.rms], DETECTORS.indexOf(params.detector))
  const stereo = ctx.channels === 2
  if (!stereo) h.setEnabled(ID.jointChannels, false)

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: DYNAMICS_GRAPH_MAX, scale: 'linear' },
          y: { min: 0, max: DYNAMICS_GRAPH_MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, DYNAMICS_GRAPH_MAX, 10),
          yTicks: () => linearTicks(0, DYNAMICS_GRAPH_MAX, 10),
          xLabel: (v) => String(Math.round(graphToDb(v))),
          yLabel: (v) => String(Math.round(graphToDb(v))),
          gutter: { right: 26, bottom: 16 },
        })
      : null

  const bound: Bound[] = []
  const desc = h.control(ID.description)
  if (desc instanceof HTMLTextAreaElement) desc.readOnly = true
  const redraw = () => {
    graph?.draw({
      guide: [
        { x: 0, y: 0 },
        { x: DYNAMICS_GRAPH_MAX, y: DYNAMICS_GRAPH_MAX },
      ],
      curve: sampleCurve(params),
      points: params.points,
    })
    h.setValue(ID.description, describeCurve(params.points))
    if (desc instanceof HTMLTextAreaElement) desc.scrollTop = 0
    const knee = kneeOf(params.points)
    h.setEnabled(ID.threshold, knee !== null)
    h.setEnabled(ID.ratioAbove, knee !== null)
    for (const b of kneeBound) b.refresh()
  }
  const kneeBound: Bound[] = [
    bindNumber(
      h,
      ID.threshold,
      DB,
      () => kneeOf(params.points)?.thresholdDb ?? 0,
      (v) => {
        const thresholdDb = clamp(Math.round(v * 10) / 10, DB.min, DB.max)
        if (thresholdDb === kneeOf(params.points)?.thresholdDb) return
        params = withKnee(params, { thresholdDb })
        redraw()
      },
    ),
    bindNumber(
      h,
      ID.ratioAbove,
      RATIO,
      () => Math.min(kneeOf(params.points)?.ratio ?? 1, RATIO.max),
      (v) => {
        if (v === Math.min(kneeOf(params.points)?.ratio ?? 1, RATIO.max)) return
        params = withKnee(params, { ratio: v })
        redraw()
      },
    ),
  ]
  const field = (id: number, key: keyof DynamicsSettings, spec: ValueSpec) => {
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => params[key] as number,
        (v) => {
          params = { ...params, [key]: v }
        },
      ),
    )
  }
  field(ID.outputGain, 'outputGainDb', GAIN_DB)
  field(ID.attack, 'attackMs', ATTACK_MS)
  field(ID.release, 'releaseMs', RELEASE_MS)
  field(ID.inputGain, 'inputGainDb', GAIN_DB)
  field(ID.detectorAttack, 'detectorAttackMs', ATTACK_MS)
  field(ID.detectorRelease, 'detectorReleaseMs', RELEASE_MS)
  field(ID.lookahead, 'lookaheadMs', LOOKAHEAD_MS)
  field(ID.lowCutoff, 'lowCutHz', CUTOFF_HZ)
  field(ID.highCutoff, 'highCutHz', CUTOFF_HZ)
  const check = (id: number, key: 'spline' | 'auto' | 'noiseGate' | 'envelopeOnly') => {
    bound.push(
      bindCheck(
        h,
        id,
        () => params[key],
        (v) => {
          params = { ...params, [key]: v }
          if (key === 'spline') redraw()
        },
      ),
    )
  }
  check(ID.splines, 'spline')
  check(ID.auto, 'auto')
  check(ID.gate, 'noiseGate')
  check(ID.envelope, 'envelopeOnly')
  onRadio(h, [ID.peak, ID.rms], (i) => {
    params = { ...params, detector: DETECTORS[i] }
  })
  // Joint Channels only applies to stereo files, so mono shows it unchecked.
  bound.push(
    bindCheck(
      h,
      ID.jointChannels,
      () => stereo && params.jointChannels,
      (v) => {
        if (stereo) params = { ...params, jointChannels: v }
      },
    ),
  )
  const refreshAll = () => {
    for (const b of bound) b.refresh()
    selectRadio(h, [ID.peak, ID.rms], DETECTORS.indexOf(params.detector))
    redraw()
  }

  h.onCommand(ID.flat, () => {
    params = flatten(params)
    redraw()
  })

  graph?.interact({
    points: () => params.points,
    move(i, to) {
      const r = moveDynamicsPoint(params, i, to)
      params = r.params
      redraw()
      return r.index
    },
    add(at) {
      const r = addDynamicsPoint(params, at)
      params = r.params
      redraw()
      return r.index
    },
    remove(i) {
      params = removeDynamicsPoint(params, i)
      redraw()
    },
    hover(at) {
      setLabel(h, ID.readout, readoutText(params, at))
    },
  })

  const steps = (): readonly EffectStep[] => [{ effect: 'dynamics', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Dynamics Processing')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'dynamics',
    store: ctx.presets,
    initial: compressor.name,
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      refreshAll()
    },
    status: ctx.status,
  })
  redraw()
  return h
}
