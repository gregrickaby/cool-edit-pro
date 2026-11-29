import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** A point on the rotation graph: x is time across the selection (0 to 1000), y is 0 to 7200. */
export interface StereoFieldRotatePoint {
  x: number
  y: number
}

/** The ranges the Range box offers, in degrees. The graph's top is the range and its bottom minus the range. */
export const STEREO_FIELD_ROTATE_RANGES = [45, 90, 180, 360] as const
export type StereoFieldRotateRange = (typeof STEREO_FIELD_ROTATE_RANGES)[number]

/** How the loop's length is shown. The stored duration is in seconds, or in cycles over the selection for 'cycles'. */
export const STEREO_FIELD_ROTATE_UNITS = ['seconds', 'hz', 'bpm', 'cycles'] as const
export type StereoFieldRotateUnit = (typeof STEREO_FIELD_ROTATE_UNITS)[number]

/** Settings of Stereo Field Rotate: a rotation angle over time, drawn on a graph. */
export interface StereoFieldRotateSettings {
  /** Sorted by x, from x = 0 to x = 1000. y 3600 is no rotation. */
  points: StereoFieldRotatePoint[]
  spline: boolean
  /** Turns the other way. */
  invert: boolean
  rangeDegrees: StereoFieldRotateRange
  /** Repeats the graph every `duration` instead of stretching it over the selection. */
  loop: boolean
  /** The loop's length: seconds, or the number of loops in the selection when the unit is 'cycles'. */
  duration: number
  durationUnit: StereoFieldRotateUnit
}

export const STEREO_FIELD_ROTATE_GRAPH_X_MAX = 1000
export const STEREO_FIELD_ROTATE_GRAPH_Y_MAX = 7200
/** The graph's y with no rotation. */
export const STEREO_FIELD_ROTATE_CENTER_Y = 3600

/** Cool Edit's dialog defaults (45 degrees, one cycle), with the graph flat at no rotation. */
export const stereoFieldRotateDefaults: StereoFieldRotateSettings = {
  points: [
    { x: 0, y: STEREO_FIELD_ROTATE_CENTER_Y },
    { x: STEREO_FIELD_ROTATE_GRAPH_X_MAX, y: STEREO_FIELD_ROTATE_CENTER_Y },
  ],
  spline: false,
  invert: false,
  rangeDegrees: 45,
  loop: false,
  duration: 1,
  durationUnit: 'cycles',
}

// The graph is read at x = 999 times the fraction of the selection (or of the loop).
const QUERY_SPAN = STEREO_FIELD_ROTATE_GRAPH_X_MAX - 1
const PER_Y = 1 / STEREO_FIELD_ROTATE_GRAPH_Y_MAX
const RADIANS_PER_DEGREE = 0.017453292519943295
const BLOCK_FRAMES = 4096

/**
 * Stereo Field Rotate on a stereo selection, in place. Each sample pair turns by the graph's angle, from minus the
 * range at y = 0 through none at 3600 to the range at 7200. Mono audio is left alone.
 */
export function applyStereoFieldRotate(data: Channels, p: StereoFieldRotateSettings, sampleRate: number): Channels {
  if (data.length !== 2) return data
  const [left, right] = data
  const frames = left.length
  const scale = p.rangeDegrees * (p.invert ? 1 : -1) * -RADIANS_PER_DEGREE
  const curve = { points: p.points, spline: p.spline }
  let period = 0
  if (p.loop) {
    const seconds = p.durationUnit === 'cycles' ? (frames - 1) / sampleRate / p.duration : p.duration
    period = Math.max(Math.trunc(sampleRate * seconds), Math.trunc(sampleRate / 100))
  }
  for (let start = 0; start < frames; start += BLOCK_FRAMES) {
    const end = Math.min(start + BLOCK_FRAMES, frames)
    let fraction = p.loop ? (start % period) / period : start / frames
    const step = 1 / (p.loop ? period : frames)
    for (let i = start; i < end; i++) {
      const f = (1 - valueAtX(curve, QUERY_SPAN * fraction) * PER_Y) * scale
      const angle = -(f + f - scale)
      const s = Math.sin(angle)
      const c = Math.cos(angle)
      const l = left[i]
      const r = right[i]
      left[i] = s * r + c * l
      right[i] = c * r - s * l
      fraction += step
      if (p.loop && fraction > 1) fraction -= 1
    }
  }
  return data
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Stereo Field Rotate presets: name, a version, the point count, x and y of each point, Splines,
 * two unused fields, Loop Graph, the duration, two Multitrack fields, Invert Left/Right, the range, then the unit.
 */
export const STEREO_FIELD_ROTATE_FACTORY_PRESETS: readonly string[] = [
  'Pan Left to Right,3,2,0,7200,1000,0,0,0,3334,0,1,1,1,0,45,3',
  'Pan Right to Left,3,2,0,0,1000,7200,0,0,3334,0,1,1,1,0,45,3',
  '360-degree Rotation,3,2,0,3600,1000,0,0,0,3334,0,1,1,1,0,360,1',
  '180-degree Slow Turn,3,2,0,7200,1000,0,0,0,3334,0,1,1,1,0,180,1',
  'Slow 360,3,6,0,3600,150,7200,192,6585,798,716,849,0,1000,3600,1,0,3334,0,1,1,1,0,360,1',
]

const TAIL_TOKENS = 10
const notPreset = () => new Error('Bad Stereo Field Rotate preset: not a Cool Edit preset string.')

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Stereo Field Rotate preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Stereo Field Rotate preset string. */
export function parseStereoFieldRotatePreset(text: string): { name: string; params: StereoFieldRotateSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw notPreset()
  presetNumber(tokens[1], 'the version')
  const count = presetNumber(tokens[2], 'the point count')
  if (!Number.isInteger(count) || count < 2 || tokens.length !== 3 + 2 * count + TAIL_TOKENS) throw notPreset()
  const points = Array.from({ length: count }, (_, k) => ({
    x: presetNumber(tokens[3 + 2 * k], 'a point x'),
    y: presetNumber(tokens[4 + 2 * k], 'a point y'),
  }))
  const tail = tokens.slice(3 + 2 * count).map((t, k) => presetNumber(t, `field ${k + 1} after the points`))
  const rangeDegrees = STEREO_FIELD_ROTATE_RANGES.find((r) => r === tail[8])
  const durationUnit = STEREO_FIELD_ROTATE_UNITS[tail[9]]
  if (rangeDegrees === undefined || durationUnit === undefined) throw notPreset()
  return {
    name,
    params: {
      points,
      spline: tail[0] !== 0,
      invert: tail[7] !== 0,
      rangeDegrees,
      loop: tail[3] !== 0,
      duration: tail[4],
      durationUnit,
    },
  }
}
