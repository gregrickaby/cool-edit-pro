import type { Channels } from '../audio.ts'
import type { Convolver } from './fft-filter.ts'

/** Reverb's settings, in the dialog's units. */
export interface ReverbSettings {
  /** Total Reverb Length. The impulse runs 1.68 times this. */
  totalLengthMs: number
  /** Attack Time, the tail's fade-in from -96 dB. At least 10 frames. */
  attackTimeMs: number
  /** High Frequency Absorption Time: a longer time keeps more highs. */
  hfAbsorptionMs: number
  /** Perception, 0 (Smooth) to 200 (Echoey): the size of the table the echoes are read from. */
  perception: number
  /** Original Signal (dry). */
  dryPercent: number
  /** Reverb (wet). */
  wetPercent: number
  /** Combine Source Left and Right: stereo runs one mono source. Not saved in presets. */
  combine: boolean
}

/** The settings Cool Edit loads: Tight and Close, with Combine on. */
export const reverbDefaults: ReverbSettings = {
  totalLengthMs: 700,
  attackTimeMs: 10,
  hfAbsorptionMs: 1812,
  perception: 20,
  dryPercent: 100,
  wetPercent: 35,
  combine: true,
}

const f32 = Math.fround
const ONE_SEVENTH = f32(1 / 7)
const ONE_FIFTH = f32(0.2)
const ONE_THIRD = f32(1 / 3)
const TEN_THOUSANDTH = f32(1e-4)
const TAP_SCALE = 1.8310546875e-8
const HP_POLE = -0.99820796566444
const HP_IN = 0.99910754994081
const HP_PREV = 0.99910041572362

/** The classic 15-bit rand() LCG (214013, 2531011), returning bits 16..30. */
class Lcg15Random {
  private s: number
  constructor(seed: number) {
    this.s = seed >>> 0
  }
  next(): number {
    this.s = (Math.imul(this.s, 214013) + 2531011) >>> 0
    return (this.s >>> 16) & 0x7fff
  }
}

/** x ** y the way Cool Edit gets it: 2 to the power of y log2 x. 0 for a base of 0. */
function pow(x: number, y: number): number {
  if (x === 0) return 0
  const e = y * Math.log2(x)
  const i = Math.round(e)
  return 2 ** (e - i) * 2 ** i
}

const sign = (v: number) => (v < 0 ? -1 : v > 0 ? 1 : 0)

/** One read head that wanders around the table in random steps. */
interface Walker {
  width: number
  counter: number
  pos: number
}

/** Moves a read head: its step width drifts on the bits of a 4-bit counter, then it steps within that width. */
function walk(w: Walker, n: number, rand: Lcg15Random): void {
  const bits = (w.counter + 1) & 0xf
  w.counter = bits
  for (const b of [1, 2, 4, 8]) if (bits & b) w.width += (rand.next() % 3) - 1
  const s = (w.width << 16) >> 16
  if (s < 2 || s > 64) w.width = (rand.next() % 50) + 2
  const width = (w.width << 16) >> 16
  w.pos = ((rand.next() % width) - Math.trunc(width / 2) + w.pos + 2 + n) % n
}

/** The impulses Reverb builds, interleaved, and how many there are. */
export interface ReverbImpulses {
  /** 1 for mono, 2 for stereo with Combine, else 4: left to left, left to right, right to left, right to right. */
  count: number
  /** Interleaved over `count`: 1.68 times the reverb length in frames. */
  interleaved: Float64Array
}

/** Builds Reverb's impulses for the channel count. The seed stands for a timer value. */
export function buildReverbImpulses(
  p: ReverbSettings,
  sampleRate: number,
  seed: number,
  channels: number,
): ReverbImpulses {
  const attack = Math.max(10, Math.trunc(sampleRate * p.attackTimeMs * 0.001))
  const length = Math.trunc(sampleRate * p.totalLengthMs * 0.001)
  const size = Math.trunc(p.perception * 75 + 500)
  const spread = Math.min(45000, Math.trunc((size / pow(length * 4e-5, 10 / 11)) * 1.3))
  const frames = Math.trunc(length * 1.68)
  const count = channels === 1 ? 1 : p.combine ? 2 : 4
  const ir = new Float64Array(frames * count)
  const table = new Float32Array(size)
  const rand = new Lcg15Random((seed << 16) >> 16)
  const rise = pow(2, (Math.log(65536) / attack) * Math.LOG2E)
  const q4 = Math.trunc(spread / 4)
  const q2 = Math.trunc(spread / 2)
  const gain = (q: number) => (rand.next() % q) + (10000 - q)
  for (let k = 0; k < count; k++) {
    for (let i = 0; i < size; i++) {
      const frac = f32((rand.next() % 10000) * TEN_THOUSANDTH)
      const v = f32((rand.next() % 32000) + frac)
      table[i] = rand.next() & 1 ? -v : v
    }
    const b: Walker = { width: 0, counter: 0, pos: rand.next() % size }
    const c: Walker = { width: 0, counter: 0, pos: rand.next() % size }
    const a: Walker = { width: 0, counter: rand.next() & 0x1f, pos: 0 }
    b.counter = rand.next() & 0x1f
    c.counter = rand.next() & 0x1f
    a.width = (rand.next() % 26) + 6
    b.width = (rand.next() % 26) + 6
    c.width = (rand.next() % 26) + 6
    let env = 1 / 65536
    for (let i = 0; i < frames; i++) {
      walk(a, size, rand)
      walk(b, size, rand)
      walk(c, size, rand)
      const passes = Math.trunc((rand.next() % 1000) * 0.001 + 0.85)
      for (let n = 0; n < passes; n++) smooth(table, rand, gain, q4, q2, spread)
      const t = i / frames
      const early = Math.min(1, t * 1.0833333333333335)
      const late = Math.min(1, t * 0.16666666666666669)
      env = Math.min(1, rise * env)
      const fa = table[a.pos]
      const fb = table[b.pos]
      const fc = table[c.pos]
      const tc = sign(fc) * pow(Math.abs(fc * (1 / 32768)), 1) * late
      const tb = sign(fb) * pow(Math.abs(fb * (1 / 32768)), 1.3) * early + tc
      const ta = sign(fa) * pow(Math.abs(fa * (1 / 32768)), 1.8) + tb
      ir[i * count + k] = ta * 32768 * env * p.wetPercent * TAP_SCALE
    }
    absorb(ir, count, k, frames, sampleRate * p.hfAbsorptionMs * 0.001)
    highPass(ir, count, k, frames)
    fadeOut(ir, count, k, frames)
  }
  if (frames > 0 && (channels === 1 || !p.combine)) {
    ir[0] = p.dryPercent * 0.01
    if (count === 4) ir[3] = p.dryPercent * 0.01
  }
  return { count, interleaved: ir }
}

/** Blurs the table around a random spot with five weighted updates, each scaled by a random gain near 1. */
function smooth(
  t: Float32Array,
  rand: Lcg15Random,
  gain: (q: number) => number,
  q4: number,
  q2: number,
  q1: number,
): void {
  const n = t.length
  const i = rand.next() % n
  const ip1 = (i + 1) % n
  const im1 = (n - 1 + i) % n
  const ip2 = (i + 2) % n
  const im2 = (n - 2 + i) % n
  t[im2] = f32((t[im2] * 5 + t[(n - 3 + i) % n] + t[im1]) * ONE_SEVENTH * gain(q4) * TEN_THOUSANDTH)
  t[im1] = f32((t[im1] * 3 + t[i] + t[im2]) * ONE_FIFTH * gain(q2) * TEN_THOUSANDTH)
  t[i] = f32((t[im1] + t[ip1] + t[i]) * ONE_THIRD * gain(q1) * TEN_THOUSANDTH)
  t[ip1] = f32((t[ip1] * 3 + t[ip2] + t[i]) * ONE_FIFTH * gain(q2) * TEN_THOUSANDTH)
  t[ip2] = f32((t[ip2] * 5 + t[(i + 3) % n] + t[ip1]) * ONE_SEVENTH * gain(q4) * TEN_THOUSANDTH)
}

/** High-frequency absorption: a one-pole low-pass whose weight on the last input grows along the tail. */
function absorb(ir: Float64Array, count: number, k: number, frames: number, hfFrames: number): void {
  let acc = 0
  let prev = 0
  for (let i = 0; i < frames - 1; i++) {
    const at = i * count + k
    const x = ir[at]
    acc = frames / hfFrames + acc
    ir[at] = (acc * prev + frames * x) / (frames + acc)
    prev = x
  }
}

/** A DC-blocking high-pass. */
function highPass(ir: Float64Array, count: number, k: number, frames: number): void {
  let s = 0
  for (let i = 0; i < frames; i++) {
    const at = i * count + k
    const w = ir[at] - s * HP_POLE
    ir[at] = w * HP_IN - s * HP_PREV
    s = w
  }
}

/** A linear fade to silence over the last eighteenth. */
function fadeOut(ir: Float64Array, count: number, k: number, frames: number): void {
  const start = Math.trunc((frames * 17) / 18)
  const step = 1 / (frames - start)
  let v = 1
  for (let i = start; i < frames; i++) {
    ir[i * count + k] *= v
    v -= step
  }
}

/** One impulse out of the interleaved buffer, as float32 for the convolver. */
function impulse(imp: ReverbImpulses, k: number): Float32Array {
  const out = new Float32Array(imp.interleaved.length / imp.count)
  for (let i = 0; i < out.length; i++) out[i] = imp.interleaved[i * imp.count + k]
  return out
}

/**
 * Runs Reverb and returns new channels. Mono, and stereo without Combine, carry the dry signal in the impulse. With
 * Combine, the mean of left and right feeds both impulses and the dry signal is added to each channel after.
 */
export async function applyReverb(
  data: Channels,
  p: ReverbSettings,
  sampleRate: number,
  seed: number,
  convolve: Convolver,
): Promise<Float32Array[]> {
  const imp = buildReverbImpulses(p, sampleRate, seed, data.length)
  const h = Array.from({ length: imp.count }, (_, k) => impulse(imp, k))
  if (data.length === 1) return [await convolve(data[0], h[0], 0)]
  const [l, r] = data
  if (imp.count === 2) {
    const mono = l.map((v, i) => (v + r[i]) * 0.5)
    const wet = await Promise.all([convolve(mono, h[0], 0), convolve(mono, h[1], 0)])
    const dry = f32(p.dryPercent * 0.01)
    return wet.map((ch, c) => ch.map((v, i) => dry * data[c][i] + v))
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
 * Cool Edit's factory Reverb presets: name, a version, then total length (ms), attack (ms), perception, dry %, wet %,
 * and high-frequency absorption (ms). Combine is not saved.
 */
export const REVERB_FACTORY_PRESETS: readonly string[] = [
  'Medium Auditorium,3,1290,52,9,95,137,721',
  'Large Empty Hall,3,2048,71,20,59,184,2000',
  'Large Occupied Hall,3,2048,119,8,74,153,389',
  'Medium Empty Room,3,2048,119,10,74,153,389',
  'Warm Room,3,589,43,2,74,181,872',
  'Shower,3,626,18,45,42,179,2000',
  'Concert Hall Light,3,1726,238,25,100,83,626',
  'Last Row Seats,3,1972,119,85,0,197,503',
  'Vocal - Natural Reverb,3,2500,180,25,100,15,1000',
  'Vocal - Nice Presence,3,1000,60,120,100,10,2500',
  'Dark Hall,3,1017,238,0,100,83,626',
  'Slow Attack Verb,3,2000,250,30,100,80,2842',
  'Tight and Close,3,700,10,20,100,35,1812',
  'DarkDrumPlate,3,2082,10,118,100,22,148',
  'DirtyPlate,3,1807,10,200,100,15,10',
]

/** Reads a Cool Edit Reverb preset string. Combine is not saved, so it comes back on. */
export function parseReverbPreset(text: string): { name: string; params: ReverbSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 8) throw new Error('Bad Reverb preset: not a Cool Edit preset string.')
  const v = tokens.slice(2).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Reverb preset: every field must be a number.')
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
      hfAbsorptionMs: v[5],
      combine: true,
    },
  }
}
