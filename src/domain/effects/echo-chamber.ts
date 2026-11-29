import type { Channels } from '../audio.ts'
import type { Convolver } from './fft-filter.ts'

/** A point in the room, in feet: x from the left wall, y from the back wall, z above the floor. */
export type RoomPoint = readonly [number, number, number]

/** How much of the sound each surface sends back. 1 reflects everything. */
export interface EchoChamberDamping {
  left: number
  right: number
  front: number
  back: number
  ceiling: number
  floor: number
}

/**
 * Settings of Echo Chamber: a box-shaped room, two sources and two microphones in it. The room's echoes are built as
 * an impulse response and applied by convolution.
 */
export interface EchoChamberSettings {
  /** Level of the room sound. 1 is 100 %. */
  intensity: number
  /** Roughly how many reflections to model. */
  echoes: number
  widthFt: number
  lengthFt: number
  heightFt: number
  sourceLeftFt: RoomPoint
  sourceRightFt: RoomPoint
  micLeftFt: RoomPoint
  micRightFt: RoomPoint
  damping: EchoChamberDamping
  /** Mixes left and right into one source, placed at the left source. */
  mixLeftRight: boolean
  /** Reflections lose their highs above this frequency, in Hz. */
  dampingFrequencyHz: number
}

/** Cool Edit's defaults (they equal its Ambient Metal Room preset). */
export const echoChamberDefaults: EchoChamberSettings = {
  intensity: 0.4,
  echoes: 15000,
  widthFt: 50,
  lengthFt: 50,
  heightFt: 10,
  sourceLeftFt: [22, 5, 6],
  sourceRightFt: [25, 5, 5.5],
  micLeftFt: [5, 30, 2],
  micRightFt: [45, 40, 3],
  damping: { left: 1, right: 1, front: 1, back: 1, ceiling: 0.5, floor: 0.2 },
  mixLeftRight: false,
  dampingFrequencyHz: 11000,
}

/** The classic 15-bit rand() LCG (214013, 2531011). A fresh process starts at 1. */
class Lcg15Random {
  private state: number

  constructor(seed: number) {
    this.state = seed >>> 0
  }

  next(): number {
    this.state = (Math.imul(this.state, 214013) + 2531011) >>> 0
    return (this.state >>> 16) & 0x7fff
  }
}

const MIN_VALUE = 0.01
const SPEED = 1 / 1130
const JITTER = 1 / 48
const MAX_SECONDS = 6
const SHELF_TAPS = 1000
const HP_POLE = -0.98725868807986
const HP_GAIN = 0.99362934403993

/** Image counts per axis, from a cube root of the echoes over the damping and the room's shape. */
function imageCounts(echoes: number, w: number, l: number, h: number, d: EchoChamberDamping): number[] {
  const ax = d.right * d.right * d.left * d.left
  const ay = (w / l) * d.front * d.front * d.back * d.back
  const az = (w / h) * d.ceiling * d.ceiling * d.floor * d.floor
  const n0 = (Math.trunc(Math.exp(Math.log(echoes / ax / ay / az) / 3) + 2) << 16) >> 16
  let ns = [ax, ay, az].map((a) => {
    const v = Math.trunc(n0 * a)
    const odd = Math.min(Math.trunc(v / 2) * 2 + 1, 400)
    const s = (odd << 16) >> 16
    return s < 5 ? 5 : Math.min(s, 100)
  })
  while (ns[0] * ns[1] * ns[2] > 1000000) ns = ns.map((v) => Math.max(v - 2, 3))
  return ns
}

const clampPos = (v: number, hi: number) => {
  const m = Math.min(v, hi)
  return m < MIN_VALUE ? MIN_VALUE : m
}

const dist = (a: RoomPoint, b: RoomPoint) => {
  const dz = a[2] - b[2]
  const dy = a[1] - b[1]
  const dx = a[0] - b[0]
  return Math.sqrt(dz * dz + dy * dy + dx * dx)
}

interface Image {
  index: number
  amp: number
  loss: number
}

/** The mic's mirror images, each with its delay, level and loss in dB. Draws one random number per image. */
function images(
  src: RoomPoint,
  mic: RoomPoint,
  dims: RoomPoint,
  ns: number[],
  d: EchoChamberDamping,
  amp0: number,
  direct: number,
  rate: number,
  random: Lcg15Random,
): Image[] {
  const walls = [
    [d.left, d.right],
    [d.back, d.front],
    [d.floor, d.ceiling],
  ]
  const out: Image[] = []
  let loss = 0
  const lo = ns.map((n) => -Math.trunc(n / 2))
  const p = [0, 0, 0]
  const idx = [0, 0, 0]
  for (idx[0] = lo[0]; idx[0] <= lo[0] + ns[0] - 1; idx[0]++) {
    for (idx[1] = lo[1]; idx[1] <= lo[1] + ns[1] - 1; idx[1]++) {
      for (idx[2] = lo[2]; idx[2] <= lo[2] + ns[2] - 1; idx[2]++) {
        for (let a = 0; a < 3; a++) {
          const n = idx[a]
          p[a] = n % 2 === 0 ? n * dims[a] + mic[a] : (n + 1) * dims[a] - mic[a]
        }
        const dz = p[2] - src[2]
        const dx = p[0] - src[0]
        const dy = p[1] - src[1]
        const r = Math.sqrt(dz * dz + dx * dx + dy * dy)
        let amp = direct * amp0
        let order = 0
        for (let a = 0; a < 3; a++) {
          const n = idx[a]
          order += Math.abs(n)
          if (n < 0) {
            for (let u = 0; u > n; u--) {
              const dv = u % 2 === 0 ? walls[a][0] : walls[a][1]
              amp = dv * amp
              loss = loss - Math.log(dv) * 20
            }
          } else {
            for (let u = 1; u <= n; u++) {
              const dv = u % 2 === 0 ? walls[a][0] : walls[a][1]
              amp = dv * amp
              loss = loss - Math.log(dv) * 20
            }
          }
        }
        const j = random.next() % 10000
        const t = ((j * 0.0002 - 1) * order * JITTER + r - direct) * rate * SPEED
        if (t < rate * MAX_SECONDS) {
          out.push({ index: Math.trunc(t), amp: amp / r, loss })
          loss = 0
        }
      }
    }
  }
  for (const im of out) im.loss = Math.trunc(im.index / 1200) + im.loss
  return out
}

/** Adds one image: a single tap, or a 1000-tap first-order high shelf when it has lost 0.2 dB or more. */
function addImage(ir: Float64Array, stride: number, ch: number, im: Image, tn: number): void {
  if (im.index < 0) return
  if (im.loss < 0.2) {
    ir[im.index * stride + ch] += im.amp
    return
  }
  if (im.loss >= 140) return
  const lv = -im.loss
  const g = lv > -6 ? lv * 0.5 : lv + 3
  const a = 1
  const b = 10 ** (lv * 0.05) * a
  const c2 = 10 ** (g * 0.05) * a * (10 ** (g * 0.05) * a)
  const k = Math.sqrt((c2 - a * a) / (b * b - c2)) / tn
  const dd = k + 1
  const pole = (1 - k) / dd
  const ga = (k * b + a) / dd
  const gb = (a - k * b) / dd
  let s = 0
  let x = im.amp
  for (let n = 0; n < SHELF_TAPS; n++) {
    const w = x - pole * s
    const at = (im.index + n) * stride + ch
    ir[at] = gb * s + ga * w + ir[at]
    s = w
    x = 0
  }
}

/** The impulses Echo Chamber builds, interleaved, and how many there are. */
export interface EchoChamberImpulses {
  /** 1 for mono, 2 for stereo with Mix Left/Right, else 4: left source to left mic, to right mic, then the right source. */
  count: number
  /** Interleaved over `count`, exactly as long as Cool Edit hands its convolver. */
  interleaved: Float64Array
}

/**
 * Builds the room's impulse responses as Cool Edit does, for a selection of `frames` frames with `channels` channels.
 * The random jitter comes from the classic rand() LCG started at `seed`, drawn once per mirror image in Cool Edit's order.
 * The length follows the original: when the selection is shorter than the room's impulse, it is cut to `frames` times
 * `count` frames (Cool Edit compares frames with frames but multiplies by the impulse count); otherwise it is the
 * impulse's full length. The output never reaches past the selection, so the extra frames change nothing.
 */
export function buildEchoChamberImpulses(
  p: EchoChamberSettings,
  sampleRate: number,
  seed: number,
  channels: number,
  frames: number,
): EchoChamberImpulses {
  let fc = Math.min(p.dampingFrequencyHz, sampleRate * 0.5)
  if (fc < 20) fc = 20
  const d: EchoChamberDamping = {
    left: Math.max(p.damping.left, MIN_VALUE),
    right: Math.max(p.damping.right, MIN_VALUE),
    front: Math.max(p.damping.front, MIN_VALUE),
    back: Math.max(p.damping.back, MIN_VALUE),
    ceiling: Math.max(p.damping.ceiling, MIN_VALUE),
    floor: Math.max(p.damping.floor, MIN_VALUE),
  }
  const dim = (v: number) => (v >= 10000 ? 10000 : v >= MIN_VALUE ? v : MIN_VALUE)
  const dims: RoomPoint = [dim(p.widthFt), dim(p.lengthFt), dim(p.heightFt)]
  const place = (q: RoomPoint): RoomPoint => {
    return [clampPos(q[0], dims[0] * 2), clampPos(q[1], dims[1] * 2), clampPos(q[2], dims[2] * 2)]
  }
  const sl = place(p.sourceLeftFt)
  const sr = place(p.sourceRightFt)
  const ml = place(p.micLeftFt)
  const mr = place(p.micRightFt)
  const ns = imageCounts(p.echoes <= 4 ? 4 : p.echoes, dims[0], dims[1], dims[2], d)
  const pairs: [RoomPoint, RoomPoint][] = [[sl, ml]]
  if (channels === 2) {
    pairs.push([sl, mr])
    if (!p.mixLeftRight) pairs.push([sr, ml], [sr, mr])
  }
  const direct = Math.min(...pairs.map(([s, m]) => dist(s, m)))
  const random = new Lcg15Random(seed)
  const lists = pairs.map(([s, m]) => images(s, m, dims, ns, d, p.intensity, direct, sampleRate, random))
  let maxIndex = 0
  for (const list of lists) for (const im of list) maxIndex = Math.max(maxIndex, im.index)
  const count = pairs.length
  const ir = new Float64Array((maxIndex + 0x1000) * count)
  const tn = Math.tan(((fc * 6.283185307179586) / sampleRate) * 0.5)
  lists.forEach((list, ch) => list.forEach((im) => addImage(ir, count, ch, im, tn)))
  for (let ch = 0; ch < count; ch++) {
    let prev = 0
    for (let n = 0; n < maxIndex; n++) {
      const at = n * count + ch
      const w = ir[at] - prev * HP_POLE
      ir[at] = w * HP_GAIN - prev * HP_GAIN
      prev = w
    }
  }
  const length = frames < Math.trunc(maxIndex / count) ? frames * count : maxIndex
  return { count, interleaved: ir.slice(0, length * count) }
}

const sum = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i])

/** One impulse out of the interleaved buffer, as float32 for the convolver. */
function impulse(imp: EchoChamberImpulses, k: number): Float32Array {
  const n = Math.ceil((imp.interleaved.length - k) / imp.count)
  const out = new Float32Array(Math.max(n, 0))
  for (let i = 0; i < out.length; i++) out[i] = imp.interleaved[i * imp.count + k]
  return out
}

/**
 * Runs Echo Chamber on a copy of the channels. Mono uses the one impulse. Stereo sums each source through its impulse
 * to each mic; with Mix Left/Right, the mean of left and right feeds the left source. Nothing rings past the selection.
 */
export async function applyEchoChamber(
  data: Channels,
  p: EchoChamberSettings,
  sampleRate: number,
  seed: number,
  convolve: Convolver,
): Promise<Float32Array[]> {
  const frames = data[0]?.length ?? 0
  const imp = buildEchoChamberImpulses(p, sampleRate, seed, data.length, frames)
  const h = Array.from({ length: imp.count }, (_, k) => impulse(imp, k))
  if (data.length === 1) return [await convolve(data[0], h[0], 0)]
  const [l, r] = data
  if (imp.count === 2) {
    const mono = l.map((v, i) => (v + r[i]) * 0.5)
    return Promise.all([convolve(mono, h[0], 0), convolve(mono, h[1], 0)])
  }
  const [ll, lr, rl, rr] = await Promise.all([
    convolve(l, h[0], 0),
    convolve(l, h[1], 0),
    convolve(r, h[2], 0),
    convolve(r, h[3], 0),
  ])
  return [sum(ll, rl), sum(lr, rr)]
}

/**
 * Cool Edit's factory Echo Chamber presets: name, a version, intensity (a fraction), echoes, width, length, height, the
 * left and right source and mic positions (x, y, z each), the six dampings (left, right, front, back, ceiling, floor),
 * and optionally the damping frequency.
 */
export const ECHO_CHAMBER_FACTORY_PRESETS: readonly string[] = [
  'Empty Parking Garage,3,0.08,55000,1100,400,15,200,100,4,200,150,4,500,240,5,500,245,5,0.99,0.99,0.99,0.99,0.99,0.99',
  'Long Hallway,3,0.04,15000,8,240,9,2,5,4,6,5,4,4.1,230,5,6.1,230,5,0.99,0.99,0.99,0.1,0.99,0.8',
  'Expand Small Room,3,0.07,15000,100,60,9,45,20,4,55,20,4,20,50,5,80,50,5,0.99,0.99,0.99,0.99,0.99,0.8',
  'Basement,3,0.03,30000,400,1500,30,4,5,5,6,5,5,4,800,5,6,800,5,1,1,1,1,1,1',
  'Hollow Out,3,0.5,4000,380,250,25,50,60,3,70,60,3,40,70,5,70,70,5,0.9,0.9,0.9,0.9,0.99,0.7',
  'Water Closet,3,0.1,5000,8,8,8,0.5,0.5,1,1,1,1.5,7,6.5,7,7.5,7,7.5,1,1,1,1,1,1',
  'Wooden Coffin,3,0.4,3000,4,8,3,1,1,1,3,1,1,1,7.5,2,3,7.5,2,0.3,0.4,0.3,0.2,0.5,0.2',
  'Ambient Metal Room,3,0.3,15000,50,50,10,22,5,6,25,5,5.5,5,30,2,45,40,3,1,1,1,1,0.5,0.2,11000',
]

/** Reads a Cool Edit Echo Chamber preset string. Without the damping frequency it is 7000 Hz. Mix is not saved. */
export function parseEchoChamberPreset(text: string): { name: string; params: EchoChamberSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || ![25, 26].includes(tokens.length)) {
    throw new Error('Bad Echo Chamber preset: not a Cool Edit preset string.')
  }
  const v = tokens.slice(2).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Echo Chamber preset: every field must be a number.')
    return x
  })
  const pt = (i: number): RoomPoint => [v[i], v[i + 1], v[i + 2]]
  return {
    name,
    params: {
      intensity: v[0],
      echoes: Math.trunc(v[1]),
      widthFt: v[2],
      lengthFt: v[3],
      heightFt: v[4],
      sourceLeftFt: pt(5),
      sourceRightFt: pt(8),
      micLeftFt: pt(11),
      micRightFt: pt(14),
      damping: { left: v[17], right: v[18], front: v[19], back: v[20], ceiling: v[21], floor: v[22] },
      mixLeftRight: false,
      dampingFrequencyHz: v[23] ?? 7000,
    },
  }
}
