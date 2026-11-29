import type { Channels } from '../audio.ts'
import { extendedPow } from './chorus.ts'

/**
 * Cool Edit's Doppler Shifter. A source moves along a straight line or a circle past a listener whose ears sit
 * 0.18 m left and right of the center. Each ear hears the source as it was when the sound left it, with sound at
 * 360 m/s, so the pitch rises as it comes near and falls as it goes away.
 *
 * Straight Line: the source starts `distanceM` away in the direction `angleDeg` (0 is in front, 90 to the right) and
 * moves toward the listener at `velocityMps`. Circular: it runs a circle of radius `distanceM` from `angleDeg`.
 * `frontM` and `rightM` move the path in front of and to the right of the listener. `quality` 0..5 picks the
 * interpolation: 0 is a cubic, 1..5 are windowed sincs of 16 to 80 taps.
 */
export interface DopplerShifterSettings {
  quality: number
  distanceM: number
  velocityMps: number
  angleDeg: number
  frontM: number
  rightM: number
  circular: boolean
  volumeByDistance: boolean
  volumeByDirection: boolean
}

export const dopplerShifterDefaults: DopplerShifterSettings = {
  quality: 2,
  distanceM: 100,
  velocityMps: 50,
  angleDeg: 275,
  frontM: 25,
  rightM: 0,
  circular: false,
  volumeByDistance: true,
  volumeByDirection: true,
}

export const DOPPLER_SHIFTER_FACTORY_PRESETS: readonly string[] = [
  'Jet,3,4,4000,345,85,700,0,0,1,1',
  'Passing on Left,3,4,200,50,2,0,-15,0,1,1',
  'Merry-Go Round,3,4,60,40,0,70,0,1,1,1',
  'Passing Closely Right to Left,3,4,120,30,92,2,0,0,1,1',
  'Super-Fast Passing Train,3,5,500,150,120,40,0,0,1,1',
  'Being Spun In Circles,3,4,40,200,0,2,0,1,1,1',
  'Rotating Point Source,3,4,1,30,0,50,0,1,1,1',
  'Large Track,3,4,300,100,270,-200,0,1,1,1',
  'Whizzing by Left to Right,3,2,200,50,280,15,0,0,1,1',
  'Super Sonic Re-entry,3,4,4000,350,350,80,-40,0,1,1',
  'Passing on Right,3,4,200,50,358,0,15,0,1,1',
  'Eye of Tornado,3,5,12,340,0,0,0,1,0,0',
  'Drippy,3,5,4,250,0,6,0,1,1,1',
  'Ambulance,3,2,100,50,275,25,0,0,1,1',
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The settings held to the dialog's limits. */
export function clampDopplerShifter(p: DopplerShifterSettings): DopplerShifterSettings {
  return {
    ...p,
    quality: clamp(Math.trunc(p.quality), 0, 5),
    distanceM: clamp(p.distanceM, 0.01, 100000),
    velocityMps: clamp(p.velocityMps, 0.1, 355),
    angleDeg: clamp(p.angleDeg, 0, 360),
    frontM: clamp(p.frontM, -10000, 10000),
    rightM: clamp(p.rightM, -10000, 10000),
  }
}

// ---------- Interpolation ----------

const PHASES = 4000
const tables = new Map<number, Float32Array>()

/** The windowed-sinc table: PHASES rows of `taps` float32 taps, each row a fractional shift of 1 / PHASES. */
function sincTable(taps: number): Float32Array {
  const cached = tables.get(taps)
  if (cached) return cached
  const t = new Float32Array(PHASES * taps)
  const half = Math.trunc((taps - 1) / 2)
  for (let k = 0; k < PHASES; k++) {
    const shift = k / PHASES
    for (let j = 0; j < taps; j++) {
      const u = j - shift
      const a = ((u - half) / half) * (taps - 1) * 1.5707963267948966
      const sinc = a === 0 ? 1 : Math.sin(a) / a
      const w = 0.5001 - Math.cos(((2 * half - u) / half) * Math.PI) * 0.4999
      t[k * taps + j] = w * sinc
    }
  }
  tables.set(taps, t)
  return t
}

/** The sample `frac` (float32) frames after frame `at` of channel `c` in an interleaved buffer of `stride` channels. */
function cubicAt(frac: number, buf: Float32Array, at: number, stride: number, c: number): number {
  const y0 = buf[at * stride + c]
  const y1 = buf[(at + 1) * stride + c]
  const m0 = (y1 - buf[(at - 1) * stride + c]) * 0.5
  const m1 = (buf[(at + 2) * stride + c] - y0) * 0.5
  const t2 = frac * frac
  const c3 = (y0 - y1) * 2 + m1 + m0
  const c2 = (y1 - y0) * 3 - m0 * 2 - m1
  return c3 * (t2 * frac) + c2 * t2 + m0 * frac + y0
}

function sincAt(
  frac: number,
  buf: Float32Array,
  at: number,
  stride: number,
  c: number,
  table: Float32Array,
  taps: number,
): number {
  const q = frac * PHASES
  let k = Math.trunc(q)
  const f = q - k
  let base = at
  if (k >= PHASES) {
    k -= PHASES
    base++
  }
  const k2 = (k + 1) % PHASES
  const half = Math.trunc(taps / 2)
  const a0 = (base + 1 - half) * stride + c
  const b0 = (base + (k2 === 0 ? 1 : 0) - half + 1) * stride + c
  let sumA = 0
  let sumB = 0
  for (let i = 0; i < taps; i++) {
    sumA += buf[a0 + i * stride] * table[k * taps + i]
    sumB += buf[b0 + i * stride] * table[k2 * taps + i]
  }
  return sumA * (1 - f) + f * sumB
}

// ---------- The effect ----------

// Cool Edit reads the selection into a window of WINDOW frames, keeping BEHIND frames before the read point.
const WINDOW = 0x10000
const BEHIND = 0x2000
const SOUND = 360
const EAR = 0.18
const DEG = 0.017453292519943295
const THIRD = 0.3333333333333333

const hyp = (a: number, b: number) => Math.sqrt(b * b + a * a)

/**
 * Runs the Doppler Shifter over mono or stereo audio and returns new arrays. The output length differs from the
 * input: a source coming near plays the selection faster, so it ends sooner, and one going away plays it slower.
 * Other channel counts, and empty audio, are returned untouched. Frames before the selection count as silence.
 */
export function applyDopplerShifter(data: Channels, p: DopplerShifterSettings, sampleRate: number): Channels {
  const ch = data.length
  const frames = ch > 0 ? data[0].length : 0
  if ((ch !== 1 && ch !== 2) || frames === 0) return data

  const s = clampDopplerShifter(p)
  const taps = s.quality * 16
  const table = taps === 0 ? null : sincTable(taps)
  const edge = taps === 0 ? 16 : taps
  const D = s.distanceM
  const F = s.frontM
  const perSample = s.velocityMps / sampleRate
  const sound = SOUND / sampleRate
  const earL = -EAR - s.rightM
  const earR = EAR - s.rightM

  // The source's start and its motion per sample.
  let theta = s.angleDeg * DEG
  let x: number
  let y: number
  let vx = 0
  let vy = 0
  const turn = perSample / D
  if (s.circular) {
    x = Math.sin(theta) * D
    y = -(Math.cos(theta) * D)
  } else {
    const sn = Math.sin(theta)
    const cs = Math.cos(theta)
    vx = -(perSample * sn)
    vy = perSample * cs
    x = sn * D
    y = -(cs * D)
  }

  let dL = hyp(x - earL, y - F)
  const dR0 = hyp(x - earR, y - F)
  const lag = 0 - (dR0 - dL) / sound
  let tL = lag < 0 ? 0 - lag + 0 : 0

  // The closest either ear comes to the path, at least 2 m: distance volume is 1 there.
  const closest = (ex: number) => {
    if (s.circular) return Math.abs(Math.sqrt(F * F + ex * ex) - D)
    const x1 = sampleRate * vx + x
    if (x1 === x) return Math.abs(ex - x)
    const m = (sampleRate * vy + y - y) / (x1 - x)
    const nm = -1 / m
    const xc = (m * x - y - nm * ex + F) / (m - nm)
    return hyp(xc - ex, m * (xc - x) + y - F)
  }
  const nearL = closest(earL)
  const nearR = closest(earR)
  const nearest = nearL < nearR ? nearL : nearR
  const ref = 2 <= nearest ? nearest : 2

  const advance = (by: number) => {
    if (s.circular) {
      theta = turn * by + theta
      x = Math.sin(theta) * D
      y = -(Math.cos(theta) * D)
    } else {
      x = vx * by + x
      y = vy * by + y
    }
  }
  if (s.circular) {
    theta = theta + turn
    x = Math.sin(theta) * D
    y = -(Math.cos(theta) * D)
  } else {
    x = vx + x
    y = vy + y
  }
  let prev = dL
  dL = hyp(x - earL, y - F)
  let xr = x - earR
  let dR = hyp(xr, y - F)
  let delta = prev - dL
  let step = delta / (sound - delta) + 1
  tL = tL + step
  let tR = tL - (dR - dL) / sound

  // Cool Edit's window on the selection, interleaved, with the stale frames it leaves past the fill.
  const buf = new Float32Array((WINDOW + 100) * ch)
  let base = -BEHIND
  let fill = BEHIND
  let ended = false
  const last = frames - 1
  const load = (count: number) => {
    for (let k = 0; k < count; k++) {
      const f = base + fill + k
      for (let c = 0; c < ch; c++) buf[(fill + k) * ch + c] = f >= 0 && f < frames ? data[c][f] : 0
    }
  }

  const out = data.map(() => new Float32Array(Math.max(16, frames)))
  let n = 0
  const push = (l: number, r: number) => {
    if (n === out[0].length) {
      for (let c = 0; c < ch; c++) {
        const grown = new Float32Array(n * 2)
        grown.set(out[c])
        out[c] = grown
      }
    }
    out[0][n] = l
    if (ch === 2) out[1][n] = r
    n++
  }

  const lo = edge
  const hi = WINDOW - edge
  const read = (pos: number, c: number) => {
    const at = Math.trunc(pos)
    const frac = Math.fround(pos - at)
    return table ? sincAt(frac, buf, at, ch, c, table, taps) : cubicAt(frac, buf, at, ch, c)
  }

  for (;;) {
    const ahead = tL > tR ? tL : tR
    const idx = (Math.trunc(ahead) - base) >>> 0
    if (ended) {
      if (idx >= fill) break
    } else if ((idx + BEHIND) >>> 0 >= fill) {
      const keep = idx < BEHIND ? idx : BEHIND
      base += idx - keep
      if (keep + fill > idx) buf.copyWithin(0, (idx - keep) * ch, fill * ch)
      fill = fill + keep - idx
      const room = WINDOW - fill
      const remain = (last - base - fill) >>> 0
      let count = room
      if (remain <= room) {
        count = remain
        ended = true
      }
      if (count !== 0) {
        load(count)
        fill += count
      }
    }

    const pL = clamp(tL - base, lo, hi)
    const pR = clamp(tR - base, lo, hi)
    if (ch === 1) {
      push(extendedPow(ref / dL, 2) * read(pL, 0), 0)
    } else {
      let l = Math.fround(read(pL, 0))
      let r = read(pR, 1)
      if (s.volumeByDistance) {
        l = Math.fround(extendedPow(ref / dL, 2) * l)
        r = extendedPow(ref / dR, 2) * Math.fround(r)
      }
      if (s.volumeByDirection) {
        l = ((earL - x) / dL + 3) * THIRD * l
        r = r * ((xr / dR + 3) * THIRD)
      }
      push(l, r)
    }

    prev = dL
    advance(step)
    dL = hyp(x - earL, y - F)
    xr = x - earR
    dR = hyp(xr, y - F)
    delta = (prev - dL) / step
    step = delta / (sound - delta) + 1
    tL = tL + step
    tR = tL - (dR - dL) / sound
  }
  return out.map((c) => c.slice(0, n))
}

// ---------- Presets ----------

const notPreset = () => new Error('Bad Doppler Shifter preset: not a Cool Edit preset string.')

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Doppler Shifter preset: ${what} must be a number.`)
  return v
}

const FIELDS = [
  'quality',
  'distance',
  'velocity',
  'angle',
  'front',
  'right',
  'path type',
  'distance box',
  'direction box',
]

/**
 * Reads a Cool Edit Doppler Shifter preset string: name, version, then quality, distance, velocity, angle, front,
 * right, path type (1 circular), volume by distance and volume by direction.
 */
export function parseDopplerShifterPreset(text: string): { name: string; params: DopplerShifterSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 2 + FIELDS.length) throw notPreset()
  presetNumber(tokens[1], 'the version')
  const v = FIELDS.map((what, k) => presetNumber(tokens[2 + k], `the ${what}`))
  return {
    name,
    params: clampDopplerShifter({
      quality: v[0],
      distanceM: v[1],
      velocityMps: v[2],
      angleDeg: v[3],
      frontM: v[4],
      rightM: v[5],
      circular: v[6] !== 0,
      volumeByDistance: v[7] !== 0,
      volumeByDirection: v[8] !== 0,
    }),
  }
}
