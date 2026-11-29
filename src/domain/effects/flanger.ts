import type { Channels } from '../audio.ts'

/**
 * Cool Edit's Flanger, in the units its settings block holds: delays in seconds, mix and feedback as fractions (the
 * dialog shows ms and %). The delay sweeps from the initial to the final delay and back, `rateHz` times a second.
 * `mixFraction` is the delayed share. Without Special EFX one delayed copy is mixed in; with it the dry signal is mixed
 * with the negated mean of a delayed and an advanced copy. `sinusoidal` sweeps on a sine, else on a triangle.
 */
export interface FlangerSettings {
  initialDelaySeconds: number
  finalDelaySeconds: number
  stereoPhaseDegrees: number
  rateHz: number
  mixFraction: number
  feedbackFraction: number
  inverted: boolean
  specialEfx: boolean
  sinusoidal: boolean
}

export const flangerDefaults: FlangerSettings = {
  initialDelaySeconds: 0,
  finalDelaySeconds: 0.00416,
  stereoPhaseDegrees: 28,
  rateHz: 0.232,
  mixFraction: 0.4,
  feedbackFraction: 0.6,
  inverted: false,
  specialEfx: true,
  sinusoidal: true,
}

// ---------- Interpolation ----------

const PHASES = 240
const TAPS = 32
const HALF = 15

// A windowed-sinc table: for each of 240 phases, 32 taps centred 15 frames after the first.
const TABLE = (() => {
  const t = new Float32Array(PHASES * TAPS)
  for (let k = 0; k < PHASES; k++) {
    const shift = k / PHASES
    for (let j = 0; j < TAPS; j++) {
      const u = j - shift
      const a = ((u - HALF) / HALF) * (TAPS - 1) * 1.4544410433286077
      const sinc = a === 0 ? 1 : Math.sin(a) / a
      const w = 0.5001 - Math.cos(((2 * HALF - u) / HALF) * Math.PI) * 0.4999
      t[k * TAPS + j] = w * sinc * 0.9259259259259258
    }
  }
  return t
})()

/**
 * The sample a fraction `t` (0..1, float32) of a frame after frame `at`, give or take the table's fixed offset, from
 * 32 frames of `buf` around it. It blends the two nearest of the 240 phases. Even and odd taps are summed apart.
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
  const cur = at - HALF
  const next = cur + (k2 === 0 ? 1 : 0)
  const tc = k * TAPS
  const tn = k2 * TAPS
  let curEven = 0
  let curOdd = 0
  let nextEven = 0
  let nextOdd = 0
  for (let j = 0; j < TAPS; j += 2) {
    curEven += TABLE[tc + j] * buf[cur + j]
    curOdd += buf[cur + j + 1] * TABLE[tc + j + 1]
    nextEven += buf[next + j] * TABLE[tn + j]
    nextOdd += TABLE[tn + j + 1] * buf[next + j + 1]
  }
  return (curEven + curOdd) * (1 - frac) + (nextOdd + nextEven) * frac
}

// ---------- The sweep ----------

// Cool Edit's constants for pi / 2 and degrees, as it stores them.
const QUARTER = 1.57079632675
const DEG_PHASE = 0.017453292519444445
const DEG_START = 0.017453292519944444
const TWO_PI = 6.283185307

const LEAD = 5000
const WINDOW = 2 * LEAD
const BUFFER_BYTES = 176000
const MAX_DELAY = LEAD - 10
// Silence before the lead, so a read at the longest delay, HALF frames before it, stays in the buffer.
const PAD = TAPS

interface Sweep {
  // Sine: phases in radians, the step per frame, the lowest delay and the sweep, in frames.
  phaseL: number
  phaseR: number
  step: number
  low: number
  span: number
  // Triangle: delays and their steps per frame, between `bottom` and `top`.
  delayL: number
  delayR: number
  slopeL: number
  slopeR: number
  bottom: number
  top: number
}

/** The sweep's state `t` frames into the selection, as Cool Edit works it out afresh at each block. */
function sweepAt(p: FlangerSettings, sampleRate: number, t: number): Sweep {
  let low = sampleRate * p.initialDelaySeconds
  if (low < 1) low = 1
  let high = p.finalDelaySeconds * sampleRate
  if (high < 1) high = 1
  if (low > MAX_DELAY) low = MAX_DELAY
  if (high > MAX_DELAY) high = MAX_DELAY
  const step = (p.rateHz * TWO_PI) / sampleRate

  let bottom = sampleRate * p.initialDelaySeconds
  let top = sampleRate * p.finalDelaySeconds
  let slope = ((top - bottom) * p.rateHz) / sampleRate
  slope += slope
  if (bottom > MAX_DELAY) bottom = MAX_DELAY
  if (top > MAX_DELAY) top = MAX_DELAY
  let delayL = bottom
  const s = Math.sin((p.stereoPhaseDegrees - 90) * DEG_START)
  let delayR = (top + bottom + (top - bottom) * s) * 0.5
  let slopeL = slope
  let slopeR = slope
  if (delayR > top) {
    delayR = top + top - delayR
    slopeR = -slopeR
  }
  if (bottom > top) [bottom, top] = [top, bottom]

  if (slope !== 0) {
    const period = ((top - bottom) * 2) / Math.abs(slope)
    const rem = t - Math.trunc(t / period) * period
    const reflect = (d: number, sl: number): [number, number] => {
      if (d > top) {
        d = top - (d - top)
        sl = -sl
      }
      if (d < bottom) {
        d = bottom - d + bottom
        sl = -sl
      }
      return [d, sl]
    }
    ;[delayL, slopeL] = reflect(rem * slopeL + delayL, slopeL)
    ;[delayR, slopeR] = reflect(rem * slopeR + delayR, slopeR)
  }

  return {
    phaseL: t * step - QUARTER,
    phaseR: t * step + (p.stereoPhaseDegrees * DEG_PHASE - QUARTER),
    step,
    low,
    span: high - low,
    delayL,
    delayR,
    slopeL,
    slopeR,
    bottom,
    top,
  }
}

// ---------- The effect ----------

/**
 * Runs the Flanger over every channel, in place, and returns the same arrays. Mono and stereo only; other channel
 * counts, and audio of 0 or 1 frames, are returned untouched. The frames before and after it count as silence.
 * Feedback is added into the input, so later frames read it back.
 */
export function applyFlanger(data: Channels, p: FlangerSettings, sampleRate: number): Channels {
  const ch = data.length
  const frames = ch > 0 ? data[0].length : 0
  if ((ch !== 1 && ch !== 2) || frames < 2) return data

  const sign = p.inverted ? -1 : 1
  const dry = 1 - p.mixFraction
  const feedback = Math.fround(sign * p.feedbackFraction)
  const wet = p.specialEfx ? p.mixFraction * 0.5 : sign * p.mixFraction
  const wet2 = wet * sign
  const singleRead = !p.specialEfx
  const triangle = !p.sinusoidal

  const work = data.map((src) => {
    const w = new Float32Array(PAD + LEAD + frames + LEAD + 2 * TAPS)
    w.set(src, PAD + LEAD)
    return w
  })
  const block = (BUFFER_BYTES - WINDOW * ch * 4) / (ch * 4)

  // One frame of one channel at delay `d`. `firstT` and `secondT` are the two reads' fractions, before float32.
  const frame = (c: number, i: number, d: number, n: number, firstT: number, secondT: number) => {
    const w = work[c]
    const at = PAD + LEAD + i
    const x = w[at]
    if (singleRead) {
      const a = interpolate(Math.fround(firstT), w, at - n)
      data[c][i] = a * wet + x * dry
      w[at] = a * feedback + w[at]
    } else {
      const a = Math.fround(interpolate(Math.fround(firstT), w, at - n))
      const mixed = x * dry - a * wet
      const b = interpolate(Math.fround(secondT), w, at + n)
      data[c][i] = mixed - b * wet2
      w[at] = w[at] - a * feedback
    }
  }

  for (let start = 0; start < frames; start += block) {
    const count = Math.min(block, frames - start)
    const s = sweepAt(p, sampleRate, start)
    for (let i = start; i < start + count; i++) {
      let dl: number
      let dr = 0
      if (triangle) {
        dl = s.delayL
        let next = s.delayL + s.slopeL
        if (next > s.top) {
          next = s.top - (next - s.top)
          s.slopeL = -s.slopeL
        }
        if (next < s.bottom) {
          next = s.bottom - next + s.bottom
          s.slopeL = -s.slopeL
        }
        s.delayL = next
        if (ch === 2) {
          dr = s.delayR
          next = s.delayR + s.slopeR
          if (next > s.top) {
            next = s.top - (next - s.top)
            s.slopeR = -s.slopeR
          }
          if (next < s.bottom) {
            next = s.bottom - next + s.bottom
            s.slopeR = -s.slopeR
          }
          s.delayR = next
        }
      } else {
        dl = (Math.sin(s.phaseL) + 1) * s.span * 0.5 + s.low
        s.phaseL += s.step
        if (ch === 2) {
          dr = (Math.sin(s.phaseR) + 1) * s.span * 0.5 + s.low
          s.phaseR += s.step
        }
      }
      for (let c = 0; c < ch; c++) {
        const d = c === 0 ? dl : dr
        const n = Math.trunc(d)
        if (triangle && !singleRead) {
          const frac = d - n
          frame(c, i, d, n, 1 - frac, frac)
        } else {
          const t = 1 - (d - n)
          frame(c, i, d, n, t, 1 - t)
        }
      }
    }
  }
  return data
}

// ---------- Presets ----------

/** Cool Edit's 20 factory presets: name, version, then the settings block's fields. 15 stop before the feedback. */
export const FLANGER_FACTORY_PRESETS: readonly string[] = [
  'Wow,3,0,.00416,28,1.5,.49,0,1,0',
  'Aural,3,0,.00404,180,3,.47,0,0,1',
  'Martians,3,0,.00733,180,8,1,0,1,1',
  'Under Water,3,.00168,.007,180,14,.75,1,0,0',
  'Short Wave Radio,3,0,.00168,28,3,.51,1,1,0',
  'High School Movies,3,0,.00285,180,30,.50,0,1,0',
  "Sci-Fi 60's,3,0,.00156,180,1,.46,0,0,0",
  'Expand Stereo,2,.069,.070,180,1,.40,0,1,0',
  'Detuner,3,0.00602,0.02,260,1,0.5,1,0,1',
  "Hell's Chorus,3,0,0.00622,180,7,0.31,1,1,0",
  'Light Flange,3,0.004,0.00624,180,0.5,0.47,0,1,0',
  'Lite Flange,3,0,0.00533,175,1.5,0.49,0,0,0',
  'Purple Haze!,3,0,0.00416,28,1.5,0.49,0,0,0',
  'Haight-Ashbury,3,0,0.00416,28,0.5,0.49,0,0,0',
  'Slo Motion,3,0,0.00416,28,0.05,0.49,0,0,0',
  'See-Saw,3,0.00138,0.00579,18,0.5,0.65,0,1,1,0.704',
  'Flashback,3,0.00088,0.01723,18,0.2,1,0,1,0,0.881',
  'SlowFLange,3,0,0.00253,180,0.264,0.44,0,0,0,0.527',
  'SlowGroove,3,0.001,0.0075,45,0.05,0.56,1,1,0,0.5',
  'HeavyFingers,3,0,0.00416,28,0.232,0.4,0,0,0,0.6',
]

/**
 * Reads a Cool Edit Flanger preset string. The two flags after Inverted are stored the other way round: 1 means
 * Special EFX off and Sinusoidal off. A string without the feedback field gets the default feedback.
 */
export function parseFlangerPreset(text: string): { name: string; params: FlangerSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || (tokens.length !== 10 && tokens.length !== 11)) {
    throw new Error('Bad Flanger preset: not a Cool Edit preset string.')
  }
  const v = tokens.slice(1).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Flanger preset: every field must be a number.')
    return x
  })
  return {
    name,
    params: {
      initialDelaySeconds: v[1],
      finalDelaySeconds: v[2],
      stereoPhaseDegrees: v[3],
      rateHz: v[4],
      mixFraction: v[5],
      feedbackFraction: v.length > 9 ? v[9] : flangerDefaults.feedbackFraction,
      inverted: v[6] !== 0,
      specialEfx: v[7] === 0,
      sinusoidal: v[8] === 0,
    },
  }
}
