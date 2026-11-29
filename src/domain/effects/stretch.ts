import type { Channels } from '../audio.ts'
import { hostFft } from '../fft.ts'

export type StretchMode = 'time' | 'pitch' | 'resample'
export type StretchPrecision = 'low' | 'medium' | 'high'

/**
 * Cool Edit's Stretch. A ratio is the new length over the old one (1.5 makes the audio half as long again), as
 * the Ratio box shows it divided by 100. With Gliding off, the final ratio is ignored and the initial ratio holds
 * over the whole selection. The overlap is a fraction (0.34 for 34 %). `autoDefaults` is the "Choose appropriate
 * defaults" box: the dialog fills the splicing frequency and the overlap from the ratio, and the audio doesn't read it.
 */
export interface StretchSettings {
  initialRatio: number
  finalRatio: number
  gliding: boolean
  mode: StretchMode
  precision: StretchPrecision
  spliceHz: number
  overlap: number
  autoDefaults: boolean
}

export const stretchDefaults: StretchSettings = {
  initialRatio: 2.2,
  finalRatio: 2.2,
  gliding: false,
  mode: 'time',
  precision: 'high',
  spliceHz: 52,
  overlap: 0.34,
  autoDefaults: false,
}

/** The ratio range of the settings block. The dialog's slider runs from 10 % to 400 %. */
export const STRETCH_RATIO_MIN = 0.02
export const STRETCH_RATIO_MAX = 50
export const STRETCH_SPLICE_HZ_MIN = 5
/** The splicing frequency's top in the app. Cool Edit's dialog has none. */
export const STRETCH_SPLICE_HZ_MAX = 1000

const clampRatio = (r: number) =>
  r < STRETCH_RATIO_MIN ? STRETCH_RATIO_MIN : r > STRETCH_RATIO_MAX ? STRETCH_RATIO_MAX : r

/**
 * The settings as the dialog's OK leaves them: both ratios held to 0.02..50, the final ratio set to the initial
 * one when Gliding is off, the splicing frequency raised to 5 Hz, and the overlap held to 0..50. The overlap's top
 * is 50 as a fraction, not 50 %, as in Cool Edit.
 */
export function clampStretch(p: StretchSettings): StretchSettings {
  const initialRatio = clampRatio(p.initialRatio)
  return {
    ...p,
    initialRatio,
    finalRatio: p.gliding ? clampRatio(p.finalRatio) : initialRatio,
    spliceHz: p.spliceHz < STRETCH_SPLICE_HZ_MIN ? STRETCH_SPLICE_HZ_MIN : p.spliceHz,
    overlap: p.overlap < 0 ? 0 : p.overlap > 50 ? 50 : p.overlap,
  }
}

const PHASES = 4000

/** Taps of the windowed-sinc interpolator per precision. Low uses a 4-point cubic. */
const TAPS: Record<StretchPrecision, number> = { low: 0, medium: 32, high: 64 }

const tables = new Map<number, Float32Array>()

/** The interpolator's 4000 phases of `n` taps: a sinc under a raised-cosine window, as float32. */
function sincTable(n: number): Float32Array {
  const cached = tables.get(n)
  if (cached) return cached
  const t = new Float32Array(PHASES * n)
  const h = (n - 1) >> 1
  for (let j = 0; j < PHASES; j++) {
    const q = j / PHASES
    for (let i = 0; i < n; i++) {
      const x = i - q
      const w = 2 * h - x
      const arg = ((x - h) / h) * (n - 1) * (Math.PI / 2)
      const sinc = arg === 0 ? 1 : Math.sin(arg) / arg
      t[j * n + i] = (0.5001 - Math.cos((w / h) * Math.PI) * 0.4999) * sinc
    }
  }
  tables.set(n, t)
  return t
}

/** Reads one channel at a fractional frame, with silence outside it. */
type Reader = (k: number, frac: number) => number

function cubicReader(x: Float32Array): Reader {
  const n = x.length
  const at = (i: number) => (i >= 0 && i < n ? x[i] : 0)
  return (k, t) => {
    const x0 = at(k)
    const x1 = at(k + 1)
    const a = (x1 - at(k - 1)) * 0.5
    const b = (at(k + 2) - x0) * 0.5
    const c3 = (x0 - x1) * 2 + b + a
    const t2 = t * t
    const c2 = (x1 - x0) * 3 - 2 * a - b
    return x0 + (c3 * (t2 * t) + c2 * t2 + a * t)
  }
}

function sincReader(x: Float32Array, taps: number): Reader {
  const n = x.length
  const table = sincTable(taps)
  const at = (i: number) => (i >= 0 && i < n ? x[i] : 0)
  return (k, t) => {
    const u = t * PHASES
    let p = Math.trunc(u)
    const fr = u - p
    let base = k
    if (p >= PHASES) {
      p -= PHASES
      base += 1
    }
    const p2 = (p + 1) % PHASES
    const first = base + 1 - (taps >> 1)
    const second = first + (p2 === 0 ? 1 : 0)
    let a = 0
    let b = 0
    for (let i = 0; i < taps; i++) {
      a += at(first + i) * table[p * taps + i]
      b += at(second + i) * table[p2 * taps + i]
    }
    return a * (1 - fr) + fr * b
  }
}

function reader(x: Float32Array, taps: number): Reader {
  return taps === 0 ? cubicReader(x) : sincReader(x, taps)
}

/** The new length of `frames` frames, from the mean of the two ratios, each read back through its inverse. */
function resampledLength(frames: number, invInitial: number, invFinal: number): number {
  return Math.trunc(((1 / invFinal + 1 / invInitial) * frames + 1) * 0.5)
}

/**
 * Resample: reads the input at a step of one over the ratio, which glides linearly with the input position from
 * the initial to the final ratio. `start` is the selection's first frame in the file; it only changes rounding.
 */
function resample(data: Channels, p: StretchSettings, start: number, taps = TAPS[p.precision]): Float32Array[] {
  const frames = data[0].length
  const invInitial = clampRatio(1 / p.initialRatio)
  const invFinal = clampRatio(1 / p.finalRatio)
  const length = resampledLength(frames, invInitial, invFinal)
  return resampleFrames(data, invInitial, invFinal, frames, start, length, taps)
}

/**
 * The resampler's step: one over the ratio, gliding linearly with the input position from `invInitial` to
 * `invFinal` over `span` frames. `start` is the absolute frame the first read sits on.
 */
function stepper(invInitial: number, invFinal: number, span: number, start: number): (pos: number) => number {
  const slope = (1 / invFinal - 1 / invInitial) / span
  const offset = 1 / invInitial - start * slope
  return (pos) => 1 / (pos * slope + offset)
}

/** `length` frames of `data` read from its first frame on, at the resampler's step. */
function resampleFrames(
  data: Channels,
  invInitial: number,
  invFinal: number,
  span: number,
  start: number,
  length: number,
  taps: number,
): Float32Array[] {
  const step = stepper(invInitial, invFinal, span, start)
  const reads = data.map((ch) => reader(ch, taps))
  const out = data.map(() => new Float32Array(length))
  let pos = start
  for (let j = 0; j < length; j++) {
    const d = step(pos)
    const k = Math.trunc(pos)
    const frac = Math.fround(pos - k)
    for (let c = 0; c < out.length; c++) out[c][j] = reads[c](k - start, frac)
    pos += d
  }
  return out
}

/** Called before Time Stretch reads `count` frames from `from`, so a source made on demand can fill them. */
type Fetch = (from: number, count: number) => void

const noFetch: Fetch = () => {}

/** The classic rand() LCG (214013, 2531011), which picks the offset search's random window. */
function lcg15Rand(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 214013) + 2531011) >>> 0
    return (state >>> 16) & 0x7fff
  }
}

/** Stretch reads and writes 16-bit-scale floats, as Cool Edit's host hands them to it. */
const SCALE = 32768

const f32 = Math.fround

interface SearchState {
  lastOffset: number
  lastDelta: number
  lastMin: number
  lastEnergy: number
  rand: () => number
}

interface ErrResult {
  index: number
  min: number
  max: number
}

/**
 * Scores each offset k in 0..count by how far the grain from frame `lo + k` is from the tail, over `n` frames:
 * the tail's energy plus the grain window's energy minus twice the weighted correlation. The correlation runs
 * through the host FFT in float32. `flag` puts the squared weight on the grain's energy, else on the tail's.
 */
function offsetErrors(
  grain: Float32Array[],
  tail: Float32Array[],
  lo: number,
  count: number,
  n: number,
  w: number,
  flag: boolean,
): ErrResult {
  const ch = grain.length
  const frames = count + n
  let size = 256
  while (size < frames) size *= 2
  const twoW = f32(w + w)
  const w2 = f32(w * w)
  const energy = new Float32Array(frames + 1)
  let acc = 0
  for (let i = 0; i < frames; i++) {
    if (ch === 1) acc += grain[0][lo + i] * grain[0][lo + i]
    else acc += grain[1][lo + i] * grain[1][lo + i] + grain[0][lo + i] * grain[0][lo + i]
    energy[i + 1] = flag ? w2 * acc : acc
  }
  let tailAcc = 0
  for (let i = n - 1; i >= 0; i--) {
    if (ch === 1) tailAcc += tail[0][i] * tail[0][i]
    else {
      tailAcc += tail[1][i] * tail[1][i]
      tailAcc += tail[0][i] * tail[0][i]
    }
  }
  const tailEnergy = flag ? f32(tailAcc) : f32(w2 * tailAcc)
  const corr: Float64Array[] = []
  for (let c = 0; c < ch; c++) {
    const tre = new Float64Array(size)
    const tim = new Float64Array(size)
    const gre = new Float64Array(size)
    const gim = new Float64Array(size)
    for (let i = 0; i < n; i++) tre[i] = tail[c][n - 1 - i]
    for (let i = 0; i < frames; i++) gre[i] = grain[c][lo + i]
    hostFft(tre, tim, 1)
    hostFft(gre, gim, 1)
    for (let i = 0; i < size; i++) {
      const re = f32(tre[i] * gre[i] - tim[i] * gim[i])
      const im = f32(tim[i] * gre[i] + tre[i] * gim[i])
      gre[i] = re
      gim[i] = im
    }
    hostFft(gre, gim, -1)
    corr.push(gre)
  }
  const scale = f32(twoW / size)
  let min = f32(1e18)
  let max = 0
  let index = 0
  for (let k = 0; k < count; k++) {
    const cr = ch === 1 ? corr[0][n - 1 + k] : corr[1][n - 1 + k] + corr[0][n - 1 + k]
    const err = tailEnergy + energy[n + k] - energy[k] - scale * cr
    if (err < min) {
      min = f32(err)
      index = k
    }
    if (err > max) max = f32(err)
  }
  return { index, min, max }
}

/**
 * Finds the grain offset in 0..L that best continues the tail. It first looks within 125 frames of where the
 * last two offsets point, or over a random 200-frame window when the last search found little energy, then over
 * the whole range when the narrow window did worse than the last search.
 */
function searchOffset(
  st: SearchState,
  grain: Float32Array[],
  tail: Float32Array[],
  L: number,
  n: number,
  w: number,
): number {
  let weight = 1
  let flag = true
  if (w !== 1) {
    flag = w < 1
    if (w < 1) {
      const v = Math.pow(1 / w, 2.5) * 1.5
      weight = v > 8.5 ? 8.5 : f32(v)
    } else {
      const v = Math.sqrt(w) * f32(1.7)
      weight = v > 4 ? 4 : f32(v)
    }
  }
  const c = st.lastOffset + st.lastDelta
  let lo = 0
  let hi = L
  if (!(c > L - 125 || c < 125)) {
    lo = c - 125
    hi = c + 125
  }
  let random = false
  if (st.lastEnergy < 20 && L > 250) {
    lo = st.rand() % (L - 210)
    hi = lo + 200
    random = true
  }
  let r = offsetErrors(grain, tail, lo, hi - lo, n, weight, flag)
  let result = r.index + lo
  if (!(random || lo === 0 || hi === L || r.min <= st.lastMin * 1.01)) {
    r = offsetErrors(grain, tail, 0, L, n, weight, flag)
    result = r.index
  }
  st.lastMin = r.min
  st.lastDelta = result - st.lastOffset
  st.lastOffset = result
  st.lastEnergy = Math.sqrt(r.max) * 0.001
  return result
}

/**
 * Time Stretch at medium and high precision: N grains placed evenly along the output, each read from where the
 * ratio curve puts it in the input, shifted by the offset search to line up with the last grain's tail, then
 * crossfaded in. Works on 16-bit-scale samples. Returns null when Cool Edit writes nothing: fewer than two grains,
 * or a grain longer than the accumulator.
 */
function timeStretchGrains(
  x: Float32Array[],
  p: StretchSettings,
  rate: number,
  seed: number,
  len: number,
  blocks: number[],
  fetch: Fetch = noFetch,
): Float32Array[] | null {
  const ch = x.length
  const D = Math.trunc(240000 / (ch * 4)) / 2
  const invA = clampRatio(1 / p.initialRatio)
  const invB = clampRatio(1 / p.finalRatio)
  const sumInv = invB + invA
  const m = sumInv * 0.5
  const ov = p.overlap
  const splice = p.spliceHz
  const slope = (invB - invA) / len
  const outLen = Math.trunc((len * sumInv + 1) * 0.5)
  const N = Math.trunc((outLen * splice) / rate + 0.5)
  if (N < 2) return null
  const medium = p.precision === 'medium'
  let f = 1
  if (medium) {
    if (m > 1) f = 1 + m * 0.24
    else if (m < 1) f = 1 + 0.15 / m
    if (f > 2.1) f = 2.1
  } else {
    if (m > 1) f = 1 + m * 0.44
    else if (m < 1) f = 1 + 0.38 / m
    if (f > 3) f = 3
  }
  const h = Math.trunc((((ov + 1) * outLen) / N) * f * 0.5)
  const G = 2 * h
  const H = Math.trunc(G / 2)
  if (G > D) return null
  const e = Math.trunc(G / f)
  const grainFloor = H >= 6000 ? H : 6000
  let S: number
  if (grainFloor >= e) S = e > 7000 ? 7000 : e
  else if (H >= 6000) S = H > 7000 ? 7000 : H
  else S = 6000
  if (S < H) S = H
  const inSpan = len > G + (G >>> 1) ? len - H - G : 0
  const outSpan = outLen > G ? outLen - G : 0
  const q = Math.max(Math.trunc((1 - ov) * G), 0)
  const cen = (G + 1) * 0.5
  const wf = medium ? 1 : f32(m)
  const st: SearchState = { lastOffset: 0, lastDelta: 0, lastMin: 0, lastEnergy: 0, rand: lcg15Rand(seed) }
  const out = x.map(() => new Float32Array(outLen))
  const acc = x.map(() => new Float32Array(D))
  const tail = x.map(() => new Float32Array(D))
  let written = 0
  const flush = (k: number) => {
    for (let c = 0; c < ch; c++) {
      out[c].set(acc[c].subarray(0, k), written)
      acc[c].copyWithin(0, k)
      acc[c].fill(0, D - k)
    }
    written += k
    blocks.push(k)
  }
  const outPosOf = (i: number) => Math.trunc((((i * outLen) / (N - 1)) * outSpan) / outLen + cen)
  for (let i = 0; i < N; i++) {
    const first = i === 0
    const last = i === N - 1
    if (i >= N - 6) S = Math.trunc(S / 2)
    if (S < H) S = H
    const y = (i * len * sumInv * 0.5) / (N - 1)
    let xp: number
    if (slope === 0) xp = y / invA
    else {
      const a = slope * 0.5
      xp = ((Math.sqrt(invA * invA - -y * a * 4) - invA) / a) * 0.5
    }
    const inPos = Math.trunc((inSpan * xp) / len + cen)
    const outPos = outPosOf(i)
    const outNext = outPosOf(i + 1)
    if (H - written + outPos > D) flush(outPos - H - written)
    const gl = G + S + 5
    fetch(Math.max(inPos - H, 0), gl)
    const grain = x.map((src) => {
      const g = new Float32Array(gl)
      const from = inPos - H
      for (let k = 0; k < gl; k++) {
        const j = from + k
        if (j >= 0 && j < src.length) g[k] = src[j]
      }
      return g
    })
    let den = ov !== 0 ? H * ov : -1
    let n = Math.trunc((G - q) / 2)
    const t = outPos - outNext + G
    if (t > 0) {
      den = t
      n = t
    }
    let off = 0
    if (den !== -1) {
      if (!first) {
        off = searchOffset(st, grain, tail, S - 1, n, wf)
        for (let c = 0; c < ch; c++) {
          let g = 0
          for (let k = 0; k < n; k++) {
            grain[c][off + k] = f32(grain[c][off + k] * g)
            g = 1 / den + g
          }
        }
      }
      if (!last) for (let c = 0; c < ch; c++) tail[c].set(grain[c].subarray(off + G - n, off + G))
    }
    const aoff = outPos - H - written
    for (let c = 0; c < ch; c++) {
      for (let j = 0; j < G; j++) acc[c][aoff + j] = acc[c][aoff + j] + grain[c][off + j]
      if (!last) {
        let g = 0
        for (let k = 0; k < n; k++) {
          acc[c][aoff + G - 1 - k] = f32(acc[c][aoff + G - 1 - k] * g)
          g = 1 / den + g
        }
      }
    }
  }
  flush(outLen - written)
  return out
}

/** The 16.16 fixed-point ramp of the low-precision crossfade, from 0 up to 1 or from 1 down, over `o` frames. */
function fixedRamp(o: number, up: boolean): Float64Array {
  const g = new Float64Array(o)
  const step = Math.floor(0x10000 / o)
  const fracStep = Math.floor(((0x10000 % o) * 0x10000) / o)
  let a = up ? 0 : 0x10000
  let fr = 0
  for (let k = 0; k < o; k++) {
    g[k] = a
    fr += fracStep
    a = up ? a + step : a - step
    if (fr > 0xffff) {
      a = up ? a + 1 : a - 1
      fr -= 0x10000
    }
  }
  return g
}

/**
 * Time Stretch at low precision: cuts the input into splices of rate / Hz frames and repeats or drops them to
 * follow the ratio curve, crossfading each splice's first frames into the last one's tail. Returns null for a
 * selection shorter than one splice, where Cool Edit writes no real audio.
 */
function timeStretchLow(
  x: Float32Array[],
  p: StretchSettings,
  rate: number,
  len: number,
  blocks: number[],
  fetch: Fetch = noFetch,
): Float32Array[] | null {
  const ch = x.length
  const invA = clampRatio(1 / p.initialRatio)
  const invB = clampRatio(1 / p.finalRatio)
  const slope = (invB - invA) / len
  let P = Math.trunc(rate / p.spliceHz)
  if (P < 20) P = 20
  let O = Math.trunc(P * p.overlap)
  if (ch * 4 * O > 0x1fffe) O = Math.trunc(0x1fffe / (ch * 4))
  const nS = Math.floor(len / P)
  if (nS === 0) return null
  const outLen = Math.trunc(len * (len * slope * 0.5 + invA) + 0.5)
  const end = len - 1
  const buf = x.map(() => new Float32Array(241000))
  const store = x.map(() => new Float32Array(O))
  const out = x.map(() => new Float32Array(outLen))
  const up = O > 0 ? fixedRamp(O, true) : new Float64Array(0)
  const down = O > 0 ? fixedRamp(O, false) : new Float64Array(0)
  const unit = f32(1 / 65536)
  let written = 0
  let firstRead = true
  for (let j = 0; j < nS; j++) {
    const pos = j * P
    const X = (j + 1) * P
    const target = Math.trunc(X * (X * slope * 0.5 + invA)) - 1
    let reps = 0
    while (Math.min(target, outLen) > written) {
      reps++
      if (reps < 3) {
        const cnt = j === nS - 1 ? end - pos : P + O
        fetch(pos, cnt)
        for (let c = 0; c < ch; c++) {
          const b = buf[c]
          for (let k = 0; k < cnt; k++) {
            const s = pos + k
            b[O + k] = s < x[c].length ? x[c][s] : 0
          }
          if (!firstRead && O !== 0) for (let k = 0; k < O; k++) b[O + k] = f32(up[k] * b[O + k] * unit)
          for (let k = 0; k < O; k++) b[O + k] = b[O + k] + store[c][k]
        }
        firstRead = false
      }
      const w = Math.min(P, outLen - written)
      for (let c = 0; c < ch; c++) out[c].set(buf[c].subarray(O, O + w), written)
      written += w
      blocks.push(w)
      if (reps < 3) {
        for (let c = 0; c < ch; c++) {
          for (let k = 0; k < O; k++) store[c][k] = f32(down[k] * buf[c][O + P + k] * unit)
        }
      }
    }
  }
  if (written !== outLen) {
    for (let c = 0; c < ch; c++) out[c].set(buf[c].subarray(P + O, P + O + outLen - written), written)
    blocks.push(outLen - written)
  }
  return out
}

/** Runs the Time Stretch path on 16-bit-scale channels, the first `len` frames of them being the selection. */
function stretchScaled(
  x: Float32Array[],
  p: StretchSettings,
  rate: number,
  seed: number,
  len: number,
  blocks: number[],
  fetch: Fetch = noFetch,
): Float32Array[] | null {
  return p.precision === 'low'
    ? timeStretchLow(x, p, rate, len, blocks, fetch)
    : timeStretchGrains(x, p, rate, seed, len, blocks, fetch)
}

const toScale = (data: Channels) => data.map((ch) => ch.map((v) => v * SCALE))

function fromScale(out: Float32Array[]): Float32Array[] {
  for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] = ch[i] / SCALE
  return out
}

/**
 * Time Stretch: changes the length and keeps the pitch. A selection too short to splice comes back unchanged.
 * `seed` seeds the rand() of the first offset search.
 */
function timeStretch(data: Channels, p: StretchSettings, rate: number, seed: number): Float32Array[] {
  const out = stretchScaled(toScale(data), p, rate, seed, data[0].length, [])
  return out ? fromScale(out) : data.map((ch) => ch.slice())
}

/**
 * Frames the Time Stretch path may read past the end of its selection: a grain reads its length plus the search
 * range (at most 1.5 times the 30000-frame accumulator), and a low-precision splice reads its overlap (at most
 * 32767 frames).
 */
const PITCH_READ_MARGIN = 50000

/** Frames of history and look-ahead the resampler keeps on each side of its read point, per precision. */
const resamplerReach = (taps: number) => (taps * 3 + 50) & ~1

/**
 * Lowers the pitch (the mean of the two inverse ratios is 1 or less): resamples the selection longer, then time
 * stretches that back to about the old length. Time Stretch reads the resampled stream past its end too, where
 * it goes on into the silence after the selection. Cool Edit makes the stream on demand, as Time Stretch reads
 * it, in runs that end once the read point passes `block` input frames (its first read's size plus 250, or 245
 * for the grain search). The step glides linearly with the output frame, but each run starts its count again
 * from the first frame the read that started it kept, so a gliding stream bends back at every run.
 */
function lowerPitch(
  x: Float32Array[],
  p: StretchSettings,
  rate: number,
  seed: number,
  start: number,
  invA: number,
  invB: number,
  taps: number,
): Float32Array[] | null {
  const len = x[0].length
  const stretched = Math.trunc(len / ((invA + invB) * 0.5) + 0.5)
  const size = stretched + PITCH_READ_MARGIN
  const stream = x.map(() => new Float32Array(size))
  const reads = x.map((ch) => reader(ch, taps))
  const slope = (invB - invA) / stretched
  const extra = p.precision === 'low' ? 250 : 245
  let block = 0
  let made = 0
  let pos = start
  const fetch: Fetch = (from, count) => {
    const end = Math.min(from + count, size)
    if (end <= made) return
    if (block === 0) block = count + extra
    const first = from < made ? from : made
    while (made < end) {
      const limit = Math.trunc(pos) + block
      const offset = first * slope + invA
      for (let j = 0; pos < limit && made < size; j++, made++) {
        const d = j * slope + offset
        const i = Math.trunc(pos)
        const frac = Math.fround(pos - i)
        for (let c = 0; c < x.length; c++) stream[c][made] = reads[c](i - start, frac)
        pos += d
      }
    }
  }
  return stretchScaled(stream, p, rate, seed, stretched, [], fetch)
}

/**
 * Raises the pitch: time stretches the selection longer, then resamples each block Time Stretch writes, as Cool
 * Edit streams it. The resampler holds `reach` frames of history and `reach` of look-ahead. For the last
 * `reach` frames Cool Edit reads the file after the selection over its history and leaves its look-ahead stale
 * from the last block, and this code does the same, with silence after the selection. Here the step glides
 * linearly with the output frame over the selection's length.
 */
function raisePitch(
  x: Float32Array[],
  p: StretchSettings,
  rate: number,
  seed: number,
  start: number,
  invA: number,
  invB: number,
  taps: number,
): Float32Array[] | null {
  const ch = x.length
  const len = x[0].length
  const blocks: number[] = []
  const stretched = stretchScaled(x, p, rate, seed, len, blocks)
  if (!stretched) return null
  const slope = (invB - invA) / len
  const reach = resamplerReach(taps)
  const size = 3 * reach + blocks.reduce((m, n) => (n > m ? n : m), reach) + 64
  const buf = x.map(() => new Float32Array(size))
  const reads = buf.map((b) => reader(b, taps))
  const out: number[][] = x.map(() => [])
  let filling = true
  let held = 0
  let base = 0
  let pos = start
  const run = (count: number) => {
    const end = start + base + count
    while (pos < end) {
      const d = out[0].length * slope + invA
      const k = Math.trunc(pos)
      const frac = Math.fround(pos - k)
      for (let c = 0; c < ch; c++) out[c].push(reads[c](k - start - base + reach, frac))
      pos += d
    }
    for (const b of buf) b.copyWithin(0, count, count + 2 * reach)
    base += count
  }
  const feed = (src: (c: number) => Float32Array, count: number) => {
    if (!filling) {
      for (let c = 0; c < ch; c++) buf[c].set(src(c), 2 * reach)
      run(count)
      return
    }
    for (let c = 0; c < ch; c++) buf[c].set(src(c), reach + held)
    held += count
    if (held < reach) return
    filling = false
    const n = held - reach
    held = 0
    run(n)
  }
  let at = 0
  for (const n of blocks) {
    feed((c) => stretched[c].subarray(at, at + n), n)
    at += n
  }
  for (const b of buf) b.fill(0, 0, reach)
  feed((c) => buf[c].slice(2 * reach, 3 * reach), reach)
  return out.map((o) => Float32Array.from(o))
}

/**
 * Pitch Shift: changes the pitch and keeps about the length, by chaining Time Stretch with the resampler. A
 * selection too short to splice comes back unchanged.
 */
function pitchShift(
  data: Channels,
  p: StretchSettings,
  rate: number,
  seed: number,
  start: number,
  taps = TAPS[p.precision],
): Float32Array[] {
  const invA = clampRatio(1 / p.initialRatio)
  const invB = clampRatio(1 / p.finalRatio)
  const x = toScale(data)
  const out =
    invB + invA <= 2
      ? lowerPitch(x, p, rate, seed, start, invA, invB, taps)
      : raisePitch(x, p, rate, seed, start, invA, invB, taps)
  return out ? fromScale(out) : data.map((ch) => ch.slice())
}

export interface StretchResult {
  channels: Float32Array[]
  frames: number
}

/**
 * Runs Stretch on the selection `data` and returns new channels of the new length; `data` is left alone. Reads
 * outside the selection are silence. `start` is the selection's first frame in the file, which Cool Edit's step
 * math reads. Audio with no frames, or more than two channels, comes back unchanged.
 */
export function applyStretch(
  data: Channels,
  settings: StretchSettings,
  sampleRate: number,
  start = 0,
  seed = 1,
): StretchResult {
  const frames = data[0]?.length ?? 0
  if (frames === 0 || data.length > 2) return { channels: data.map((ch) => ch.slice()), frames }
  const p = clampStretch(settings)
  const channels =
    p.mode === 'time'
      ? timeStretch(data, p, sampleRate, seed)
      : p.mode === 'pitch'
        ? pitchShift(data, p, sampleRate, seed, start)
        : resample(data, p, start)
  return { channels, frames: channels[0].length }
}

/**
 * The length `applyStretch` gives `frames` frames, for the dialog's Length boxes. Time Stretch and Resample read
 * the mean of the two ratios; a pitch shift keeps about the length. A selection too short to splice, which comes back
 * unchanged, isn't caught here.
 */
export function stretchedFrames(frames: number, settings: StretchSettings): number {
  if (!(frames > 0)) return 0
  const p = clampStretch(settings)
  const invA = clampRatio(1 / p.initialRatio)
  const invB = clampRatio(1 / p.finalRatio)
  if (p.mode === 'pitch') return frames
  if (p.mode === 'resample') return resampledLength(frames, invA, invB)
  return Math.trunc((frames * (invA + invB) + 1) * 0.5)
}

/**
 * Resample with the interpolator's tap count set by Cool Edit's tap code (taps / 16) instead of the precision,
 * as Music sets it: code 5 is 80 taps, which the Stretch dialog never picks. Code 0 is the 4-point cubic.
 * Gliding, clamping and the length follow `settings` as in `applyStretch`.
 */
export function resampleTapCode(data: Channels, settings: StretchSettings, tapCode: number, start = 0): Float32Array[] {
  if ((data[0]?.length ?? 0) === 0 || data.length > 2) return data.map((ch) => ch.slice())
  return resample(data, clampStretch(settings), start, Math.trunc(tapCode) * 16)
}

/**
 * Pitch Shift with the resampler's tap count set by Cool Edit's tap code, as Music sets it (see `resampleTapCode`).
 * The Time Stretch half follows `settings` as in `applyStretch`.
 */
export function pitchShiftTapCode(
  data: Channels,
  settings: StretchSettings,
  sampleRate: number,
  tapCode: number,
  seed = 1,
  start = 0,
): Float32Array[] {
  if ((data[0]?.length ?? 0) === 0 || data.length > 2) return data.map((ch) => ch.slice())
  return pitchShift(data, clampStretch(settings), sampleRate, seed, start, Math.trunc(tapCode) * 16)
}

/**
 * Cool Edit's factory Stretch presets: name, a version, the initial and final ratios, Time Stretch, Pitch Shift,
 * the splicing frequency, the precision code (0 low, 2 high, 4 medium) and the overlap. Version 4 adds Gliding,
 * the two inverse ratios and the tap code, which the dialog works out again.
 */
export const STRETCH_FACTORY_PRESETS: readonly string[] = [
  'Slow Down,3,0.67,0.67,1,0,39,2,0.33',
  'Raise Pitch,3,0.7937,0.7937,0,1,38,2,0.35',
  'Speed Up,3,1.4,1.4,1,0,35,2,0.27',
  'Lower Pitch,3,1.33483,1.33483,0,1,32,2,0.25',
  'Helium,3,0.62995,0.62995,0,1,40,2,0.33',
  'Double Speed,3,0.5,0.5,0,0,25,2,0.8',
  'Fast Talker,3,2.2,2.2,1,0,52,2,0.34',
  'Cutting Power,3,1,5,0,0,25,2,0.8',
  'Deep & Demonic,4,1.43,1.43,0,1,52,2,0.34,0,0.699301,0.699301,4',
  'Alvin Simon 2003,4,0.34,0.34,0,1,50,0,0.1,0,2.94118,2.94118,0',
  'Child-like,4,0.57999,0.57999,0,1,100,2,0.05,0,1.72417,1.72417,4',
]

const PRECISION_CODES: Record<number, StretchPrecision> = { 0: 'low', 2: 'high', 4: 'medium' }

/**
 * Reads a Cool Edit Stretch preset string. Gliding is on when the preset says so or when its two ratios differ,
 * as the dialog does on load.
 */
export function parseStretchPreset(text: string): { name: string; params: StretchSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || (tokens.length !== 9 && tokens.length !== 13)) {
    throw new Error('Bad Stretch preset: not a Cool Edit preset string.')
  }
  const v = tokens.slice(1).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Stretch preset: every field must be a number.')
    return x
  })
  const precision = PRECISION_CODES[v[6]]
  if (!precision) throw new Error('Bad Stretch preset: unknown precision.')
  const [, initialRatio, finalRatio, time, pitch, spliceHz, , overlap] = v
  return {
    name,
    params: clampStretch({
      initialRatio,
      finalRatio,
      gliding: (v.length > 8 && v[8] !== 0) || initialRatio !== finalRatio,
      mode: time !== 0 ? 'time' : pitch !== 0 ? 'pitch' : 'resample',
      precision,
      spliceHz,
      overlap,
      autoDefaults: false,
    }),
  }
}
