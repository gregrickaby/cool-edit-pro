import type { Channels } from '../audio.ts'
import type { Convolver } from './fft-filter.ts'

/** Full Reverb's settings, in the dialog's units. */
export interface FullReverbSettings {
  /** Total Length, the reverb tail. */
  totalLengthMs: number
  /** Attack Time, the tail's fade-in. */
  attackTimeMs: number
  /** Diffusion, 0..1000: how fast the echoes build up. High values give a smooth tail. */
  diffusion: number
  /** Perception, 0..200: how irregular the room sounds. */
  perception: number
  /** Room Size for the early reflections. */
  roomSizeM3: number
  /** Dimension, the room's width over its depth. Clamped to 0.001..1000. */
  dimension: number
  /** Left/Right Location: where the source stands across the room. */
  leftRightPercent: number
  /** High Pass Cutoff on the early reflections. */
  highPassHz: number
  lowShelfHz: number
  lowShelfDb: number
  midBandHz: number
  midBandDb: number
  midBandQ: number
  highShelfHz: number
  highShelfDb: number
  /** The time the coloration EQ takes to sweep from flat to its gains. */
  colorationMs: number
  /** Original Signal (dry). */
  dryPercent: number
  /** Early Reflections. */
  earlyPercent: number
  /** Reverb (wet). */
  wetPercent: number
  /** Include Direct: the dry signal arrives with the direct path's delay. */
  includeDirect: boolean
  /** Combine Source Left and Right: stereo runs one mono source. */
  combine: boolean
}

/** The settings Cool Edit starts with: Medium Concert Hall (open), with Combine on. */
export const fullReverbDefaults: FullReverbSettings = {
  totalLengthMs: 2636,
  attackTimeMs: 106,
  diffusion: 823,
  perception: 16,
  roomSizeM3: 8879.6,
  dimension: 0.736,
  leftRightPercent: -3.4,
  highPassHz: 50,
  lowShelfHz: 52.22,
  lowShelfDb: -15.71,
  midBandHz: 3394.6,
  midBandDb: -4.29,
  midBandQ: 1,
  highShelfHz: 16950,
  highShelfDb: -23.57,
  colorationMs: 200,
  dryPercent: 73.1,
  earlyPercent: 27.8,
  wetPercent: 31.5,
  includeDirect: true,
  combine: true,
}

/** The impulses for the convolver, interleaved: 1 for mono, 2 for stereo with Combine, else 4. */
export interface FullReverbImpulses {
  count: number
  interleaved: Float32Array
}

const FT = 3.280839895
const MIC_Z = 6.510214840197056
const SOURCE_Z = 3.5390069743952925
const f32 = Math.fround

type Point = [number, number]

/** Cool Edit's 21-bit generator. Its state starts at the tick count mod 412123. */
function generator(seed: number): () => number {
  let s = seed % 412123
  return () => {
    s = (s * 524309 + 1) % 2097152
    return s / 2097152
  }
}

interface Room {
  widthFt: number
  depthFt: number
  heightFt: number
  micL: Point
  micR: Point
  srcL: Point
  srcR: Point
}

/** The room from its volume and width over depth, with the sources and mics placed by Left/Right. In feet. */
/** The room's sides in meters, from its volume in m³ and its width over depth (clamped to 0.001..1000). */
export function fullReverbRoom(volume: number, dimension: number): { width: number; depth: number; height: number } {
  const ratio = Math.min(Math.max(dimension, 0.001), 1000)
  const height = (volume ** 0.333 - 3.1) * 0.6395348837209303 + 2.5
  const depth = Math.sqrt(volume / ratio / height)
  return { width: depth * ratio, depth, height }
}

function room(p: FullReverbSettings, count: number): Room {
  const lr = p.leftRightPercent
  const { width: w, depth: d, height: h } = fullReverbRoom(p.roomSizeM3, p.dimension)
  const xs = w / 2 - w * lr * 0.001
  const sy = 0.8240453182666667 * d
  let srcL: Point = [xs, sy]
  let srcR: Point = [xs, sy]
  if (count >= 2) {
    srcL = [xs - 0.167, sy]
    srcR = [xs + 0.167, sy]
  }
  let micL: Point = [(lr * 0.0042 + 0.5) * w, 0.22 * d]
  let micR = micL
  if (count >= 4) {
    const v = lr / 100
    micL = [((v - 0.23) * 0.26 + 0.5) * w, 0.28 * d]
    micR = [((v + 0.23) * 0.26 + 0.5) * w, 0.28 * d]
  }
  const ft = (q: Point): Point => [q[0] * FT, q[1] * FT]
  return {
    widthFt: w * FT,
    depthFt: d * FT,
    heightFt: h * FT,
    micL: ft(micL),
    micR: ft(micR),
    srcL: ft(srcL),
    srcR: ft(srcR),
  }
}

interface Image {
  index: number
  amp: number
  direct: boolean
}

const mirror = (n: number, size: number, at: number) => (n % 2 ? (n + 1) * size - at : n * size + at)

/** The mirror images of the source, each with its delay after the direct path and its level. */
function images(mic: Point, src: Point, n: number[], direct: number, r: Room, sampleRate: number): Image[] {
  const out: Image[] = []
  const from = n.map((v) => -Math.floor(v / 2))
  for (let i = from[0]; i < from[0] + n[0]; i++) {
    const x = mirror(i, r.widthFt, src[0])
    for (let j = from[1]; j < from[1] + n[1]; j++) {
      const y = mirror(j, r.depthFt, src[1])
      for (let k = from[2]; k < from[2] + n[2]; k++) {
        if (i === 0 && j === 0 && k === -1) continue
        const z = mirror(k, r.heightFt, SOURCE_Z)
        const dist = Math.sqrt((z - MIC_Z) ** 2 + (y - mic[1]) ** 2 + (x - mic[0]) ** 2)
        let a = 1
        if (k < 0) for (let u = 0; u > k; u--) a *= u % 2 ? 0.85 : 0.75
        else for (let u = 1; u <= k; u++) a *= u % 2 ? 0.85 : 0.75
        const jitter = (((17 * i + 41 * k + j + 29) * 1933) % 59) * 0.01694915254237288
        const order = Math.abs(i) + Math.abs(j) + Math.abs(k)
        const rp = (jitter + jitter - 1) * order * 0.020833333333333332 + dist
        const amp = a / (rp * rp)
        const t = Math.max((rp - direct) * sampleRate * 0.0008849557522123894, 0)
        out.push({
          index: Math.trunc(t),
          amp: f32((i + j + k) % 2 ? -amp : amp),
          direct: i === 0 && j === 0 && k === 0,
        })
      }
    }
  }
  return out
}

type Section = [number, number, number, number, number]

/** A 10th-order Butterworth high-pass by the bilinear transform, as five second-order sections. */
function butterworthHighPass(fn: number): Section[] {
  const k = Math.tan(Math.PI * fn)
  const out: Section[] = []
  for (let s = 1; s <= 5; s++) {
    const q = 1 / (2 * Math.sin(((2 * s - 1) * Math.PI) / 20))
    const a0 = 1 + k / q + k * k
    const b0 = 1 / a0
    out.push([b0, -2 * b0, b0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0])
  }
  return out
}

/** Runs the sections on one channel of an interleaved buffer, rounding to float32 after each step as Cool Edit does. */
function runSections(buf: Float64Array, ch: number, stride: number, frames: number, sections: Section[]): void {
  for (const [b0, b1, b2, a1, a2] of sections) {
    let x1 = 0
    let x2 = 0
    let y1 = 0
    let y2 = 0
    for (let n = 0; n < frames; n++) {
      const at = ch + n * stride
      const x = buf[at]
      let y = f32(x * b0)
      y = f32(b1 * x1 + y - a1 * y1)
      y = f32(b2 * x2 + y - a2 * y2)
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      buf[at] = y
    }
  }
}

const odd = (v: number) => Math.min(Math.trunc(v / 2) * 2 + 1, 400)
const span = (m: Point, q: Point) => Math.sqrt((m[0] - q[0]) ** 2 + (m[1] - q[1]) ** 2 + 8.828076181802272)

/** Adds one channel's early reflections, normalized to the loudest image, then high-passes them. Returns the direct path's delay. */
function earlyReflections(
  p: FullReverbSettings,
  buf: Float64Array,
  count: number,
  frames: number,
  sampleRate: number,
  ch: number,
  r: Room,
): number {
  const wd = r.widthFt / r.depthFt
  const wh = (r.widthFt / r.heightFt) * 0.40640625
  const n0 = Math.trunc(Math.exp(Math.log(3333.333333333333 / wd / wh) / 3) + 2)
  const n = [n0, n0 * wd, n0 * wh].map((v) => Math.min(Math.max(odd(Math.trunc(v)), 4), 100))
  const pairs: [Point, Point][] = [
    [r.micL, r.srcL],
    [r.micL, r.srcR],
    [r.micR, r.srcL],
    [r.micR, r.srcR],
  ]
  const direct = Math.min(...pairs.slice(0, count).map(([m, q]) => span(m, q)))
  const list = images(pairs[ch][0], pairs[ch][1], n, direct, r, sampleRate)
  let max = f32(1e-9)
  for (const im of list) max = Math.max(max, Math.abs(im.amp))
  let delay = 0
  for (const im of list) {
    if (im.direct) delay = im.index
    else if (im.index < frames) {
      const at = im.index * count + ch
      buf[at] = f32(im.amp / max + buf[at])
    }
  }
  runSections(buf, ch, count, frames, butterworthHighPass(p.highPassHz / sampleRate))
  return delay
}

interface Eq {
  low: Section
  high: [number, number, number]
  mid: Section | null
}

/** A shelf or band's linear gain and the bandwidth factor from its half-gain point. */
function shelfParts(db: number): [number, number] {
  const b = 10 ** (db / 20)
  const half = db > 6 ? db - 3 : db > -6 ? db / 2 : db + 3
  const c = 10 ** (half / 20)
  return [b, Math.sqrt((c * c - 1) / (b * b - c * c))]
}

/** The coloration EQ's coefficients for the gains (low, mid, high) in dB. A band at 0 dB passes. */
function eqCoefficients(fs: number, p: FullReverbSettings, gains: number[]): Eq {
  let low: Section = [1, 0, 0, 0, 0]
  if (gains[0] !== 0) {
    const [b, s] = shelfParts(gains[0])
    const f = Math.min(p.lowShelfHz, 0.47 * fs)
    const fc = Math.min(10 / Math.max(50 / f, 1e-4), fs / 2)
    const w = ((gains[0] > 0 ? 13 : 0) * 2 * Math.PI) / fs
    const k = s * Math.tan(((fc * 2 * Math.PI) / fs) * 0.5)
    const d = k + 1
    const c = (-2 * Math.cos(w)) / d
    low = [(k * b + 1) / d, c, (1 - k * b) / d, c, (1 - k) / d]
  }
  let high: [number, number, number] = [1, 0, 0]
  if (gains[2] !== 0) {
    const [b, s] = shelfParts(gains[2])
    const f = Math.min(p.highShelfHz, 0.49 * fs)
    const k = s / Math.tan((f * Math.PI) / fs)
    const d = k + 1
    high = [(k * b + 1) / d, (1 - k * b) / d, (1 - k) / d]
  }
  let mid: Section | null = null
  if (gains[1] !== 0) {
    const [b, s] = shelfParts(gains[1])
    const f = Math.min(p.midBandHz, 0.48 * fs)
    const bw = Math.min(f / Math.max(p.midBandQ, 1e-4), fs / 2)
    const w = (f * 2 * Math.PI) / fs
    const k = s * Math.tan((bw * Math.PI) / fs)
    const d = k + 1
    const c = (-2 * Math.cos(w)) / d
    mid = [(k * b + 1) / d, c, (1 - k * b) / d, c, (1 - k) / d]
  }
  return { low, high, mid }
}

/** |c0 + c1 z⁻¹ + c2 z⁻²| on the unit circle at angle `w`. */
function polyMagnitude(c: readonly number[], w: number): number {
  let re = 0
  let im = 0
  for (let i = 0; i < c.length; i++) {
    re += c[i] * Math.cos(i * w)
    im -= c[i] * Math.sin(i * w)
  }
  return Math.hypot(re, im)
}

/** The coloration EQ's response in dB at `hz` once its gains are reached: the low shelf, high shelf and mid band. */
export function colorationDb(p: FullReverbSettings, sampleRate: number, hz: number): number {
  const eq = eqCoefficients(sampleRate, p, [p.lowShelfDb, p.midBandDb, p.highShelfDb])
  const w = (2 * Math.PI * hz) / sampleRate
  const mag = (b: readonly number[], a: readonly number[]) => polyMagnitude(b, w) / polyMagnitude(a, w)
  const [b0, b1, b2, a1, a2] = eq.low
  let gain = mag([b0, b1, b2], [1, a1, a2]) * mag([eq.high[0], eq.high[1]], [1, eq.high[2]])
  if (eq.mid) {
    const [m0, m1, m2, ma1, ma2] = eq.mid
    gain *= mag([m0, m1, m2], [1, ma1, ma2])
  }
  return 20 * Math.log10(gain)
}

/**
 * The coloration EQ on one channel. A pass starts at every multiple of the coloration time: it resets the filters,
 * sweeps the gains up from 0 dB over that time, then holds them to the end of the buffer. So each sample is filtered
 * once more for every coloration time before it. A time of 0 hangs Cool Edit; here it sweeps the whole buffer once.
 */
function coloration(p: FullReverbSettings, buf: Float64Array, count: number, frames: number, fs: number, ch: number) {
  let step = Math.trunc(p.colorationMs * fs * 0.001)
  if (step <= 0) step = frames
  const gains = [p.lowShelfDb, p.midBandDb, p.highShelfDb]
  const final = eqCoefficients(fs, p, gains)
  for (let start = 0; start < frames; start += step) {
    const acc = [0, 0, 0]
    let lw1 = 0
    let lw2 = 0
    let hw1 = 0
    let mw1 = 0
    let mw2 = 0
    for (let i = start; i < frames; i++) {
      let eq = final
      if (i - start < step) {
        for (let q = 0; q < 3; q++) acc[q] += gains[q] / step
        eq = eqCoefficients(fs, p, acc)
      }
      const at = i * count + ch
      const [b0, b1, b2, a1, a2] = eq.low
      let w = buf[at] - a1 * lw1 - a2 * lw2
      let y = lw2 * b2 + lw1 * b1 + w * b0
      lw2 = lw1
      lw1 = w
      const [hb0, hb1, ha1] = eq.high
      w = y - ha1 * hw1
      y = hw1 * hb1 + w * hb0
      hw1 = w
      if (eq.mid) {
        const [m0, m1, m2, ma1, ma2] = eq.mid
        w = y - ma1 * mw1 - ma2 * mw2
        y = mw2 * m2 + mw1 * m1 + w * m0
        mw2 = mw1
        mw1 = w
      }
      buf[at] = f32(y)
    }
  }
}

/** Adds one channel's tail: random hits spread in time and level, decaying, then the attack's fade-in. */
function tail(
  p: FullReverbSettings,
  buf: Float64Array,
  count: number,
  frames: number,
  n: number,
  m: number,
  attack: number,
  ch: number,
  random: () => number,
): void {
  const hits = Math.trunc(0.6 * m)
  const pp = 4.5 - 0.0033 * p.diffusion
  const y = 10 ** ((pp - 2.24) * 0.3)
  const e = f32(2 ** (0.035 * p.perception))
  const x = 10 ** pp
  const il = 1 / Math.log(x + 1)
  const decay = (-2.6 * m) / n
  const rise = f32(Math.exp(Math.log(65536) / attack))
  let sum = 0
  for (let i = 0; i < 100; i++) sum += (i * 0.01) ** e
  const g0 = (2 * y) / sum / (e / 12 + 1) / Math.sqrt(0.6)
  let r = random()
  for (const sign of [1, -1]) {
    for (let h = 0; h < hits; h++) {
      const amp = r ** e * g0
      r = random()
      const u = Math.log(r * x + 1) * il
      const at = Math.trunc((frames - 2) * u) * count + ch
      buf[at] = f32(buf[at] + sign * ((1 - u + 0.2) ** 2.5 * 10 ** (u * decay) * amp))
    }
  }
  let g = 2 ** -16
  for (let i = 0; i < frames; i++) {
    g *= rise
    const at = i * count + ch
    buf[at] = f32(buf[at] * g)
    if (g >= 1) break
  }
}

/**
 * The last frame the tail reaches. Cool Edit scans from a quarter in, in blocks of 1000, for a sample above 2^-20,
 * and keeps 1000 frames past the block that holds the last one. After a hit its pointer stops one sample short of
 * the block's end while its count skips the whole block, so each hit moves the later blocks back by one.
 */
function tailEnd(buf: Float64Array, count: number, frames: number, ch: number): number {
  let last = 0
  let pos = Math.trunc(frames / 4)
  let left = frames - pos
  while (left > 0) {
    const n = Math.min(1000, left)
    for (let q = 0; q < n; q++) {
      if (buf[pos * count + ch] > 9.536743e-7) {
        pos += n - 1 - q
        left -= n - q
        last = frames - left + 1000
        break
      }
      pos++
      left--
    }
  }
  return Math.min(last, frames)
}

/** Builds Full Reverb's impulses for the channel count. The seed stands for a timer value. */
export function buildFullReverbImpulses(
  p: FullReverbSettings,
  sampleRate: number,
  seed: number,
  channels: number,
): FullReverbImpulses {
  const count = channels === 1 ? 1 : p.combine ? 2 : 4
  const attack = Math.max(10, Math.trunc((sampleRate * p.attackTimeMs) / 1000))
  const n = Math.trunc((sampleRate * p.totalLengthMs) / 1000)
  const frames = Math.trunc(1.45 * n)
  const m = Math.trunc(1.2 * n)
  const tb = new Float64Array(frames * count)
  const eb = new Float64Array(frames * count)
  const random = generator(seed)
  const r = room(p, count)
  const delays: number[] = []
  for (let ch = 0; ch < count; ch++) {
    tail(p, tb, count, frames, n, m, attack, ch, random)
    delays.push(earlyReflections(p, eb, count, frames, sampleRate, ch, r))
  }
  for (let ch = 0; ch < count; ch++) {
    coloration(p, tb, count, frames, sampleRate, ch)
    coloration(p, eb, count, frames, sampleRate, ch)
  }
  let length = 0
  for (let ch = 0; ch < count; ch++) length = Math.max(length, tailEnd(tb, count, frames, ch))
  const fadeFrom = Math.trunc((19 * length) / 20)
  const fade = f32(1 / (length - fadeFrom))
  for (let ch = 0; ch < count; ch++) {
    let g = 1
    for (let i = fadeFrom; i < length; i++) {
      const at = i * count + ch
      tb[at] = f32(tb[at] * g)
      g -= fade
    }
  }
  const er = f32(f32(p.earlyPercent) * f32(0.005))
  const wet = f32(f32(p.wetPercent) * f32(0.01))
  const imp = new Float32Array(length * count)
  for (let i = 0; i < imp.length; i++) imp[i] = er * eb[i] + wet * tb[i]
  for (let ch = 0; ch < count; ch++) {
    let prev = 0
    for (let i = 0; i < length; i++) {
      const at = i * count + ch
      const w = imp[at] + prev * 0.99820796566444
      imp[at] = w * 0.99910754994081 - prev * 0.99910041572362
      prev = w
    }
  }
  const dry = p.dryPercent * 0.01
  if (p.includeDirect) {
    for (let ch = 0; ch < count; ch++) {
      const at = delays[ch] * count + ch
      imp[at] = (1 - Math.min(delays[ch] * 0.016666666666666666, 0.7)) * p.dryPercent * 0.01 + imp[at]
    }
  } else if (count !== 2) {
    imp[0] = dry
    if (count === 4) imp[3] = dry
  }
  return { count, interleaved: imp }
}

/** One impulse out of the interleaved buffer. */
function impulse(imp: FullReverbImpulses, k: number): Float32Array {
  const out = new Float32Array(imp.interleaved.length / imp.count)
  for (let i = 0; i < out.length; i++) out[i] = imp.interleaved[i * imp.count + k]
  return out
}

/**
 * Runs Full Reverb on a copy of the channels. Mono uses the one impulse. With Combine, the mean of left and right
 * runs through both impulses, and without Include Direct each channel's own dry signal is added back. Without
 * Combine, each source runs through its impulse to each mic. Nothing rings past the selection.
 */
export async function applyFullReverb(
  data: Channels,
  p: FullReverbSettings,
  sampleRate: number,
  seed: number,
  convolve: Convolver,
): Promise<Float32Array[]> {
  const imp = buildFullReverbImpulses(p, sampleRate, seed, data.length)
  const h = Array.from({ length: imp.count }, (_, k) => impulse(imp, k))
  if (data.length === 1) return [await convolve(data[0], h[0], 0)]
  const [l, r] = data
  if (imp.count === 2) {
    const mono = l.map((v, i) => (v + r[i]) * 0.5)
    const out = await Promise.all([convolve(mono, h[0], 0), convolve(mono, h[1], 0)])
    if (p.includeDirect) return out
    const dry = p.dryPercent * 0.01
    return out.map((o, ch) => o.map((v, i) => v + dry * data[ch][i]))
  }
  const [ll, lr, rl, rr] = await Promise.all([
    convolve(l, h[0], 0),
    convolve(l, h[1], 0),
    convolve(r, h[2], 0),
    convolve(r, h[3], 0),
  ])
  return [ll.map((v, i) => v + rl[i]), lr.map((v, i) => v + rr[i])]
}

/**
 * Cool Edit's factory Full Reverb presets: name, a version, then Total Length, Attack Time, Diffusion, dry, wet,
 * Perception, the low, mid and high Hz, their dB, a 1 with no control, the mid Q, a 0.4 with no control, early
 * reflections, Room Size, Dimension, Left/Right, Include Direct, the coloration ms and High Pass Cutoff.
 */
export const FULL_REVERB_FACTORY_PRESETS: readonly string[] = [
  'Football Referee,3,2509,185.6,136,34.3,131.5,100,37.308,1652.1,5919.6,-27.86,3.32,-16.43,1,3,0.4,42.6,250000,1.227,-14.8,1,500,20',
  'Luke-Warm Room,3,1415,57,22,85.3,55.6,880,26.673,2312.4,3066.7,-12.86,-6.43,-12.14,1,6,0.4,66.7,1375.1,1.557,13.6,1,500,80',
  'Small Club,3,1250,72,63,73.1,46.3,833,52.22,45,6750.1,-17.14,6.93,-23.57,1,4,0.4,27.8,2720.9,0.688,9.1,1,500,70',
  'Theatre (crisp),3,1928,77,16,73.1,25.9,823,102.24,7672.2,9691.6,-17.14,7.86,-15,1,2,0.4,25,3415.5,1.269,-3.4,1,500,50',
  'Large Auditorium,3,4283,154.1,45,73.1,16.7,876,66.357,1652.1,15358,-15.71,-5.71,-25,1,3,0.4,39.8,52351,1.227,-2.6,1,500,40',
  'Empty Living Room,3,585,22,72,90,86.1,670,37.308,89,6426,-30,7.86,-2.86,1,4,0.4,63,89.741,1.227,-5.7,1,500,100',
  'MediumVocalPlate,3,1200,100,11,100.5,30,750,974.86,522.6,21337,-30,17.21,-12.14,1,0.5,0.4,9.3,10,0.07,6.8,1,80,100',
  'In the Shower,3,535,15,51,85.2,108.3,555,60.284,157,6426,-30,9,2.86,1,4,0.4,64.8,28.782,0.385,13.6,1,500,20',
  'Bottom of the Barrel,3,98,6,27,80.6,113.9,928,279.96,900,6426,-30,9,2.86,1,4,0.4,70.4,1,0.149,-12.5,1,500,20',
  'Gymnasium,3,2438,111,89,69.4,62,612,69.643,40,2871.6,-14.29,15,-12.14,1,2,0.4,78.7,8107.2,0.399,13.6,1,500,20',
  'Grand Canyon,3,4712,720,173,75.9,118.5,158,60.284,664.08,6426,-26.43,1.43,-14.29,1,1,0.4,25.9,52351,0.815,-5.7,1,500,20',
  'Who Is That?,3,2023,750,167,72.2,200,354,129.91,1500,6426,-29.29,12.14,-25,1,2.5,0.4,12,335.66,1.784,15.9,1,500,20',
  'Medium Concert Hall (crisp),3,2636,106,16,73.1,19.4,823,52.22,5226.4,9691.6,-21.43,4.29,-15,1,2,0.4,25,8879.6,0.736,-3.4,1,500,50',
  'Medium Concert Hall (warm),3,2636,106,16,73.1,31.5,823,52.22,9756.1,9691.6,-17.14,-7.86,-20.71,1,3,0.4,27.8,8879.6,0.736,-3.4,1,500,50',
  'Martian Echo,3,1908,157.9,193,100,118.5,187,19100,2001.7,8500,-18.57,20,4.29,1,1.2,0.4,0,6458.3,1.5,-20,0,230,20',
  'Church,3,2452,75,8,63,88.9,967,35.572,9295.7,16950,-18.57,11.55,-25.71,1,1.5,0.4,71.8,2484.2,0.385,10.2,1,150,35',
  'Gymnasium 2,3,2438,111,89,69.4,62,612,69.643,73.041,3735.6,-14.29,8.57,-13.57,1,1,0.4,78.7,8107.2,0.399,13.6,1,400,20',
  'In the Shower 2,3,535,15,51,85.2,108.3,555,123.87,157,6426,-30,19.29,2.86,1,3,0.4,64.8,28.782,0.385,13.6,1,150,180',
  'Football Referee 2,3,2938,150.2,123,31.5,147.2,100,37.308,1908.6,5919.6,-27.86,4.29,-16.43,1,1.5,0.4,64.8,250000,1.227,-14.8,1,300,20',
  'Medium Concert Hall (open),3,2636,106,16,73.1,31.5,823,52.22,3394.6,16950,-15.71,-4.29,-23.57,1,1,0.4,27.8,8879.6,0.736,-3.4,1,200,50',
  'LargePlate,3,2000,57.4,11,100.5,30,900,974.86,522.6,21337,-30,17.21,-12.14,1,0.5,0.4,9.3,10,0.07,6.8,1,80,100',
  'Great Hall,3,3511,133,45,57.4,98.1,766,209.92,633.19,20647,1.43,-1,-29.29,1,0.7,0.4,87,16786,0.6818,4.5,1,150,40',
  'VioliHarpsiHornHall,3,2636,106,16,70,35,823,52.22,5226.4,9691.6,-21.43,4.29,-15,1,2,0.4,25,8879.6,0.736,-3.4,0,500,50',
  'SmallDryRoom,3,585,22,72,100,50,670,37.308,124.952,5063.47,-30,3.61446,-5.06024,1,4,0.4,10,89.741,1.227,-5.7,1,500,100',
  'Rich Chamber,3,3000,133,45,90,50,766,210.606,1782.35,16196.9,-4.19277,1.01205,-27.6145,1,0.7,0.4,40,16786,0.6818,4.5,1,150,40',
  'StereoPlate,3,1107,57.4,11,100,50,871,974.86,522.6,21337,-30,17.21,-12.14,1,0.5,0.4,15.5,10,0.07,6.8,1,80,100',
  'FurnishedLivingRoom ,3,585,22,72,90,52,965,37.308,89,5701.35,-30,7.86,-25.012,1,4,0.4,42.6,89.741,1.227,-5.7,1,500,100',
]

/** Reads a Cool Edit Full Reverb preset string. Combine is not saved, so it is on. */
export function parseFullReverbPreset(text: string): { name: string; params: FullReverbSettings } {
  const tokens = text.split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 24) throw new Error('Bad Full Reverb preset: not a Cool Edit preset string.')
  const v = tokens.slice(2).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Full Reverb preset: every field must be a number.')
    return x
  })
  return {
    name,
    params: {
      totalLengthMs: v[0],
      attackTimeMs: v[1],
      perception: v[2],
      dryPercent: v[3],
      wetPercent: v[4],
      diffusion: v[5],
      lowShelfHz: v[6],
      midBandHz: v[7],
      highShelfHz: v[8],
      lowShelfDb: v[9],
      midBandDb: v[10],
      highShelfDb: v[11],
      midBandQ: v[13],
      earlyPercent: v[15],
      roomSizeM3: v[16],
      dimension: v[17],
      leftRightPercent: v[18],
      includeDirect: Math.trunc(v[19]) !== 0,
      colorationMs: Math.trunc(v[20]),
      highPassHz: v[21],
      combine: true,
    },
  }
}
