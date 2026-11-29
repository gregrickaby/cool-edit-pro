import type { Channels } from '../audio.ts'

/** Where a tap reads and writes, as the dialog's channel buttons name it. */
export type MultitapChannels = 'left' | 'right' | 'stereo' | 'swap' | 'leftToRight' | 'rightToLeft' | 'centerToSurround'

/**
 * One delay unit. Each sample it reads the delay line `offsetMs` back, scales it by `feedback` (a fraction, the
 * dialog shows %), runs the two shelves, and adds it `offsetMs - delayMs` back, so it repeats every `delayMs`.
 * A boost of 0 dB turns its shelf off.
 */
export interface MultitapTap {
  offsetMs: number
  delayMs: number
  feedback: number
  allpass: boolean
  channels: MultitapChannels
  lowCutHz: number
  lowCutBoostDb: number
  highCutHz: number
  highCutBoostDb: number
}

/** Cool Edit's Multitap Delay: up to 10 taps. `unused` is a second gain the presets hold and the effect ignores. */
export interface MultitapDelaySettings {
  dryGain: number
  unused: number
  taps: MultitapTap[]
}

/** The bit pattern each channel mode has in Cool Edit: 2 read left, 4 read right, 0x100 write left, 0x200 write right. */
const MODE_BITS: Record<MultitapChannels, number> = {
  left: 0x102,
  right: 0x204,
  stereo: 0x1080,
  swap: 0x2080,
  leftToRight: 0x202,
  rightToLeft: 0x104,
  centerToSurround: 0x820,
}

const MAX_TAPS = 10

/** First-order shelf coefficients: y = c0 w + c1 w', w = x - c2 w'. */
interface Shelf {
  on: boolean
  c0: number
  c1: number
  c2: number
}

/**
 * A shelf whose gain is `boostDb` on one side of `hz` and 1 on the other. `low` puts the boost below `hz`. The
 * cutoff is held under 0.49 of the rate. Coefficients are stored as float, as Cool Edit stores them.
 */
function shelf(hz: number, boostDb: number, sampleRate: number, low: boolean): Shelf {
  if (boostDb === 0) return { on: false, c0: 1, c1: 0, c2: 0 }
  const limit = sampleRate * 0.49
  const f = hz > limit ? limit : hz
  const a = Math.pow(10, boostDb * 0.05)
  const b = Math.pow(10, boostDb * 0.5 * 0.05)
  const bb = b * b
  const ratio = Math.sqrt((bb - 1) / (a * a - bb))
  const t = Math.tan(((f * 6.283185307179586) / sampleRate) * 0.5)
  const k = low ? ratio * t : ratio / t
  const ka = k * a
  const d = k + 1
  const sign = low ? -1 : 1
  return {
    on: true,
    c0: Math.fround((ka + 1) / d),
    c1: Math.fround(sign * ((1 - ka) / d)),
    c2: Math.fround(sign * ((1 - k) / d)),
  }
}

interface TapState {
  read: number
  write: number
  feedback: number
  bits: number
  high: Shelf
  low: Shelf
  /** Shelf memories: [high, low] for each of the four filter paths (primary, allpass return, second, its return). */
  mem: Float64Array
}

/** Runs one filter path (`path` 0..3) on x: the high-cut shelf, then the low-cut one. Memories are stored as float. */
function filter(s: TapState, path: number, x: number): number {
  let v = x
  const m = s.mem
  if (s.high.on) {
    const prev = m[path * 2]
    const w = v - prev * s.high.c2
    m[path * 2] = Math.fround(w)
    v = s.high.c1 * prev + w * s.high.c0
  }
  if (s.low.on) {
    const prev = m[path * 2 + 1]
    const w = v - prev * s.low.c2
    m[path * 2 + 1] = Math.fround(w)
    v = w * s.low.c0 + s.low.c1 * prev
  }
  return v
}

/**
 * One tap step from `src` into `dst`, each a buffer and an index. Plain: dst += filtered(feedback * src). Allpass:
 * the value at dst is filtered back out of src first, and the difference is fed forward.
 */
function step(
  s: TapState,
  path: number,
  sb: Float32Array,
  si: number,
  db: Float32Array,
  di: number,
  sign: number,
): void {
  if ((s.bits & 1) === 0) {
    const v = filter(s, path, sign * (s.feedback * sb[si]))
    db[di] = Math.fround(v + db[di])
    return
  }
  const held = db[di]
  const back = filter(s, path, sign * (s.feedback * held))
  const diff = sb[si] - back
  const fwd = filter(s, path + 1, sign * (s.feedback * diff))
  db[di] = Math.fround(fwd + held)
  sb[si] = Math.fround(diff)
}

/**
 * Runs Cool Edit's Multitap Delay on `data` in place and returns it. The taps share one circular delay line per
 * channel, so each tap hears the others. The line is padded with silence past the end and the result is moved back
 * by its length, so nothing is cut off at the start. Mono files run every tap left to left. Audio with no frames or
 * more than two channels is left alone, and so is a tap set whose negative offset would make the line negative.
 */
export function applyMultitapDelay(data: Channels, p: MultitapDelaySettings, sampleRate: number): Channels {
  const n = data[0]?.length ?? 0
  if (n === 0 || data.length > 2) return data
  const taps = p.taps.slice(0, MAX_TAPS)
  let size = 0
  for (const t of taps) {
    const need = 10 - Math.trunc(sampleRate * t.offsetMs * -0.001)
    if (need < 0) return data
    if (need > size) size = need
  }
  const floor = Math.trunc(sampleRate * 600 * 0.001)
  if (floor > size) size = floor
  const states: TapState[] = taps.map((t) => ({
    read: Math.trunc(sampleRate * t.offsetMs * 0.001),
    write: Math.trunc((t.offsetMs - t.delayMs) * sampleRate * 0.001),
    feedback: t.feedback,
    bits: MODE_BITS[t.channels] | (t.allpass ? 1 : 0),
    high: shelf(t.highCutHz, t.highCutBoostDb, sampleRate, false),
    low: shelf(t.lowCutHz, t.lowCutBoostDb, sampleRate, true),
    mem: new Float64Array(8),
  }))
  const wrap = (i: number) => (i >>> 0) % size
  const stereo = data.length === 2
  const left = data[0]
  const right = stereo ? data[1] : left
  const lb = new Float32Array(size)
  const rb = new Float32Array(size)
  const mid = new Float32Array(2)
  let pos = 0
  for (let k = 0; k < n + size; k++) {
    lb[pos] = p.dryGain * (k < n ? left[k] : 0)
    if (stereo) rb[pos] = (k < n ? right[k] : 0) * p.dryGain
    for (const s of states) {
      const r = wrap(pos - s.read + size)
      const w = wrap(pos - s.write + size)
      if (!stereo) {
        step(s, 0, lb, r, lb, w, 1)
        continue
      }
      const bits = s.bits
      if (bits & 0x80) {
        const swap = (bits & 0x1000) === 0 && (bits & 0x2000) !== 0
        step(s, 0, lb, r, swap ? rb : lb, w, 1)
        step(s, 2, rb, r, swap ? lb : rb, w, 1)
      } else if (bits & 0x20 && bits & 0x800) {
        mid[0] = (rb[r] + lb[r]) * 0.5
        const sideRead = (lb[r] - rb[r]) * 0.5
        const midWrite = (lb[w] + rb[w]) * 0.5
        mid[1] = (lb[w] - rb[w]) * 0.5
        step(s, 0, mid, 0, mid, 1, 1)
        lb[r] = sideRead + mid[0]
        rb[r] = mid[0] - sideRead
        lb[w] = mid[1] + midWrite
        rb[w] = midWrite - mid[1]
      } else {
        step(s, 0, bits & 4 ? rb : lb, r, bits & 0x200 ? rb : lb, w, 1)
      }
    }
    pos = (pos + 1) % size
    if (k >= size) {
      left[k - size] = lb[pos]
      if (stereo) right[k - size] = rb[pos]
    }
  }
  return data
}

/**
 * Cool Edit's factory Multitap Delay presets: name, a version, the tap count, the dry gain, the unused gain, then 10
 * taps of offset ms, delay ms, feedback, flags, low-cut Hz and dB, high-cut Hz and dB. The flags are the old form:
 * 1 allpass, 2 left, 4 right, 6 both.
 */
export const MULTITAP_DELAY_FACTORY_PRESETS: readonly string[] = [
  'Simple Echo,3,1,1,1,214.3,214.3,0.3851,6,20,0,500,0,254.7,139.8,0.2609,7,20,0,1000,0,248.5,46.7,0.1739,7,20,0,500,-4,177.1,49.7,0.2981,3,20,0,2000,0,183.3,47.7,0.2981,5,20,0,2000,0,93.2,79.1,0.2609,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Fancy Reverb,3,6,1,1,338.5,338.5,0.6957,6,20,0,1000,-7,158.5,139.8,0.2112,7,20,0,1000,0,80.8,46.7,0.1739,7,20,0,500,-4,146,49.7,0.2981,3,20,0,2000,0,149.1,47.7,0.2981,5,20,0,2000,0,313.7,79.1,0.2236,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Interesting Effect,3,5,1,1,214.3,214.3,0.5466,6,30,0,800,-1,111.9,7.5,0.2112,5,600,0,1000,-5,115,28,0.1118,3,600,0,2400,-4,116,30.7,0.1242,5,600,0,2400,-4,102.6,7.9,0.1491,3,600,0,1000,-5,93.2,79.1,0.2609,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Ultimate Feedback,3,4,1,1,214.3,214.3,0.4596,6,20,0,1000,-2,83.2,65.3,0.2236,4,600,0,2400,0,80.8,65.5,0.2236,2,600,0,2400,0,71.5,3.4,0.5714,7,600,0,2100,-10,183.3,47.7,0.2981,5,20,0,2000,0,93.2,79.1,0.2609,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Separate Bass/Treble Echo,3,3,1,1,152.2,32,0.7826,3,2000,-16,200,0,152.2,31.1,0.7826,5,2000,-26,200,0,186.4,180.2,0.6211,6,2000,0,1200,-14,177.1,49.7,0.2981,3,20,0,2000,0,183.3,47.7,0.2981,5,20,0,2000,0,93.2,79.1,0.2609,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Premonition,3,5,1,1,150,150,0.5466,6,30,0,800,-1,267.4,200,0.2112,5,600,0,1000,-5,10,10,0.1118,5,8000,0,2400,-4,116,30.7,0.1242,5,600,0,2400,-4,260.9,10,0.2,5,10,-6,200,6,93.2,79.1,0.2609,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Mirror Taps,3,6,1,1,180,120,0.2,7,30,0,800,-1,76.2,60,0.4,5,600,0,1000,-5,34.9,18,0.2,3,600,0,2400,-4,166.3,18,0.3,7,600,0,2400,-4,120,120,0.4,7,600,0,1000,-5,165.3,60,0.1,7,30,6,800,6,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Rich Double Tap,3,2,1,1,214.3,214.3,0.3851,6,20,0,500,0,338.5,226.8,0,6,80,-6,500,0,248.5,46.7,0.1739,7,20,0,500,-4,177.1,49.7,0.2981,3,20,0,2000,0,183.3,47.7,0.2981,5,20,0,2000,0,93.2,79.1,0.2609,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Gymnasium,3,4,1,1,211.2,208.1,0.2,3,30,0,800,-1,161.6,87,0.3,3,600,0,2400,-4,120,120,0.4,3,600,0,1000,-5,127.4,99.5,0.0621,3,30,3,10000,-6,165.3,99.5,0.0621,3,30,6,800,6,165.3,60,0.1,7,30,6,800,6,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
  'Millennia,3,5,1,1,254.7,254.7,0.6957,6,20,0,1000,-7,158.5,139.8,0.2112,7,20,0,1000,0,80.8,46.7,0.1739,7,20,0,500,-4,149.1,47.7,0.2981,5,20,0,2000,0,242.3,79.1,0.2236,7,20,0,1000,-4,313.7,79.1,0.2236,7,20,0,1000,-4,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0',
]

/** The old flag form in preset strings: bit 1 allpass, then 2 left only, 4 right only, 6 both channels. */
function oldChannels(flags: number): MultitapChannels {
  const both = flags & 6
  return both === 6 ? 'stereo' : both === 4 ? 'right' : 'left'
}

/** Reads a Cool Edit Multitap Delay preset string. */
export function parseMultitapDelayPreset(text: string): { name: string; params: MultitapDelaySettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 5 + MAX_TAPS * 8)
    throw new Error('Bad Multitap Delay preset: not a Cool Edit preset string.')
  const v = tokens.slice(1).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Multitap Delay preset: every field must be a number.')
    return x
  })
  const count = v[1]
  if (!Number.isInteger(count) || count < 0 || count > MAX_TAPS) {
    throw new Error('Bad Multitap Delay preset: the tap count must be 0 to 10.')
  }
  const taps: MultitapTap[] = []
  for (let i = 0; i < count; i++) {
    const f = v.slice(4 + i * 8, 12 + i * 8)
    taps.push({
      offsetMs: f[0],
      delayMs: f[1],
      feedback: f[2],
      allpass: (f[3] & 1) !== 0,
      channels: oldChannels(f[3]),
      lowCutHz: f[4],
      lowCutBoostDb: f[5],
      highCutHz: f[6],
      highCutBoostDb: f[7],
    })
  }
  return { name, params: { dryGain: v[2], unused: v[3], taps } }
}

/** Cool Edit's default settings, which are the Separate Bass/Treble Echo preset. */
export const multitapDelayDefaults: MultitapDelaySettings = parseMultitapDelayPreset(
  MULTITAP_DELAY_FACTORY_PRESETS[4],
).params
