import { hostFft } from '../fft.ts'

/** A graph point: x 0..16384 from 0 Hz to Nyquist, y 0..2000, where 1000 leaves the Noise Reduction Level as set. */
export interface NoiseReductionPoint {
  x: number
  y: number
}

/** Noise Reduction's settings, in the dialog's units. */
export interface NoiseReductionSettings {
  /** Noise Reduction Level, in %: how far above the noise floor the reduction reaches. 100 reaches the profile's max. */
  levelPercent: number
  /** FFT Size, one of `NOISE_REDUCTION_FFT_SIZES`. */
  fftSize: number
  /** Snapshots in profile, 8 or more: the most blocks Get Profile measures. */
  snapshots: number
  /** Precision Factor, 3 or more: the blocks overlap so each new one starts fftSize / precision frames on. */
  precision: number
  /** Reduce by, 1 to 100 dB. */
  reduceByDb: number
  /** Smoothing Amount: how far a bin's own spread (rms over max) widens the transition band. 0 turns it off. */
  smoothingAmount: number
  /** Transition Width, in dB: the band above or below the threshold where the reduction fades in. */
  transitionWidthDb: number
  /** Spectral Decay Rate, in %: how slowly each bin's level falls between blocks. 0 turns the smoothing off. */
  spectralDecayPercent: number
  /** Keep Only Noise instead of Remove Noise. */
  keepOnlyNoise: boolean
  /** The graph's points sit on a log frequency axis. */
  logScale: boolean
  /** The graph, in straight lines. */
  points: NoiseReductionPoint[]
}

/** The FFT Size list. */
export const NOISE_REDUCTION_FFT_SIZES: readonly number[] = [
  512, 1024, 2048, 3000, 4096, 6000, 8192, 12000, 16384, 24000,
]

/** The settings Cool Edit loads. */
export const noiseReductionDefaults: NoiseReductionSettings = {
  levelPercent: 100,
  fftSize: 4096,
  snapshots: 4000,
  precision: 7,
  reduceByDb: 40,
  smoothingAmount: 1,
  transitionWidthDb: 0,
  spectralDecayPercent: 65,
  keepOnlyNoise: false,
  logScale: false,
  points: [
    { x: 0, y: 1000 },
    { x: 16384, y: 1000 },
  ],
}

/** Holds each setting to the limits the dialog and the effect enforce. */
export function clampNoiseReduction(s: NoiseReductionSettings): NoiseReductionSettings {
  const fftSize = NOISE_REDUCTION_FFT_SIZES.includes(s.fftSize) ? s.fftSize : noiseReductionDefaults.fftSize
  return {
    ...s,
    fftSize,
    snapshots: Math.min(65535, Math.max(8, Math.trunc(s.snapshots))),
    // The block step is fftSize / precision frames, so it must stay at least one frame.
    precision: Math.min(fftSize, Math.max(3, Math.trunc(s.precision))),
    reduceByDb: Math.min(100, Math.max(1, s.reduceByDb)),
  }
}

/** One channel of a noise profile, per FFT bin 0 to fftSize / 2 - 1, on a full-scale-1 amplitude scale. */
export interface NoiseProfileChannel {
  min: Float64Array
  max: Float64Array
  rms: Float64Array
}

/** What Get Profile measures. A mono capture copies its one channel into both. */
export interface NoiseProfile {
  fftSize: number
  /** The number of spectra measured, wrapped to 16 bits as Cool Edit keeps it. */
  count: number
  channels: [NoiseProfileChannel, NoiseProfileChannel]
}

const GRAPH_X_SPAN = 16383
const GRAPH_X_MAX = 16384
const LOG_X_START = 16
const LOG_X_OCTAVES = 10
const LOG_X_FLOOR = 1e-8
const UNSET_MIN = 1e6
// Cool Edit hands its FFT 16-bit-scale samples times this.
const SAMPLE_SCALE = 3.0517578125e-5
const FULL_SCALE = 32768
// The crossfade uses these rounded values of pi and pi / 2.
const FADE_PI = 3.14159265358979
const FADE_HALF_PI = 1.570796326794895
const TWO_PI = 6.283185307179586
const FOUR_PI = 12.566370614359172
const SIX_PI = 18.84955592153876
const WINDOW_FLOOR = Math.fround(1e-7)

// Straight lines, as the host reads them: the first point at or right of x, the mean of two points at one x, the
// first y left of the graph and 0 past its end.
function lineAt(points: readonly NoiseReductionPoint[], x: number): number {
  const k = points.findIndex((p) => p.x >= x)
  if (k < 0) return 0
  const b = points[k]
  if (k === 0) return b.y
  const a = points[k - 1]
  if (a.x === b.x) return (a.y + b.y) * 0.5
  return (b.y - a.y) * ((x - a.x) / (b.x - a.x)) + a.y
}

/** The graph's y at a frequency given as a fraction of Nyquist. */
export function noiseReductionGraphAt(s: Pick<NoiseReductionSettings, 'points' | 'logScale'>, fraction: number) {
  let x = GRAPH_X_SPAN * fraction
  if (s.logScale) {
    x = LOG_X_START + ((GRAPH_X_MAX - LOG_X_START) * Math.log2(Math.max(x / LOG_X_START, LOG_X_FLOOR))) / LOG_X_OCTAVES
  }
  return lineAt(s.points, x)
}

// The window over half a block, k = 0 .. n/2 - 2, applied at k + 1 and n - 1 - k. Index n/2 is left as is.
function windowTable(n: number): Float64Array {
  const w = new Float64Array(n / 2 - 1)
  for (let k = 0; k < w.length; k++) {
    w[k] =
      0.14128 * Math.cos((k * FOUR_PI) / (n - 1)) +
      (0.35875 - 0.48829 * Math.cos((k * TWO_PI) / n)) -
      0.01168 * Math.cos((k * SIX_PI) / n)
  }
  return w
}

// Reads n frames of `x` from `pos`, with zeros outside it.
function readInto(x: Float32Array, pos: number, n: number, out: Float64Array, offset: number, stride: number) {
  for (let i = 0; i < n; i++) {
    const p = pos + i
    out[offset + i * stride] = p >= 0 && p < x.length ? x[p] : 0
  }
}

const copyChannel = (ch: NoiseProfileChannel): NoiseProfileChannel => ({
  min: ch.min.slice(),
  max: ch.max.slice(),
  rms: ch.rms.slice(),
})

/**
 * Get Profile: measures the min, max and rms magnitude of each FFT bin over the selection [start, end). Returns null
 * when the dialog would disable the button: when the selection is under fftSize + 129 frames.
 */
export function captureNoiseProfile(
  channels: readonly Float32Array[],
  start: number,
  end: number,
  settings: NoiseReductionSettings,
): NoiseProfile | null {
  const s = clampNoiseReduction(settings)
  const n = s.fftSize
  const half = n / 2
  const stereo = channels.length === 2
  let first = start
  let last = end - 1
  if (last - first - n < 128) return null
  let snaps = s.snapshots
  const total = n * snaps
  // Long selections are cut to the snapshots' span around a centre that Cool Edit takes as start / 2 + end.
  if (total < last - first) {
    first = (first >>> 1) - (total >>> 1) + last
    last = total + first
  }
  const span = last - n - first
  snaps = Math.min(snaps, Math.trunc(span / 3))
  const step = Math.trunc(span / snaps)

  const scale = 1 / (n * 0.25)
  const make = (): NoiseProfileChannel => ({
    min: new Float64Array(half).fill(UNSET_MIN),
    max: new Float64Array(half),
    rms: new Float64Array(half),
  })
  const left = make()
  const right = stereo ? make() : left
  const window = windowTable(n)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  let count = 0

  const note = (ch: NoiseProfileChannel, k: number, power: number) => {
    ch.rms[k] = power + ch.rms[k]
    const v = Math.sqrt(power) * scale
    if (v < ch.min[k]) ch.min[k] = v
    if (ch.max[k] < v) ch.max[k] = v
  }

  let pos = first
  for (let i = 0; i < snaps; i++, pos += step) {
    if (stereo) {
      readInto(channels[0], pos, n, re, 0, 1)
      readInto(channels[1], pos, n, im, 0, 1)
    } else if (i % 2 === 0) {
      readInto(channels[0], pos, n, re, 0, 1)
      continue
    } else {
      readInto(channels[0], pos, n, im, 0, 1)
    }
    for (let k = 0; k < window.length; k++) {
      const w = window[k]
      re[k + 1] *= w
      im[k + 1] *= w
      re[n - 1 - k] *= w
      im[n - 1 - k] *= w
    }
    re[0] = 0
    im[0] = 0
    hostFft(re, im, 1)
    for (let k = 1; k < half; k++) {
      const j = n - k
      let a = (re[k] + re[j]) * -0.5
      let b = (im[k] - im[j]) * 0.5
      note(left, k, b * b + a * a)
      a = (re[k] - re[j]) * -0.5
      b = (im[k] + im[j]) * -0.5
      note(right, k, b * b + a * a)
    }
    count = ((count + (stereo ? 1 : 2)) << 16) >> 16
  }

  for (const ch of stereo ? [left, right] : [left]) {
    for (let k = 1; k < half; k++) {
      ch.rms[k] = Math.sqrt(ch.rms[k] / count) * scale
      if (ch.min[k] === UNSET_MIN) ch.min[k] = 0
    }
    ch.min[0] = 0
  }
  return { fftSize: n, count, channels: [left, stereo ? right : copyChannel(left)] }
}

interface ReduceState {
  n: number
  curve: Float64Array
  scale: number
  transition: number
  smoothing: number
  decay: number
  keep: number
  floor: number
  keepOnlyNoise: boolean
  levels: [Float64Array, Float64Array] | null
  first: boolean
  windowF: Float32Array
  inverseF: Float32Array
  outScale: number
  re: Float64Array
  im: Float64Array
}

function reduceState(s: NoiseReductionSettings): ReduceState {
  const n = s.fftSize
  const half = n / 2
  const level = s.levelPercent * 0.01
  const curve = new Float64Array(half)
  curve[0] = level
  for (let k = 1; k < half; k++) curve[k] = noiseReductionGraphAt(s, k / half) * 0.001 - 1 + level
  const decay = s.spectralDecayPercent * 0.01
  const reduce = s.reduceByDb === 0 ? 100 : s.reduceByDb <= 1 ? 1 : s.reduceByDb
  const w = windowTable(n)
  const windowF = new Float32Array(w.length)
  const inverseF = new Float32Array(w.length)
  for (let k = 0; k < w.length; k++) {
    windowF[k] = w[k]
    inverseF[k] = windowF[k] <= WINDOW_FLOOR ? 0 : 1 / windowF[k]
  }
  // Smoothing reads two bins either side, so each array has two spare zeros at each end.
  const levels: [Float64Array, Float64Array] | null =
    s.spectralDecayPercent === 0 ? null : [new Float64Array(half + 4), new Float64Array(half + 4)]
  return {
    n,
    curve,
    scale: 1 / (n * 0.25),
    transition: Math.pow(10, s.transitionWidthDb * 0.05),
    smoothing: s.smoothingAmount,
    decay,
    keep: 1 - decay,
    floor: 1 - Math.pow(10, reduce * -0.05),
    keepOnlyNoise: s.keepOnlyNoise,
    levels,
    first: true,
    windowF,
    inverseF,
    outScale: Math.fround(FULL_SCALE / n),
    re: new Float64Array(n),
    im: new Float64Array(n),
  }
}

const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0)

// The threshold band [lo, hi] of bin k, the bin's smoothed level `a`, and the level that comes out of the band.
function bandLevel(st: ReduceState, p: NoiseProfileChannel, k: number, a: number): number {
  const c = st.curve[k]
  const m = p.min[k]
  const mx = p.max[k]
  const r = p.rms[k]
  let t = (sign(c) * (r * 4 - mx - m * 3) * c + ((mx + m) * 2 - r * 4)) * c + m
  if (t < 0) t = 0
  const ratio =
    st.smoothing === 0 || mx === 0 ? st.transition : Math.pow(10, Math.log10(r / mx) * st.smoothing) * st.transition
  let lo: number
  let hi: number
  if (ratio >= 1) {
    lo = t
    hi = t * ratio
  } else {
    lo = t * ratio
    hi = t
  }
  if (a < lo) return a
  if (hi <= a) return hi
  return (hi - a) * ((a - lo) / (hi - lo)) + a
}

const cap = (st: ReduceState, p: NoiseProfileChannel, k: number) =>
  p.min[k] === 0 ? st.floor : (1 - st.floor) * (5 / (p.max[k] / p.min[k])) + st.floor

/** Reduces one block of n complex frames in `buf` (re, im interleaved, on the 16-bit scale) in place. */
function reduceBlock(st: ReduceState, profile: NoiseProfile, buf: Float32Array): void {
  const { n, re, im, windowF, inverseF } = st
  const half = n / 2
  for (let i = 0; i < n; i++) {
    re[i] = Math.fround(buf[2 * i] * SAMPLE_SCALE)
    im[i] = Math.fround(buf[2 * i + 1] * SAMPLE_SCALE)
  }
  for (let k = 0; k < windowF.length; k++) {
    const w = windowF[k]
    re[k + 1] = Math.fround(w * re[k + 1])
    im[k + 1] = Math.fround(w * im[k + 1])
    re[n - 1 - k] = Math.fround(w * re[n - 1 - k])
    im[n - 1 - k] = Math.fround(w * im[n - 1 - k])
  }
  re[0] = 0
  im[0] = 0
  hostFft(re, im, 1)

  const [pl, pr] = profile.channels
  const levels = st.levels
  for (let k = 1; k < half; k++) {
    const j = n - k
    let ar = (re[j] + re[k]) * 0.5
    let ai = (im[k] - im[j]) * 0.5
    let br = (im[k] + im[j]) * 0.5
    let bi = (re[j] - re[k]) * 0.5

    let a = Math.sqrt(ar * ar + ai * ai) * st.scale
    if (levels && st.decay > 0) {
      const p = levels[0]
      const q = k + 2
      if (!st.first) {
        const sm = a * 0.4 + p[q - 1] * 0.2 + p[q - 2] * 0.1 + p[q + 1] * 0.2 + p[q + 2] * 0.1
        p[q] = sm <= p[q] ? p[q] * st.decay + sm * st.keep : p[q] * 0.07 + sm * 0.93
      } else p[q] = a
      a = p[q]
    }
    const outA = bandLevel(st, pl, k, a)

    let b = Math.sqrt(br * br + bi * bi) * st.scale
    if (levels) {
      const p = levels[1]
      const q = k + 2
      if (!st.first) {
        const sm = p[q - 1] * 0.2 + p[q - 2] * 0.1 + p[q + 1] * 0.2 + p[q + 2] * 0.1 + b * 0.4
        p[q] = sm <= p[q] ? sm * st.keep + p[q] * st.decay : sm * 0.93 + p[q] * 0.07
      } else p[q] = b
      b = p[q]
    }
    const outB = bandLevel(st, pr, k, b)

    const capA = cap(st, pl, k)
    const capB = cap(st, pr, k)
    if (a !== 0) {
      if (outA / a <= capA) {
        ar = (outA * ar) / a
        ai = (outA * ai) / a
      } else {
        ar = capA * ar
        ai = capA * ai
      }
    }
    if (b !== 0) {
      if (outB / b <= capB) {
        br = (outB * br) / b
        bi = (outB * bi) / b
      } else {
        br = capB * br
        bi = bi * capB
      }
    }
    re[k] = Math.fround(ar - bi)
    re[j] = Math.fround(bi + ar)
    im[k] = Math.fround(br + ai)
    im[j] = Math.fround(br - ai)
  }

  hostFft(re, im, -1)
  for (let k = 0; k < inverseF.length; k++) {
    const w = inverseF[k]
    re[k + 1] = Math.fround(w * re[k + 1])
    im[k + 1] = Math.fround(w * im[k + 1])
    re[n - 1 - k] = Math.fround(w * re[n - 1 - k])
    im[n - 1 - k] = Math.fround(w * im[n - 1 - k])
  }
  st.first = false
  const f = st.outScale
  for (let i = 0; i < n; i++) {
    if (st.keepOnlyNoise) {
      buf[2 * i] = f * re[i]
      buf[2 * i + 1] = f * im[i]
    } else {
      buf[2 * i] = buf[2 * i] - f * re[i]
      buf[2 * i + 1] = buf[2 * i + 1] - f * im[i]
    }
  }
}

/**
 * Noise Reduction: reduces the profile's noise in the selection [start, end) of `channels`, one or two arrays at full
 * scale 1. Changes the arrays in place. Blocks read up to fftSize frames either side of the selection, from the audio
 * as it was before the call; only the selection is written. Throws if the profile's FFT size differs from the
 * settings'.
 */
export function applyNoiseReduction(
  channels: Float32Array[],
  start: number,
  end: number,
  profile: NoiseProfile,
  settings: NoiseReductionSettings,
): void {
  const s = clampNoiseReduction(settings)
  const n = s.fftSize
  if (profile.fftSize !== n) throw new Error('Noise Reduction: the profile was taken with another FFT size.')
  let remaining = end - start
  if (remaining <= 0 || channels.length === 0) return
  const p = s.precision
  const hop = Math.trunc(n / p)
  const lead = Math.trunc(Math.trunc(((p - 1) * n) / p) / 2)
  const fadeIn = new Float32Array(hop)
  const fadeOut = new Float32Array(hop)
  for (let i = 0; i < hop; i++) {
    const x = (i * FADE_PI) / hop
    fadeIn[i] = (Math.sin(x - FADE_HALF_PI) + 1) * 0.5
    fadeOut[i] = (Math.sin(x + FADE_HALF_PI) + 1) * 0.5
  }

  const stereo = channels.length === 2
  const source = channels.map((c) => c.slice())
  const st = reduceState(s)
  const buf = new Float32Array(2 * n)
  const block = new Float64Array(n)
  const parts = stereo ? 2 : 1
  const acc = new Float32Array(hop * parts)
  const src = new Float32Array(2 * n)
  let readPos = start
  let writePos = start
  let first = true

  let taken = false
  // Loads n frames of one channel, on the 16-bit scale, into slot 0 (re) or 1 (im) of `buf`.
  const load = (ch: number, slot: number) => {
    readInto(source[ch], readPos - lead, n, block, 0, 1)
    for (let i = 0; i < n; i++) buf[2 * i + slot] = block[i] * FULL_SCALE
  }
  const put = (ch: number, frame: number, v: number) => {
    if (frame < end) channels[ch][frame] = v / FULL_SCALE
  }
  const at = (frame: number, part: number) => src[frame * parts + part]
  // Crossfades and writes one block's output. For mono, `slot` picks the half of `buf` that holds it.
  const overlapAdd = (cnt: number, slot: number) => {
    for (let i = 0; i < n; i++) {
      if (stereo) {
        src[2 * i] = buf[2 * i]
        src[2 * i + 1] = buf[2 * i + 1]
      } else src[i] = buf[2 * i + slot]
    }
    if (first) {
      const w = Math.min(hop, cnt)
      for (let i = 0; i < w; i++) for (let c = 0; c < parts; c++) put(c, writePos + i, at(lead + i, c))
      writePos += w
    } else {
      for (let i = 0; i < hop; i++) {
        for (let c = 0; c < parts; c++) {
          acc[i * parts + c] = fadeIn[i] * at(lead - hop + i, c) + fadeOut[i] * acc[i * parts + c]
        }
      }
      let left = cnt
      const w1 = Math.min(left, hop)
      for (let i = 0; i < w1; i++) for (let c = 0; c < parts; c++) put(c, writePos + i, acc[i * parts + c])
      writePos += w1
      left -= w1
      const w2 = Math.min(left, hop)
      for (let i = 0; i < w2; i++) for (let c = 0; c < parts; c++) put(c, writePos + i, at(lead + i, c))
      writePos += w2
    }
    for (let i = 0; i < hop; i++) for (let c = 0; c < parts; c++) acc[i * parts + c] = at(lead + hop + i, c)
  }

  while (remaining > 0) {
    const cnt = Math.min(remaining, taken ? 2 * hop : hop)
    remaining -= cnt
    taken = true
    if (stereo) {
      load(0, 0)
      load(1, 1)
      readPos += 2 * hop
      reduceBlock(st, profile, buf)
      overlapAdd(cnt, 0)
      first = false
      continue
    }
    // Mono packs two blocks into one complex FFT: this block in re, the next in im. With no next block, im keeps the
    // last pass's output, as Cool Edit's buffer does.
    load(0, 0)
    readPos += 2 * hop
    let cntIm = 0
    if (remaining > 0) {
      cntIm = Math.min(remaining, 2 * hop)
      remaining -= cntIm
      load(0, 1)
      readPos += 2 * hop
    }
    reduceBlock(st, profile, buf)
    overlapAdd(cnt, 0)
    first = false
    if (cntIm > 0) overlapAdd(cntIm, 1)
  }
}

/** One profile channel as plain arrays, for presets, JSON and worker messages. */
export interface NoiseProfileChannelData {
  min: number[]
  max: number[]
  rms: number[]
}

/** A noise profile as plain arrays. */
export interface NoiseProfileData {
  fftSize: number
  count: number
  channels: [NoiseProfileChannelData, NoiseProfileChannelData]
}

const channelData = (ch: NoiseProfileChannel): NoiseProfileChannelData => ({
  min: Array.from(ch.min),
  max: Array.from(ch.max),
  rms: Array.from(ch.rms),
})

const channelFromData = (ch: NoiseProfileChannelData): NoiseProfileChannel => ({
  min: Float64Array.from(ch.min),
  max: Float64Array.from(ch.max),
  rms: Float64Array.from(ch.rms),
})

/** The profile as plain arrays. */
export const noiseProfileToData = (p: NoiseProfile): NoiseProfileData => ({
  fftSize: p.fftSize,
  count: p.count,
  channels: [channelData(p.channels[0]), channelData(p.channels[1])],
})

/** The profile from plain arrays. */
export const noiseProfileFromData = (d: NoiseProfileData): NoiseProfile => ({
  fftSize: d.fftSize,
  count: d.count,
  channels: [channelFromData(d.channels[0]), channelFromData(d.channels[1])],
})
