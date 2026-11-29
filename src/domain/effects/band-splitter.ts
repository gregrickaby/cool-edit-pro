import type { Channels } from '../audio.ts'

/** Frequency Band Splitter settings, as Cool Edit's Frequency Band Splitter stores them. */
export interface BandSplitterSettings {
  /** Number of bands, 2..8. */
  bands: number
  /** Max FIR Filter Size in taps. Half of it, up to 4096, bounds each crossover filter's half length. */
  maxFirSize: number
  /** The seven crossover frequencies in Hz. Band k runs from crossover k - 1 to crossover k. */
  crossoversHz: number[]
}

export const bandSplitterDefaults: BandSplitterSettings = {
  bands: 3,
  maxFirSize: 320,
  crossoversHz: [800, 3200, 7000, 8000, 9000, 10000, 11000],
}

export const BAND_SPLITTER_MIN_BANDS = 2
export const BAND_SPLITTER_MAX_BANDS = 8
const BAND_SPLITTER_CROSSOVERS = 7
export const BAND_SPLITTER_MIN_FIR_SIZE = 2
export const BAND_SPLITTER_MAX_FIR_SIZE = 8192
const MAX_TAPS = 1200

/** Cool Edit's four factory presets: name, version 3, bands, FIR size, an unused value, then the seven crossovers. */
export const BAND_SPLITTER_FACTORY_PRESETS: readonly string[] = [
  '3-Band - Pop/Rock 1,3,3,320,200,100,3500,7000,8000,9000,10000,11000',
  '4-Band - Pop/Rock 2,3,4,320,200,120,3200,7900,8000,9000,10000,11000',
  '4-Band - Sub/Mid Control,3,4,320,200,40,120,4500,8000,9000,10000,11000',
  '5-Band - Broadcast ,3,5,320,200,40,120,3200,7500,9000,10000,11000',
]

/** Holds each setting to the range the dialog allows at this sample rate. */
export function clampBandSplitter(p: BandSplitterSettings, sampleRate: number): BandSplitterSettings {
  const nyquistHz = sampleRate * 0.5
  const bands = Math.min(BAND_SPLITTER_MAX_BANDS, Math.max(BAND_SPLITTER_MIN_BANDS, Math.trunc(p.bands) || 0))
  const maxFirSize = Math.min(
    BAND_SPLITTER_MAX_FIR_SIZE,
    Math.max(BAND_SPLITTER_MIN_FIR_SIZE, Math.trunc(p.maxFirSize) || 0),
  )
  const crossoversHz = Array.from({ length: BAND_SPLITTER_CROSSOVERS }, (_, i) => {
    const hz = p.crossoversHz[i] ?? bandSplitterDefaults.crossoversHz[i]
    return Number.isFinite(hz) ? Math.min(nyquistHz, Math.max(0, hz)) : 0
  })
  return { bands, maxFirSize, crossoversHz }
}

/** Blackman-windowed sinc low pass with `taps` taps and cutoff `cutoff` (1 = Nyquist), each tap stored as float32. */
function blackmanSinc(cutoff: number, taps: number): Float64Array {
  const out = new Float64Array(taps)
  const n = taps - 1
  const half = Math.trunc(n / 2)
  const inv = 1 / cutoff
  for (let i = 0; i < taps; i++) {
    const k = i - half
    const arg = ((k / half) * n * Math.PI) / (inv + inv)
    const sinc = arg === 0 ? 1 : Math.sin(arg) / arg
    const w = Math.cos((k / half) * Math.PI) * 0.5 + Math.cos(((k + k) / half) * Math.PI) * 0.08 + 0.42
    out[i] = Math.fround((w * sinc) / inv)
  }
  return out
}

/** The high-pass kernel for one crossover: a near-impulse less the low pass, `taps` = twice the half length. */
function highPassKernel(crossoverHz: number, sampleRate: number, halfFirSize: number): Float64Array {
  const fraction = crossoverHz / sampleRate
  const q = halfFirSize / Math.pow(crossoverHz * 0.005, 0.85)
  // Cool Edit's float-to-int turns an infinite or out-of-range length into INT_MIN, which the floor of 20 catches.
  const raw = Number.isFinite(q) && Math.abs(q) < 2 ** 31 ? Math.trunc(q) : -(2 ** 31)
  const half = Math.min(Math.max(raw, 20), Math.trunc(halfFirSize * 1.95))
  const n = Math.min(half * 2, MAX_TAPS)
  const pass = blackmanSinc(1, n + 1)
  if (fraction + fraction !== 0) {
    const low = blackmanSinc(fraction + fraction, n + 1)
    for (let i = 0; i < n; i++) pass[i] = Math.fround(pass[i] - low[i])
  }
  return pass
}

/** Runs the kernel's inner taps over one channel, with zeros outside it, summing in double and storing float32. */
function convolve(x: Float32Array, kernel: Float64Array): Float32Array {
  const n = kernel.length - 1
  const half = Math.trunc(n / 2)
  const out = new Float32Array(x.length)
  for (let t = 0; t < x.length; t++) {
    let acc = 0
    for (let j = 1; j < n; j++) {
      const s = t + j - half
      if (s >= 0 && s < x.length) acc += kernel[j] * x[s]
    }
    out[t] = acc
  }
  return out
}

/**
 * Splits the channels into `bands` new waves, lowest band first. Each crossover is a windowed-sinc high pass of
 * the input; a band is the previous high pass less this one, the lowest is the input less the first, and the
 * highest is the last high pass. Returns new channels; the input is left alone.
 */
export function splitBands(data: Channels, settings: BandSplitterSettings, sampleRate: number): Float32Array[][] {
  const p = clampBandSplitter(settings, sampleRate)
  const halfFirSize = Math.min(Math.trunc(p.maxFirSize / 2), 4096)
  const kernels = p.crossoversHz.slice(0, p.bands - 1).map((hz) => highPassKernel(hz, sampleRate, halfFirSize))
  const out: Float32Array[][] = Array.from({ length: p.bands }, () => [])
  for (const x of data) {
    let previous: Float32Array = x
    kernels.forEach((kernel, k) => {
      const high = convolve(x, kernel)
      const band = new Float32Array(x.length)
      for (let i = 0; i < x.length; i++) band[i] = previous[i] - high[i]
      out[k].push(band)
      previous = high
    })
    out[p.bands - 1].push(previous)
  }
  return out
}

/** Reads one of Cool Edit's Frequency Band Splitter preset strings. Throws on a malformed string. */
export function parseBandSplitterPreset(text: string): { name: string; settings: BandSplitterSettings } {
  const parts = text.split(',')
  if (parts.length !== 12) throw new Error(`Bad Frequency Band Splitter preset: ${text}`)
  const nums = parts.slice(1).map(Number)
  if (nums.some((v) => !Number.isFinite(v)) || parts.slice(1).some((v) => v.trim() === ''))
    throw new Error(`Bad Frequency Band Splitter preset: ${text}`)
  return {
    name: parts[0],
    settings: { bands: nums[1], maxFirSize: nums[2], crossoversHz: nums.slice(4, 11) },
  }
}
