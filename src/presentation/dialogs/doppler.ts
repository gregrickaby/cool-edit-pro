// Doppler Shifter (doppler/501): path type, the five path values, the volume boxes, the quality, and the compass that
// draws the path. doppler/500 is an earlier layout of the same effect and isn't shown.

import {
  clampDopplerShifter,
  dopplerShifterDefaults,
  type DopplerShifterSettings,
} from '../../domain/effects/doppler-shifter.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import { clamp, formatNumber, QUALITY_LEVELS, selectionSeconds } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

export type DopplerNumber = 'distanceM' | 'velocityMps' | 'angleDeg' | 'frontM' | 'rightM'

/** The ranges `clampDopplerShifter` holds each value to. */
export const DOPPLER_SPECS: Record<DopplerNumber, ValueSpec> = {
  distanceM: { min: 0.01, max: 100000, decimals: 2 },
  velocityMps: { min: 0.1, max: 355, decimals: 1 },
  angleDeg: { min: 0, max: 360, decimals: 1 },
  frontM: { min: -10000, max: 10000, decimals: 1 },
  rightM: { min: -10000, max: 10000, decimals: 1 },
}

/** The speed of sound the effect uses, in m/s. */
const SOUND_MPS = 360

/** A copy with one number set and clamped to its range. */
export function setDopplerValue(p: DopplerShifterSettings, key: DopplerNumber, v: number): DopplerShifterSettings {
  const s = DOPPLER_SPECS[key]
  return { ...p, [key]: clamp(v, s.min, s.max) }
}

const rad = (deg: number) => (deg * Math.PI) / 180

/**
 * Where the source is `seconds` in, around the listener: x to the right, y in front. A straight path starts
 * `distanceM` out at `angleDeg` and heads through the point `frontM` in front and `rightM` to the right. A circle has
 * that point as its center.
 */
export function dopplerPosition(p: DopplerShifterSettings, seconds: number): Pt {
  const s = clampDopplerShifter(p)
  const a = rad(s.angleDeg)
  const travelled = s.velocityMps * seconds
  if (s.circular) {
    const t = a + travelled / s.distanceM
    return { x: s.rightM + Math.sin(t) * s.distanceM, y: s.frontM + Math.cos(t) * s.distanceM }
  }
  const along = s.distanceM - travelled
  return { x: s.rightM + Math.sin(a) * along, y: s.frontM + Math.cos(a) * along }
}

/** `count` points along the path. A straight path runs as far past its pass point as it started from it. A circle runs once around. */
export function pathPoints(p: DopplerShifterSettings, count: number): Pt[] {
  const s = clampDopplerShifter(p)
  const n = Math.max(2, count)
  const total = s.circular ? (2 * Math.PI * s.distanceM) / s.velocityMps : (2 * s.distanceM) / s.velocityMps
  return Array.from({ length: n }, (_, i) => dopplerPosition(s, (total * i) / (n - 1)))
}

/** About how long the audio will be, in seconds: the selection plus the change in the sound's travel time. */
export function dopplerSeconds(p: DopplerShifterSettings, seconds: number): number {
  if (!(seconds > 0)) return 0
  const a = dopplerPosition(p, 0)
  const b = dopplerPosition(p, seconds)
  return Math.max(0, seconds + (Math.hypot(b.x, b.y) - Math.hypot(a.x, a.y)) / SOUND_MPS)
}

/** The length line. Empty with nothing to shift. */
export function dopplerLengthText(p: DopplerShifterSettings, seconds: number): string {
  if (!(seconds > 0)) return ''
  return `Length will change from ${formatNumber(seconds, 2)} sec to about ${formatNumber(dopplerSeconds(p, seconds), 2)} sec`
}

/** The chain OK and Preview run. */
export const dopplerSteps = (p: DopplerShifterSettings): EffectStep[] => [
  { effect: 'doppler-shifter', params: structuredClone(p) },
]

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  straight: 1029,
  circular: 1030,
  distance: 112,
  velocity: 113,
  angle: 114,
  front: 115,
  right: 116,
  distanceLabel: 1034,
  angleLabel: 1033,
  frontLabel: 1035,
  rightLabel: 1036,
  byDistance: 111,
  byDirection: 117,
  compass: 1032,
  presets: 1025,
  length: 1031,
  quality: 1028,
  bypass: 1037,
}

const LABELS = {
  straight: ['Starting Distance Away', 'Coming From', 'Passes in front by', 'Passes on right by'],
  circular: ['Radius', 'Starting Angle', 'Center in front by', 'Center on right by'],
}

export const openDoppler: EffectDialogOpener = (ctx) => {
  const key = ctx.keys.find((k) => k.endsWith('/501')) ?? ctx.key
  const h = openDialog(key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })
  const seconds = selectionSeconds(ctx.selectionSamples, ctx.sampleRate)
  const hasAudio = ctx.selectionSamples > 0 && ctx.sampleRate > 0
  let params: DopplerShifterSettings = structuredClone(dopplerShifterDefaults)
  h.setOptions(ID.quality, QUALITY_LEVELS, params.quality)

  const compass = h.control(ID.compass)
  const graph =
    compass instanceof HTMLCanvasElement
      ? new GraphCanvas(compass, {
          x: { min: -1, max: 1, scale: 'linear' },
          y: { min: -1, max: 1, scale: 'linear' },
          xTicks: () => [0],
          yTicks: () => [0],
        })
      : null

  const redraw = () => {
    const path = pathPoints(params, 48)
    const extent = Math.max(1, ...path.flatMap((q) => [Math.abs(q.x), Math.abs(q.y)])) * 1.1
    graph?.configure({
      x: { min: -extent, max: extent, scale: 'linear' },
      y: { min: -extent, max: extent, scale: 'linear' },
    })
    graph?.draw({ curve: path, points: [path[0]] })
    setLabel(h, ID.length, hasAudio ? dopplerLengthText(params, seconds) : '')
  }
  const labels = () => {
    const set = params.circular ? LABELS.circular : LABELS.straight
    const ids = [ID.distanceLabel, ID.angleLabel, ID.frontLabel, ID.rightLabel]
    ids.forEach((labelId, i) => setLabel(h, labelId, set[i]))
  }
  const names: [DopplerNumber, number][] = [
    ['distanceM', ID.distance],
    ['velocityMps', ID.velocity],
    ['angleDeg', ID.angle],
    ['frontM', ID.front],
    ['rightM', ID.right],
  ]
  const bound = [
    ...names.map(([k, id]) =>
      bindNumber(
        h,
        id,
        DOPPLER_SPECS[k],
        () => params[k],
        (v) => {
          params = setDopplerValue(params, k, v)
          redraw()
        },
      ),
    ),
    bindCheck(
      h,
      ID.byDistance,
      () => params.volumeByDistance,
      (v) => {
        params = { ...params, volumeByDistance: v }
      },
    ),
    bindCheck(
      h,
      ID.byDirection,
      () => params.volumeByDirection,
      (v) => {
        params = { ...params, volumeByDirection: v }
      },
    ),
  ]
  onRadio(h, [ID.straight, ID.circular], (i) => {
    params = { ...params, circular: i === 1 }
    labels()
    redraw()
  })
  h.onCommand(ID.quality, (v) => {
    const i = QUALITY_LEVELS.indexOf(String(v))
    params = { ...params, quality: clamp(i >= 0 ? i : Number(v) || 0, 0, QUALITY_LEVELS.length - 1) }
  })

  const steps = (): readonly EffectStep[] => dopplerSteps(params)
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Doppler Shifter')
  })

  const showAll = () => {
    selectRadio(h, [ID.straight, ID.circular], params.circular ? 1 : 0)
    h.setValue(ID.quality, params.quality)
    for (const b of bound) b.refresh()
    labels()
    redraw()
  }
  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'doppler-shifter',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      showAll()
    },
    status: ctx.status,
  })
  showAll()
  return h
}
