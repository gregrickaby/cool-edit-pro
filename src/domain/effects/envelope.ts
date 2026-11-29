import type { Channels } from '../audio.ts'
import { valueAtX } from './fft-filter.ts'

/** A point on the Envelope graph: x is time across the selection (0 to 1000), y is % of the amplification (0 to 100). */
export interface EnvelopePoint {
  x: number
  y: number
}

/** Settings of Envelope. The amplification is a linear factor, so 1 is 100%. */
export interface EnvelopeSettings {
  /** Sorted by x, from x = 0 to x = 1000. */
  points: EnvelopePoint[]
  amplification: number
  /** Splines: a smooth curve that doesn't pass through the control points, instead of straight lines. */
  spline: boolean
}

export const ENVELOPE_GRAPH_X_MAX = 1000
export const ENVELOPE_GRAPH_Y_MAX = 100
/** The highest amplification a preset file may hold: 10 is 1000 %, the dialog's top. */
export const ENVELOPE_MAX_AMPLIFICATION = 10

/** Cool Edit's defaults: the Bell Curve points at 100%, with straight lines. */
export const envelopeDefaults: EnvelopeSettings = {
  points: [
    { x: 0, y: 100 },
    { x: 62, y: 99 },
    { x: 136, y: 93 },
    { x: 203, y: 77 },
    { x: 275, y: 56 },
    { x: 358, y: 34 },
    { x: 483, y: 19 },
    { x: 673, y: 6 },
    { x: 1000, y: 0 },
  ],
  amplification: 1,
  spline: false,
}

// Cool Edit works through the selection in blocks of 8192 samples, counting both channels.
const BLOCK_SAMPLES = 8192
// The spline is read at x = 999 times the fraction of the selection.
const QUERY_SPAN = ENVELOPE_GRAPH_X_MAX - 1
const PERCENT = 0.01
const PER_MILLE = 0.001

// Straight lines: the gain steps from one point's level to the next point's in equal steps.
// Point k ends its segment at the sample floor(x * (frames - 1) / 1000), and the next segment starts on point k's level.
function applyLines(data: Channels, p: EnvelopeSettings, frames: number): void {
  const last = frames - 1
  let end = -1
  for (let k = 1; k < p.points.length; k++) {
    const start = end + 1
    end = Math.floor(p.points[k].x * last * PER_MILLE)
    const count = end - start + 1
    if (count <= 0) continue
    let gain = p.points[k - 1].y * p.amplification * PERCENT
    const step = (p.points[k].y * p.amplification * PERCENT - gain) / count
    for (let i = start; i <= end; i++) {
      for (const ch of data) ch[i] *= gain
      gain += step
    }
  }
}

// Splines: the gain is the curve's value at each sample. Each block starts on its exact fraction of the selection,
// and the fraction then grows by 1 / frames per sample.
function applySpline(data: Channels, p: EnvelopeSettings, frames: number): void {
  const block = Math.floor(BLOCK_SAMPLES / data.length)
  const step = 1 / frames
  const curve = (fraction: number) => valueAtX(p, QUERY_SPAN * fraction)
  for (let first = 0; first < frames; first += block) {
    let fraction = first / frames
    const stop = Math.min(first + block, frames)
    for (let i = first; i < stop; i++) {
      const v = curve(fraction)
      if (data.length === 1) {
        data[0][i] = v * data[0][i] * p.amplification * PERCENT
      } else {
        const gain = v * p.amplification * PERCENT
        for (const ch of data) ch[i] *= gain
      }
      fraction += step
    }
  }
}

/** Envelope: scales the audio by the graph's level across it, times the amplification. Changes `data` in place. */
export function applyEnvelope(data: Channels, p: EnvelopeSettings): Channels {
  const frames = data[0]?.length ?? 0
  if (!frames || p.points.length < 2) return data
  if (p.spline) applySpline(data, p, frames)
  else applyLines(data, p, frames)
  return data
}

/** Cool Edit's factory presets as its preset strings: name, version, point count, x and y of each point, amplification, Splines. */
export const ENVELOPE_FACTORY_PRESETS: readonly string[] = [
  'Bell Curve,3,9,0,100,62,99,136,93,203,77,275,56,358,34,483,19,673,6,1000,0',
  'Soft Curve,3,13,0,0,53,17,99,40,145,71,182,86,245,98,340,100,395,96,439,84,495,62,615,31,754,11,1000,0',
  'Smooth Ends,3,4,0,0,4,100,999,100,1000,0',
  'Zig-Zag Cut Out,3,9,0,100,131,0,256,100,381,0,506,100,657,1,756,100,884,2,1000,100',
  'ADSR Envelope,3,5,0,0,167,100,367,50,699,50,1000,0,1,0',
  'Smooth Attack,3,3,0,10,1,100,1000,100,1,1',
  'Smooth Release,3,3,0,100,864,100,1000,0,1,1',
  'Quick Slope In,3,9,0,0,58,1,127,7,196,23,265,44,347,65,472,80,665,94,1000,100,1,1',
  'Keep Attack Only,3,6,0,100,84,100,123,44,254,18,677,0,1000,0,1,0',
  'Remove Attack,3,5,0,0,38,50,141,82,142,100,1000,100,1,0',
  'Curve - Pulse,3,3,0,0,486,98,1000,0,1,1',
  'Tremors,3,21,0,100,50,0,100,100,150,2,200,100,250,0,300,100,350,0,400,100,450,0,500,100,550,0,600,100,650,0,701,100,752,0,801,100,852,0,901,100,952,0,1000,100,1,1',
  'Smooth Fade Out,3,4,0,100,250,100,750,0,1000,0,1,1',
  'Smooth Fade In,3,4,0,0,250,0,750,100,1000,100,1,1',
]

const presetNumber = (token: string, what: string): number => {
  const v = Number(token)
  if (token.trim() === '' || !Number.isFinite(v)) throw new Error(`Bad Envelope preset: ${what} must be a number.`)
  return v
}

const notPreset = () => new Error('Bad Envelope preset: not a Cool Edit preset string.')

/**
 * Reads a Cool Edit Envelope preset string. Amplification and Splines come last and are optional:
 * presets without them use 100% and straight lines.
 */
export function parseEnvelopePreset(text: string): { name: string; params: EnvelopeSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw notPreset()
  presetNumber(tokens[1], 'the version')
  const count = presetNumber(tokens[2], 'the point count')
  const rest = tokens.length - 3 - 2 * count
  if (!Number.isInteger(count) || count < 2 || rest < 0 || rest > 2) throw notPreset()
  const points = Array.from({ length: count }, (_, k) => ({
    x: presetNumber(tokens[3 + 2 * k], 'a point x'),
    y: presetNumber(tokens[4 + 2 * k], 'a point y'),
  }))
  const tail = tokens.slice(3 + 2 * count)
  return {
    name,
    params: {
      points,
      amplification: tail.length > 0 ? presetNumber(tail[0], 'the amplification') : 1,
      spline: tail.length > 1 ? presetNumber(tail[1], 'Splines') !== 0 : false,
    },
  }
}
