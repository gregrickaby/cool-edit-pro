import type { Channels } from '../audio.ts'
import { extendedPow } from './chorus.ts'
import { valueAtX } from './fft-filter.ts'

export interface DynamicDelayPoint {
  x: number
  y: number
}

/**
 * Cool Edit's Dynamic Delay. Both graphs run x 0..10000 across the selection (or one loop) and y 0..10000.
 * Delay y maps on a log scale from 2 samples (y 0) to `maxDelayMs` (y 10000, capped at 50 ms). Feedback y / 10000 is
 * the share of the delayed signal fed back. `mixPercent` is the delayed share of the output. The right channel reads
 * the delay graph `stereoOffsetMs` later (earlier when negative).
 */
export interface DynamicDelaySettings {
  delayPoints: DynamicDelayPoint[]
  feedbackPoints: DynamicDelayPoint[]
  delaySpline: boolean
  feedbackSpline: boolean
  loop: boolean
  loopHz: number
  mixPercent: number
  invert: boolean
  maxDelayMs: number
  stereoOffsetMs: number
}

export const dynamicDelayDefaults: DynamicDelaySettings = {
  delayPoints: [
    { x: 0, y: 6390 },
    { x: 2560, y: 4360 },
    { x: 5970, y: 6315 },
    { x: 6870, y: 6390 },
    { x: 10000, y: 5112 },
  ],
  feedbackPoints: [
    { x: 0, y: 6036 },
    { x: 10000, y: 6036 },
  ],
  delaySpline: false,
  feedbackSpline: false,
  loop: false,
  loopHz: 0.1,
  mixPercent: 50,
  invert: false,
  maxDelayMs: 50,
  stereoOffsetMs: 5,
}

export const DYNAMIC_DELAY_FACTORY_PRESETS: readonly string[] = [
  '60s Style,3,2,0,8198,10000,1981,2,0,1441,10000,9189,0.0001,0.007,0,1,0.5,0,0.2,6,1,0,0,0,0,50,5',
  'Spacey,3,3,0,9279,4867,1981,10000,9279,2,0,9189,10000,9189,0.0001,0.007,0,1,0.3,0,0.2,6,1,0,0,0,0,50,5',
  'Pulsating,3,5,0,9279,1490,4324,4867,1981,8675,5135,10000,9279,5,0,9189,1291,4324,4139,2432,6456,7207,10000,9729,0.0001,0.007,0,1,0.3,1,0.2,6,1,0,0,0,1,50,5',
  'Splined & Fine,3,3,0,10000,5099,0,10000,10000,4,0,0,1192,8738,5463,1981,10000,10000,0.0001,0.007,0,1,0.3,0,0.2,6,1,0,1,1,0,50,5',
  'InvertedLoop,3,2,0,8198,10000,1981,2,0,4054,10000,8108,0.0001,0.007,0,0.25,0.5,1,0.2,6,1,0,0,0,1,50,0',
  'SlowLoopDelay,3,5,0,4954,2483,9459,4933,1261,7483,9369,10000,1261,2,0,6036,10000,6036,0.0001,0.007,0,0.1,0.5,0,0.2,6,1,0,0,0,1,50,5',
  'HollowSpace,3,5,0,4594,2483,9459,5000,0,7450,9279,10000,4504,4,0,0,1556,7837,6788,720,10000,10000,0.0001,0.007,0,0.001,0.9,1,0.2,6,1,0,1,1,1,50,50',
]

// ---------- Graphs ----------

// The graph's x for a position 0..1, as the host forms it: (x span - 1) times the position.
const GRAPH_X = 9999
const GRAPH_Y = 10000

/** The graph's y at a position, as the host's single read gives it. */
function graphAt(points: DynamicDelayPoint[], spline: boolean, pos: number): number {
  return valueAtX({ points, spline }, GRAPH_X * pos)
}

/**
 * The host's block read: `count` values from `pos` on, `step` apart, each as a 0..1 fraction of the y range.
 * Straight lines are not clamped to their segment, so a position below 0 extends the first one. A position past the
 * last point reuses the segment found before it. The position wraps when it goes above 1.
 */
function fillGraph(
  points: DynamicDelayPoint[],
  spline: boolean,
  pos: number,
  step: number,
  out: Float64Array,
  count: number,
): void {
  let x0 = 0
  let x1 = 0
  let y0 = 0
  let y1 = 0
  for (let i = 0; i < count; i++) {
    const x = GRAPH_X * pos
    let v: number
    if (spline) {
      v = x < points[0].x ? points[0].y : valueAtX({ points, spline }, x)
    } else {
      for (let k = 1; k < points.length; k++) {
        if (x <= points[k].x) {
          x0 = points[k - 1].x
          x1 = points[k].x
          y0 = points[k - 1].y
          y1 = points[k].y
          break
        }
      }
      if (x0 === 0 && x1 === 0) v = 0
      else if (x0 === x1) v = (y0 + y1) * 0.5
      else v = (y1 - y0) * ((x - x0) / (x1 - x0)) + y0
    }
    out[i] = v / GRAPH_Y
    pos += step
    if (pos > 1) pos -= 1
  }
}

// ---------- Interpolation ----------

const PHASES = 240
const TAPS = 16
const HALF = 7

// A windowed-sinc table: for each of 240 phases, 16 taps centred 7 frames after the first.
const TABLE = (() => {
  const t = new Float32Array(PHASES * TAPS)
  for (let k = 0; k < PHASES; k++) {
    for (let j = 0; j < TAPS; j++) {
      const u = j - k / PHASES
      const a = ((u - HALF) / HALF) * 15 * 1.4544410433286077
      const sinc = a === 0 ? 1 : Math.sin(a) / a
      const w = 0.5001 - Math.cos(((2 * HALF - u) / HALF) * Math.PI) * 0.4999
      t[k * TAPS + j] = w * sinc * 0.9259259259259258
    }
  }
  return t
})()

/**
 * The sample a fraction `t` (0..1) of a frame before frame `at`, from 16 frames of `buf` around it. It blends the two nearest of the 240 phases.
 */
function interpolate(t: number, buf: Float32Array, at: number): number {
  const q = t * PHASES
  let k = Math.trunc(q)
  const frac = q - k
  if (k >= PHASES) {
    k -= PHASES
    at += 1
  }
  const k2 = (k + 1) % PHASES
  const curBase = at - HALF
  const nextBase = at - HALF + (k2 === 0 ? 1 : 0)
  let cur = 0
  let next = 0
  for (let j = 0; j < TAPS; j++) {
    cur += buf[curBase + j] * TABLE[k * TAPS + j]
    next += buf[nextBase + j] * TABLE[k2 * TAPS + j]
  }
  return frac * next + (1 - frac) * cur
}

// ---------- The effect ----------

// Cool Edit keeps LEAD frames before and after each frame it processes, in a window of WINDOW frames plus the block.
// It loads them from the file around the selection, with zeros past the file's start and end.
// Its block size follows from the buffer size, and the graph positions restart at each block.
export const DYNAMIC_DELAY_LEAD = 5000
const LEAD = DYNAMIC_DELAY_LEAD
const WINDOW = 2 * LEAD
const BUFFER_BYTES = 176000
const MAX_MS = 50

/**
 * Runs Dynamic Delay over every channel, in place, and returns the same arrays. Mono and stereo only; other channel
 * counts, and audio of 0 or 1 frames, are returned untouched. `head` is the file's frames before the audio and `tail`
 * the frames after it, one array per channel, read but never changed; the last LEAD of `head` and the first LEAD of
 * `tail` are read, and frames they don't hold count as silence, as past the file's start and end.
 */
export function applyDynamicDelay(
  data: Channels,
  p: DynamicDelaySettings,
  sampleRate: number,
  head?: Channels,
  tail?: Channels,
): Channels {
  const ch = data.length
  const frames = ch > 0 ? data[0].length : 0
  if ((ch !== 1 && ch !== 2) || frames < 2) return data

  const minDelay = (2000 / sampleRate) * sampleRate * 0.001
  const maxDelay = sampleRate * Math.min(p.maxDelayMs, MAX_MS) * 0.001
  const ratio = maxDelay / minDelay
  const delayOf = (y: number) => extendedPow(ratio, y) * minDelay
  // The delay graph's axis is in ms on a log scale, from 2000 / rate ms up to the top. The host's single read (the
  // one mono uses) maps y through that scale, so mono applies the log map twice. Stereo's block read does not.
  const bottomMs = 2000 / sampleRate
  const topMs = GRAPH_Y * ((Math.min(p.maxDelayMs, MAX_MS) - bottomMs) * 0.0001) + bottomMs
  const logBottom = Math.log2(bottomMs)
  const logTop = Math.log2(topMs)
  const logAxis = (v: number) => {
    const t = Math.LOG2E * ((v / GRAPH_Y) * (Math.LN2 * logTop - Math.LN2 * logBottom) + Math.LN2 * logBottom)
    const r = Math.round(t)
    const ms = (Math.pow(2, t - r) - 1 + 1) * Math.pow(2, r)
    return ((ms - bottomMs) * GRAPH_Y) / (topMs - bottomMs)
  }

  const sign = p.invert ? -1 : 1
  const mix = p.mixPercent * 0.01
  const dry = 1 - mix
  const wetGain = sign * mix
  const loopHz = p.loop && p.loopHz === 0 ? 1 : p.loopHz
  const step = p.loop ? loopHz / sampleRate : 1 / frames

  const block = (BUFFER_BYTES - WINDOW * ch * 4) / (ch * 4)
  const left = new Float64Array(block)
  const right = new Float64Array(block)
  const offset = sampleRate * p.stereoOffsetMs * step * 0.001

  // Each channel with LEAD frames of the head before it and of the tail after it, silence where they run out, plus
  // room for the taps past the end. Feedback is added into these copies, so later frames read it back.
  const work = data.map((src, c) => {
    const w = new Float32Array(LEAD + frames + LEAD + TAPS)
    const before = head?.[c]
    if (before) {
      const lead = before.subarray(Math.max(0, before.length - LEAD))
      w.set(lead, LEAD - lead.length)
    }
    w.set(src, LEAD)
    const after = tail?.[c]
    if (after) w.set(after.subarray(0, LEAD), LEAD + frames)
    return w
  })

  for (let start = 0; start < frames; start += block) {
    const n = Math.min(block, frames - start)
    let pos = p.loop ? ((start * loopHz) / sampleRate) % 1 : start / frames

    if (ch === 2) {
      if (offset < 0) {
        const lpos = p.loop ? (offset + pos) % 1 : offset + pos
        fillGraph(p.delayPoints, p.delaySpline, lpos, step, left, n)
        fillGraph(p.delayPoints, p.delaySpline, pos, step, right, n)
      } else {
        fillGraph(p.delayPoints, p.delaySpline, pos, step, left, n)
        if (offset > 0) {
          const rpos = p.loop ? (pos + 100 - offset) % 1 : pos - offset
          fillGraph(p.delayPoints, p.delaySpline, rpos, step, right, n)
        }
      }
    }

    for (let i = 0; i < n; i++) {
      const fb = graphAt(p.feedbackPoints, p.feedbackSpline, pos) * sign * 0.0001
      let dl: number
      let dr: number
      if (ch === 1) {
        dl = delayOf(logAxis(graphAt(p.delayPoints, p.delaySpline, pos)) * 0.0001)
        dr = dl
      } else {
        dl = Math.min(delayOf(left[i]), maxDelay)
        dr = offset === 0 ? dl : Math.min(delayOf(right[i]), maxDelay)
      }
      const at = LEAD + start + i
      for (let c = 0; c < ch; c++) {
        const w = work[c]
        // Above 96 kHz the delay can pass the lead; it's held where the taps still read inside the buffer.
        const d = Math.min(c === 0 ? dl : dr, LEAD - HALF - 1)
        const whole = Math.trunc(d)
        const t = Math.fround(1 - (d - whole))
        const x = w[at]
        const wet = interpolate(t, w, at - whole)
        data[c][start + i] = x * dry + wet * wetGain
        w[at] = wet * fb + w[at]
      }
      pos += step
      if (step < 1 && pos > 1) pos -= 1
    }
  }
  return data
}

// ---------- Presets ----------

const notPreset = () => new Error('Bad Dynamic Delay preset: not a Cool Edit preset string.')

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Dynamic Delay preset: ${what} must be a number.`)
  return v
}

const TAIL_FIELDS = 15

function readPoints(tokens: string[], at: number, what: string): { points: DynamicDelayPoint[]; next: number } {
  const count = presetNumber(tokens[at], `the ${what} point count`)
  if (!Number.isInteger(count) || count < 2 || tokens.length < at + 1 + 2 * count) throw notPreset()
  const points = Array.from({ length: count }, (_, k) => ({
    x: presetNumber(tokens[at + 1 + 2 * k], `a ${what} point x`),
    y: presetNumber(tokens[at + 2 + 2 * k], `a ${what} point y`),
  }))
  return { points, next: at + 1 + 2 * count }
}

/**
 * Reads a Cool Edit Dynamic Delay preset string: name, version, the delay graph and the feedback graph (each a count,
 * then x,y pairs), then 15 fields. The parser skips the fields the effect never reads: the flanger min, max and
 * phase (1 to 3) and the Multitrack constants (7 to 10).
 */
export function parseDynamicDelayPreset(text: string): { name: string; params: DynamicDelaySettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3) throw notPreset()
  presetNumber(tokens[1], 'the version')
  const delay = readPoints(tokens, 2, 'delay')
  const feedback = readPoints(tokens, delay.next, 'feedback')
  if (tokens.length !== feedback.next + TAIL_FIELDS) throw notPreset()
  const r = tokens.slice(feedback.next).map((t, k) => presetNumber(t, `field ${k + 1} after the graphs`))
  return {
    name,
    params: {
      delayPoints: delay.points,
      feedbackPoints: feedback.points,
      delaySpline: r[10] !== 0,
      feedbackSpline: r[11] !== 0,
      loop: r[12] !== 0,
      loopHz: r[3],
      mixPercent: r[4] * 100,
      invert: r[5] !== 0,
      maxDelayMs: r[13],
      stereoOffsetMs: r[14],
    },
  }
}
