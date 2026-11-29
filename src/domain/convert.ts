// Edit > Convert Sample Type: channel mixing, sample-rate conversion, and bit-depth reduction with optional dither.

import { frameCount, type Audio, type Bits, type Channels } from './audio.ts'
import { DEFAULT_QUALITY, resample } from './resample.ts'

export type DitherPdf = 'rectangular' | 'triangular' | 'gaussian' | 'shaped-triangular' | 'shaped-gaussian'

/** The Noise Shaping list, in its order. */
export const NOISE_SHAPINGS = ['none', 'A', 'B', 'C1', 'C2', 'C3', 'D', 'E', 'E2', '44.1kHz', '48kHz', '96kHz'] as const
export type NoiseShaping = (typeof NOISE_SHAPINGS)[number]

export interface DitherOptions {
  enabled: boolean
  /** Noise size in LSBs of the target resolution. */
  depth: number
  pdf: DitherPdf
  /** Filters past rounding errors into the next sample. Defaults to none. Off with dither off. */
  shaping?: NoiseShaping
  /** Options > Settings' Use Symmetric Dithering: round to nearest when on (the default), floor when off. */
  symmetric?: boolean
}

export interface ConvertOptions {
  /** Target sample rate in hertz. */
  rate: number
  /** The Quality slider, 30 to 999. Only matters when the rate changes. */
  quality: number
  /** The Pre/Post Filter check. Only matters when the rate changes. */
  prePost: boolean
  channels: 1 | 2
  bits: Bits
  /** Mix gains as fractions (1 = 100%). Mono to stereo scales the mono signal into each side. */
  leftMix: number
  rightMix: number
  dither: DitherOptions
}

export const DEFAULT_DITHER: DitherOptions = { enabled: true, depth: 1, pdf: 'triangular' }

export const DEFAULT_CONVERT: ConvertOptions = {
  rate: 48000,
  quality: DEFAULT_QUALITY,
  prePost: true,
  channels: 2,
  bits: 32,
  leftMix: 1,
  rightMix: 1,
  dither: DEFAULT_DITHER,
}

const LCG_SEED = 12345
const LCG_RANGE = 2 ** 21

/** A uniform generator on [0, 1): a 21-bit linear congruential sequence, the same on every run for one seed. */
export function lcg(seed: number = LCG_SEED): () => number {
  let x = seed & 0x1fffff
  return () => {
    x = (Math.imul(x, 524309) + 1) & 0x1fffff
    return x / LCG_RANGE
  }
}

/**
 * One noise sample in LSBs: peak depth/2 (rectangular), depth (triangular), or sigma depth/2 (gaussian). The shaped
 * pdfs return the rectangular or gaussian sample; `ditherSource` takes the difference from the last one.
 */
export function ditherNoise(pdf: DitherPdf, depth: number, random: () => number): number {
  if (pdf === 'rectangular' || pdf === 'shaped-triangular') return (random() - 0.5) * depth
  if (pdf === 'triangular') return (random() + random() - 1) * depth
  let sum = 0
  for (let i = 0; i < 12; i++) sum += random()
  return (sum - 6) * depth * 0.5
}

/** A channel's noise source. Shaped Triangular and Shaped Gaussian return each sample minus the one before. */
function ditherSource(pdf: DitherPdf, depth: number, random: () => number): () => number {
  if (pdf !== 'shaped-triangular' && pdf !== 'shaped-gaussian') return () => ditherNoise(pdf, depth, random)
  let last = 0
  return () => {
    const n = ditherNoise(pdf, depth, random)
    const d = n - last
    last = n
    return d
  }
}

interface Peaking {
  /** Centre in hertz. */
  f: number
  /** Bandwidth in hertz, measured at `gb`. */
  bw: number
  /** Gain at the centre in dB. */
  g: number
  /** Gain at the band edges in dB. */
  gb: number
}

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** A peaking biquad with unity gain away from the band, its width set by the gain at the edges. */
function peakingBiquad(rate: number, p: Peaking): Biquad {
  const g = 10 ** (p.g * 0.05)
  const gb = 10 ** (p.gb * 0.05)
  const beta = Math.tan(((2 * Math.PI * p.bw) / rate) * 0.5) * Math.sqrt((gb * gb - 1) / (g * g - gb * gb))
  const cos = Math.cos((2 * Math.PI * p.f) / rate)
  const d = 1 + beta
  return { b0: (g * beta + 1) / d, b1: (-2 * cos) / d, b2: (1 - g * beta) / d, a1: (-2 * cos) / d, a2: (1 - beta) / d }
}

/** The peaking sections of each filtered shaping, in cascade order, for one sample rate. */
function shapingSections(shaping: NoiseShaping, rate: number): Peaking[] {
  const nyquist = rate / 2
  const s1: Record<string, Peaking> = {
    C1: { f: nyquist, bw: 4336, g: 16.2, gb: 12.62 },
    C2: { f: nyquist, bw: 7612, g: 16, gb: 7.6 },
    C3: { f: nyquist, bw: 3500, g: 16, gb: 10.12 },
    D: { f: nyquist, bw: 3000, g: 16, gb: 10.12 },
    E: { f: 20300, bw: 5000, g: 21, gb: 7 },
    E2: { f: 19700, bw: 4400, g: 21, gb: 7 },
    '44.1kHz': { f: 19400, bw: 4100, g: 19, gb: 7 },
    '48kHz': { f: 20900, bw: 4100, g: 25, gb: 7 },
    '96kHz': { f: 22341, bw: 2500, g: 1.5, gb: 0.3571428571428571 },
  }
  const upper = (hz: number, above: number, factor: number) => (rate > above ? rate * factor : Math.min(hz, nyquist))
  const s2: Record<string, Peaking> = {
    C2: { f: upper(17343, 44100, 0.393265306122449), bw: 1700, g: 8.2, gb: 4.1 },
    C3: { f: upper(17000, 44100, 0.3854875283446712), bw: 1000, g: 8.2, gb: 4.1 },
    D: { f: upper(20000, 48000, 0.41666666666666663), bw: 1000, g: 8.2, gb: 4.1 },
    E: { f: 20300, bw: 5000, g: 20, gb: 4 },
    E2: { f: 19500, bw: 4400, g: 19, gb: 4 },
    '44.1kHz': { f: 19700, bw: 4250, g: 18, gb: 4 },
    '48kHz': { f: 21200, bw: 4250, g: 24, gb: 4 },
    '96kHz': { f: 24291, bw: 3600, g: 25, gb: 5.952380952380952 },
  }
  const low = { f: 0, bw: 826, g: -12.2, gb: -5.1 }
  const e3 = { f: 13500, bw: 1700, g: -3, gb: -1 }
  const r3 = { f: 0, bw: 11000, g: -3.5, gb: -1 }
  const r4 = { f: 13600, bw: 1800, g: -3.4, gb: -1 }
  if (shaping === 'C1') return [s1.C1]
  if (shaping === 'C2' || shaping === '96kHz') return [s1[shaping], s2[shaping]]
  if (shaping === 'C3' || shaping === 'D') return [s1[shaping], s2[shaping], low]
  if (shaping === 'E' || shaping === 'E2') return [s1[shaping], s2[shaping], e3]
  if (shaping === '44.1kHz' || shaping === '48kHz') return [s1[shaping], s2[shaping], r3, r4]
  return []
}

/**
 * The noise-shaping feedback for one channel: called once per sample with the last sample's rounding error, in
 * 16-bit units, it returns the amount to take off the next sample before rounding.
 */
function noiseShaper(shaping: NoiseShaping, rate: number): (error: number) => number {
  if (shaping === 'none') return () => 0
  if (shaping === 'A') return (e) => e
  if (shaping === 'B') {
    let y1 = 0
    let y2 = 0
    return (e) => {
      const y = (e - (y1 * 0.5 + y2 * 0.175)) * 0.8257
      y2 = y1
      y1 = y
      return y
    }
  }
  const peaks = shapingSections(shaping, rate)
  // The curves are drawn for 44.1 kHz and up, where every one stays finite. Below that rate, a curve with a band past
  // Nyquist can run away, so plain error feedback (shaping A) stands in for it.
  if (rate < 44100 && peaks.some((p) => p.f > rate / 2 || p.bw >= rate / 2)) return (e) => e
  const sections = peaks.map((p) => peakingBiquad(rate, p))
  const w1 = new Float64Array(sections.length)
  const w2 = new Float64Array(sections.length)
  // 96kHz adds the first section's state difference to the second section's output.
  const differenced = shaping === '96kHz'
  return (e) => {
    let x = e
    let diff = 0
    for (let k = 0; k < sections.length; k++) {
      const s = sections[k]
      const w = x - w1[k] * s.a1 - w2[k] * s.a2
      if (k === 0) diff = w - w1[0]
      x = w * s.b0 + w1[k] * s.b1 + w2[k] * s.b2
      w2[k] = w1[k]
      w1[k] = w
    }
    return differenced ? diff + x : x
  }
}

/** Mono from the left and right mix gains. Unclamped, and a gain can be negative. */
export function mixToMono(data: Channels, leftMix: number, rightMix: number): Float32Array {
  const [l, r] = data
  const out = new Float32Array(l.length)
  for (let i = 0; i < out.length; i++) out[i] = l[i] * leftMix + r[i] * rightMix
  return out
}

/** Two sides from one mono signal. */
export function mixToStereo(mono: Float32Array, leftMix: number, rightMix: number): Float32Array[] {
  const l = new Float32Array(mono.length)
  const r = new Float32Array(mono.length)
  for (let i = 0; i < mono.length; i++) {
    l[i] = mono[i] * leftMix
    r[i] = mono[i] * rightMix
  }
  return [l, r]
}

/**
 * Rounds `x` to the grid of `bits`, after adding `noiseLsb` LSBs of noise. Clamps to the integer range the WAV
 * encoder writes. 32-bit float has no grid, so it comes back unchanged.
 */
export function quantize(x: number, bits: Bits, noiseLsb: number): number {
  if (bits === 32) return x
  const scale = bits === 16 ? 32768 : 128
  const q = Math.floor(x * scale + noiseLsb + 0.5)
  return Math.min(scale - 1, Math.max(-scale, q)) / scale
}

const sourceBytes = (bits: Bits) => (bits === 8 ? 1 : bits === 16 ? 2 : 4)

/**
 * Rounds every channel to `bits` with dither and noise shaping. Cool Edit works in blocks of 64 KiB of source samples:
 * each block of the left channel, then the same block of the right. Each channel keeps its own shaping filter and
 * shaped-noise memory; the generator is shared. The rounding error fed back is taken before the clamp.
 */
function reduceBits(
  data: Channels,
  fromBits: Bits,
  bits: Bits,
  rate: number,
  dither: DitherOptions,
  random: () => number,
): Float32Array[] {
  const out = data.map((c) => new Float32Array(c))
  const frames = frameCount(data)
  const scale = bits === 16 ? 32768 : 128
  const lsb = 32768 / scale
  const offset = (dither.symmetric ?? true) ? 0.5 : 0
  const shaping = dither.enabled ? (dither.shaping ?? 'none') : 'none'
  const state = out.map(() => ({
    noise: dither.enabled ? ditherSource(dither.pdf, dither.depth, random) : () => 0,
    shape: noiseShaper(shaping, rate),
    error: 0,
  }))
  const block = 65536 / (out.length * sourceBytes(fromBits))
  for (let start = 0; start < frames; start += block) {
    const end = Math.min(frames, start + block)
    out.forEach((c, ch) => {
      const s = state[ch]
      for (let i = start; i < end; i++) {
        const v = c[i] * 32768 - s.shape(s.error)
        const q = Math.floor(v / lsb + s.noise() + offset)
        s.error = q * lsb - v
        c[i] = Math.min(scale - 1, Math.max(-scale, q)) / scale
      }
    })
  }
  return out
}

/** The dither Cool Edit forces when an 8-bit source returns to 8 bits after a rate change or a mix down. */
const FORCED_8BIT_DITHER: DitherOptions = { enabled: true, depth: 1, pdf: 'triangular', shaping: 'A' }

/**
 * Converts the whole file: mix down, rate, mix up, then bit reduction. An 8-bit source with a rate change or a mix down
 * is worked at 16 bits, and an 8-bit target then ends with the forced pass: Triangular dither, depth 1 and Noise
 * Shaping A, whatever the dialog says (Use Symmetric Dithering still applies). Otherwise a rate change at an unchanged
 * depth isn't re-quantized. `random` feeds the dither and defaults to a fresh seeded generator.
 */
export function convertAudio(audio: Audio, o: ConvertOptions, random: () => number = lcg()): Audio {
  const { format } = audio
  let data: Channels = audio.data
  const forced = format.bits === 8 && o.bits === 8 && (o.rate !== format.sampleRate || o.channels < format.channels)
  // Cool Edit mixes down first, so the rate step runs on one channel, then mixes up after it.
  if (format.channels === 2 && o.channels === 1) data = [mixToMono(data, o.leftMix, o.rightMix)]
  if (o.rate !== format.sampleRate) {
    const r = { fromHz: format.sampleRate, toHz: o.rate, quality: o.quality, prePost: o.prePost }
    data = data.map((c) => resample(c, r))
  }
  if (format.channels === 1 && o.channels === 2) data = mixToStereo(data[0], o.leftMix, o.rightMix)
  const dither = forced ? { ...FORCED_8BIT_DITHER, symmetric: o.dither.symmetric } : o.dither
  const out =
    forced || o.bits < format.bits
      ? reduceBits(data, forced ? 16 : format.bits, o.bits, o.rate, dither, random)
      : data.map((c) => new Float32Array(c))
  return { format: { sampleRate: o.rate, bits: o.bits, channels: o.channels }, data: out }
}
