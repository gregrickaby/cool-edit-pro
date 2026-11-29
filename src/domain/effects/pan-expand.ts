import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** A point on a Pan/Expand graph: x is time across the selection (0 to 1000), y is 0 to 10000. */
export interface PanExpandPoint {
  x: number
  y: number
}

/**
 * Settings of Pan/Expand: two graphs over the selection. The pan graph moves the center channel, from right
 * (y = 0) through center (5000) to left (10000). The expand graph sets the stereo width, from mono (0) through
 * normal (3334) to 300 % (10000).
 */
export interface PanExpandSettings {
  /** Sorted by x, from x = 0 to x = 1000. */
  pan: PanExpandPoint[]
  expand: PanExpandPoint[]
  panSpline: boolean
  expandSpline: boolean
}

export const PAN_EXPAND_GRAPH_X_MAX = 1000
export const PAN_EXPAND_GRAPH_Y_MAX = 10000

/** Cool Edit's defaults: the center left where it is, and the width raised in from the ends, with the pan in splines. */
export const panExpandDefaults: PanExpandSettings = {
  pan: [
    { x: 0, y: 5000 },
    { x: 1000, y: 5000 },
  ],
  expand: [
    { x: 0, y: 0 },
    { x: 1, y: 5187 },
    { x: 999, y: 5187 },
    { x: 1000, y: 0 },
  ],
  panSpline: true,
  expandSpline: false,
}

// The graphs are read at x = 999 times the fraction of the selection.
const QUERY_SPAN = PAN_EXPAND_GRAPH_X_MAX - 1
// Pan runs 1 (right) to -1 (left) over the graph's y, and the width 0 to 3 (300 %).
const PAN_PER_Y = 0.0002
const EXPAND_PER_Y = 3 / 9999.9

/**
 * Pan/Expand on a stereo selection, in place. Each sample splits into a center (L + R) and a side (L - R) part.
 * The side is scaled by the width, then the pair is turned toward the pan position. Mono audio is left alone.
 */
export function applyPanExpand(data: Channels, p: PanExpandSettings): Channels {
  if (data.length !== 2) return data
  const [left, right] = data
  const frames = left.length
  const step = 1 / frames
  const pan = { points: p.pan, spline: p.panSpline }
  const expand = { points: p.expand, spline: p.expandSpline }
  let fraction = 0
  for (let i = 0; i < frames; i++) {
    const l = left[i]
    const r = right[i]
    const at = QUERY_SPAN * fraction
    const position = Math.fround(1 - valueAtX(pan, at) * PAN_PER_Y)
    const width = Math.fround(valueAtX(expand, at) * EXPAND_PER_Y)
    // Cool Edit keeps the first of the pair as a float and the second at full precision.
    const a = Math.fround(((width + 1) * l + (1 - width) * r) * 0.5)
    const b = ((1 - width) * l + (width + 1) * r) * 0.5
    const c = position >= 0 ? 2 - position : position + 2
    left[i] = (c * a - b * position) * 0.5
    right[i] = (a * position + c * b) * 0.5
    fraction += step
  }
  return data
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Pan/Expand presets: name, a version, the pan graph and the expand graph (each a point count,
 * then x and y of each point), the two Splines boxes, then Multitrack fields the Edit View doesn't read.
 */
export const PAN_EXPAND_FACTORY_PRESETS: readonly string[] = [
  'Pan Left to Right,3,2,0,10000,1000,0,2,0,3334,1000,3334,1,1',
  'Pan Right to Left,3,2,0,0,1000,10000,2,0,3334,1000,3334,1,1',
  'Mono/Expanding Effect,3,2,0,5000,1000,5000,13,0,3334,83,10000,166,3333,250,0,333,3333,416,10000,500,3333,583,0,666,3333,750,10000,833,3333,916,0,1000,3333,1,1',
  'Mastering Width,3,2,0,5000,1000,5000,4,0,0,1,5187,999,5187,1000,0,1,0,200,0,0,0,0,1,1,1',
  'MaxExpansion,3,2,0,5000,1000,5000,6,0,0,1,10000,200,10000,800,10000,999,10000,1000,0,1,0,200,0',
  'Center On The Right,3,2,0,0,1000,0,4,0,0,1,3609,999,3609,1000,0,1,0,200,0,0,0,0,1,1,1',
  'Center On The Left (Wide),3,2,0,10000,1000,10000,4,0,0,1,5187,999,5187,1000,0,1,0,200,0,0,0,0,1,1,1',
  'Wide Stereo Vocals,4,2,0,5000,1000,5000,4,0,0,1,5187,999,5187,1000,0,1,0,200,0,0,0,0,2.4,0,0',
  'Spector Mono,4,2,0,5000,1000,5000,4,0,0,1,5187,999,5187,1000,0,1,0,200,0,0,0,0,0,0,0',
  'Wide & Left-of-Center,4,2,0,5000,1000,5000,4,0,0,1,5187,999,5187,1000,0,1,0,200,0,0,0,-0.3,1.7,0,0',
]

const notPreset = () => new Error('Bad Pan/Expand preset: not a Cool Edit preset string.')

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Pan/Expand preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Pan/Expand preset string. Presets without the Splines boxes use straight lines. */
export function parsePanExpandPreset(text: string): { name: string; params: PanExpandSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw notPreset()
  presetNumber(tokens[1], 'the version')
  let i = 2
  const graph = () => {
    const count = presetNumber(tokens[i++], 'the point count')
    if (!Number.isInteger(count) || count < 2 || i + 2 * count > tokens.length) throw notPreset()
    const points = Array.from({ length: count }, (_, k) => ({
      x: presetNumber(tokens[i + 2 * k], 'a point x'),
      y: presetNumber(tokens[i + 2 * k + 1], 'a point y'),
    }))
    i += 2 * count
    return points
  }
  const pan = graph()
  const expand = graph()
  const flag = (token: string | undefined) => token !== undefined && presetNumber(token, 'Splines') !== 0
  return { name, params: { pan, expand, panSpline: flag(tokens[i]), expandSpline: flag(tokens[i + 1]) } }
}
