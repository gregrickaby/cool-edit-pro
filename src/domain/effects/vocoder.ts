import type { Channels } from '../audio.ts'
import { hostFft } from '../fft.ts'

/**
 * Cool Edit's Vocoder, a multitrack effect. Each block of the control wave (the voice) gives a spectral envelope: the
 * level of every FFT bin in dB, smoothed across bins by a low-pass whose width follows the Vocal Crossover, scaled by
 * Affect Level and Amplification. The same block of the process wave (the synth) is filtered by that envelope and
 * overlap-added into the output with a raised-cosine resynthesis window.
 */
export interface VocoderSettings {
  /** Hop between blocks in frames. The block spans `overlays` hops. */
  readonly intervalFrames: number
  readonly crossoverHz: number
  /** Blocks that overlap at each frame, 2..100. */
  readonly overlays: number
  /** The resynthesis window's power, 1..5, and below `overlays`. */
  readonly resynthesisWindow: number
  readonly affectLevelPercent: number
  readonly amplificationDb: number
  readonly fftSize: number
}

/** The FFT Size list's values. A size between two rounds up, as the dialog does. */
export const VOCODER_FFT_SIZES = [
  128, 256, 512, 800, 1024, 1600, 2048, 3200, 4096, 6400, 8192, 12800, 16384, 24000,
] as const

export const vocoderDefaults: VocoderSettings = {
  intervalFrames: 512,
  crossoverHz: 400,
  overlays: 3,
  resynthesisWindow: 2,
  affectLevelPercent: 100,
  amplificationDb: 0,
  fftSize: 4096,
}

export const VOCODER_FACTORY_PRESETS: readonly string[] = [
  'For Male Voice,3,1235,400,3,1,3,100,-3,4096,0',
  'For Female Voice,3,1235,700,3,1,3,100,3,4096,0',
  'High Quality,3,558,550,7,3,3,100,0,4096,0',
  'Smoothed Out,3,869,550,9,4,3,100,0,8192,0',
  'General Purpose,3,926,500,4,2,3,100,0,4096,0',
]

const MIN_OVERLAYS = 2
const MAX_OVERLAYS = 100
const MAX_WINDOW = 5
/** Below 4 frames a hop is longer than the block it overlaps, and Cool Edit's accumulator shift runs backwards. */
const MIN_INTERVAL_FRAMES = 4
/** The process wave's FFT never runs above this size, even when the control wave's does (24000). */
const MAX_PROCESS_FFT = 14000
const MAX_SMOOTHING_TAPS = 650
/** Overlap-add gain of the resynthesis window per power 1..5, which Cool Edit divides out with the overlay count. */
const WINDOW_SUM = [1, 1.5, 2.5, 4.375, 7.875]
/** The host keeps 2 pi as a float32 for its Blackman window. */
const TWO_PI_F32 = Math.fround(2 * Math.PI)
const SCALE_16 = 32768
const LEVEL_FLOOR = 1e-8
const LEVEL_OFFSET_DB = 8

function finite(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Rounds a size up to the FFT Size list, as the dialog does; above the list it takes the largest. */
function vocoderFftSize(n: number): number {
  for (const size of VOCODER_FFT_SIZES) if (n <= size) return size
  return VOCODER_FFT_SIZES[VOCODER_FFT_SIZES.length - 1]
}

/** Holds each setting to the dialog's limits, and to the ones the effect applies before it runs. */
export function clampVocoderSettings(s: VocoderSettings): VocoderSettings {
  const d = vocoderDefaults
  const fftSize = vocoderFftSize(Math.trunc(finite(s.fftSize, d.fftSize)))
  const overlays = clamp(Math.trunc(finite(s.overlays, d.overlays)), MIN_OVERLAYS, MAX_OVERLAYS)
  const maxInterval = Math.trunc(fftSize / overlays)
  return {
    intervalFrames: clamp(
      Math.trunc(finite(s.intervalFrames, d.intervalFrames)),
      Math.min(MIN_INTERVAL_FRAMES, maxInterval),
      maxInterval,
    ),
    crossoverHz: Math.max(1, Math.trunc(finite(s.crossoverHz, d.crossoverHz))),
    overlays,
    resynthesisWindow: clamp(
      Math.trunc(finite(s.resynthesisWindow, d.resynthesisWindow)),
      1,
      Math.min(MAX_WINDOW, overlays - 1),
    ),
    affectLevelPercent: finite(s.affectLevelPercent, d.affectLevelPercent),
    amplificationDb: finite(s.amplificationDb, d.amplificationDb),
    fftSize,
  }
}

/** Blackman-windowed sinc low-pass of `taps + 1` coefficients at `cutoff` (cycles per bin, times 2). */
function smoothingKernel(cutoff: number, taps: number): Float64Array {
  const k = new Float64Array(taps + 1)
  const period = 1 / cutoff
  const half = Math.trunc(taps / 2)
  for (let i = 0; i <= taps; i++) {
    const t = i - half
    const x = ((t / half) * taps * Math.PI) / (period + period)
    const sinc = x === 0 ? 1 : Math.sin(x) / x
    const w = Math.cos((t / half) * Math.PI) * 0.5 + Math.cos(((t + t) / half) * Math.PI) * 0.08 + 0.42
    k[i] = (w * sinc) / period
  }
  return k
}

/** Smooths `x` across bins with the kernel's taps 1..taps-1, holding the end values past each edge. */
function smoothBins(x: Float64Array, kernel: Float64Array, taps: number, out: Float64Array): void {
  const n = x.length
  if (taps < 3) {
    out.set(x)
    return
  }
  const first = x[0]
  const last = x[n - 1]
  const lead = 1 - Math.trunc(taps / 2)
  for (let k = 0; k < n; k++) {
    let sum = 0
    for (let m = 0; m < taps - 1; m++) {
      const j = k + lead + m
      sum += (j < 0 ? first : j >= n ? last : x[j]) * kernel[1 + m]
    }
    out[k] = sum
  }
}

/** The control wave's analysis window: Blackman-Harris over the first half, for samples 1.. and their mirrors. */
function analysisWindow(length: number): Float64Array {
  const half = Math.trunc(length / 2)
  const w = new Float64Array(Math.max(half - 1, 0))
  for (let k = 0; k < half - 1; k++) {
    w[k] =
      Math.cos((k * 4 * Math.PI) / (length - 1)) * 0.14128 +
      (0.35875 - Math.cos((k * 2 * Math.PI) / length) * 0.48829) -
      Math.cos((k * 6 * Math.PI) / length) * 0.01168
  }
  return w
}

/** The host's float32 Blackman window of `length` samples, by position. An odd last sample stays at 1. */
function processWindow(length: number): Float32Array {
  const half = Math.trunc(length / 2)
  const w = new Float32Array(length).fill(1)
  for (let q = 0; q < half; q++) {
    const a = q * TWO_PI_F32
    const v = Math.fround(Math.cos((a + a) / length) * 0.08 + (0.42 - Math.cos(a / length) * 0.5))
    w[q] = v
    w[2 * half - 1 - q] = v
  }
  return w
}

/** The overlap-add window: a raised cosine to the resynthesis power, over the overlap count and its sum. */
function resynthesisWindow(length: number, power: number, overlays: number): Float32Array {
  const w = new Float32Array(Math.max(length, 0))
  const divisor = overlays * WINDOW_SUM[power - 1]
  for (let i = 0; i < length; i++) w[i] = (Math.cos((i / length + 0.5) * 2 * Math.PI) + 1) ** power / divisor
  return w
}

/**
 * Runs the Vocoder and returns new channels the length of `control`: `process` filtered by the spectral envelope of
 * `control`. Both inputs have the same channel count; stereo control waves are analyzed from the left channel only,
 * as in Cool Edit. Frames past either input's end read as silence.
 */
export function applyVocoder(
  control: Channels,
  process: Channels,
  settings: VocoderSettings,
  sampleRate: number,
): Float32Array[] {
  const s = clampVocoderSettings(settings)
  const ch = control.length
  const total = control[0]?.length ?? 0
  const out = control.map(() => new Float32Array(total))
  if (total === 0) return out

  const n = s.fftSize
  const overlays = s.overlays
  const hop = s.intervalFrames
  const blockLength = (hop - 2) * overlays
  const readLength = 2 * Math.trunc((hop * overlays) / 2)
  const readOffset = Math.trunc((n - readLength) / 2)
  const blockOffset = Math.trunc((n - blockLength) / 2)
  const bins = Math.trunc(n / 2)

  const cutoff = (sampleRate / s.crossoverHz / bins) * 0.2
  const taps = Math.min(Math.trunc(3 / cutoff), MAX_SMOOTHING_TAPS)
  const kernel = smoothingKernel(cutoff + cutoff, taps)
  const analysis = analysisWindow(readLength)
  const blackman = processWindow(readLength)
  const overlap = resynthesisWindow(blockLength, s.resynthesisWindow, overlays)

  const pn = Math.min(n, MAX_PROCESS_FFT)
  const pBins = Math.trunc(pn / 2)
  const outScale = Math.fround(SCALE_16 / pn)

  const modRe = new Float64Array(n)
  const modIm = new Float64Array(n)
  const levels = new Float64Array(bins)
  const smoothed = new Float64Array(bins)
  const gains = new Float32Array(bins)
  /** The process wave's block per channel, on the 16-bit scale Cool Edit works in. */
  const carrier = control.map(() => new Float32Array(n))
  /** The complex block the process FFT runs on: left in re, right (or 0) in im. Kept between blocks. */
  const pRe = new Float32Array(n)
  const pIm = new Float32Array(n)
  const fRe = new Float64Array(pn)
  const fIm = new Float64Array(pn)
  const acc = control.map(() => new Float32Array(Math.max(blockLength, 0)))

  for (let pos = 0; pos < total; pos += hop) {
    // Control wave: left channel (or mono), Blackman-Harris over the read span, then each bin's level.
    modRe.fill(0)
    modIm.fill(0)
    const voice = control[0]
    for (let j = 0; j < readLength; j++) {
      const f = pos + j
      modRe[readOffset + j] = f < voice.length ? voice[f] : 0
    }
    for (let k = 0; k < analysis.length; k++) {
      modRe[readOffset + 1 + k] *= analysis[k]
      modIm[readOffset + 1 + k] *= analysis[k]
      modRe[readOffset + readLength - 1 - k] *= analysis[k]
      modIm[readOffset + readLength - 1 - k] *= analysis[k]
    }
    modRe[readOffset] = 0
    modIm[readOffset] = 0
    hostFft(modRe, modIm, -1)
    for (let k = 0; k < bins; k++) {
      const mag = Math.sqrt(modRe[k] * modRe[k] + modIm[k] * modIm[k]) + LEVEL_FLOOR
      levels[k] = (20 * Math.log10(mag) - LEVEL_OFFSET_DB + s.amplificationDb) * s.affectLevelPercent * 0.01
    }
    smoothBins(levels, kernel, taps, smoothed)
    for (let k = 0; k < bins; k++) gains[k] = 10 ** (smoothed[k] * 0.05)

    // Process wave: the read span on the 16-bit scale, packed as one complex signal.
    for (let c = 0; c < ch; c++) {
      const buf = carrier[c]
      const src = process[c]
      if (readOffset !== 0) buf.fill(0)
      for (let j = 0; j < readLength; j++) {
        const f = pos + j
        buf[readOffset + j] = f < src.length ? src[f] * SCALE_16 : 0
      }
    }
    for (let i = 0; i < pn; i++) {
      pRe[i] = carrier[0][i] / SCALE_16
      pIm[i] = ch === 2 ? carrier[1][i] / SCALE_16 : 0
    }
    for (let q = 0; q < readLength; q++) {
      pRe[readOffset + q] *= blackman[q]
      pIm[readOffset + q] *= blackman[q]
    }
    for (let i = 0; i < pn; i++) {
      fRe[i] = pRe[i]
      fIm[i] = pIm[i]
    }
    hostFft(fRe, fIm, 1)
    for (let i = 0; i < pn; i++) {
      pRe[i] = fRe[i]
      pIm[i] = fIm[i]
    }
    // Each gain lands on bin k and bin pn - 1 - k, one off from the mirror bin pn - k, as in Cool Edit.
    for (let k = 0; k < pBins; k++) {
      pRe[k] *= gains[k]
      pIm[k] *= gains[k]
      pRe[pn - 1 - k] *= gains[k]
      pIm[pn - 1 - k] *= gains[k]
    }
    for (let i = 0; i < pn; i++) {
      fRe[i] = pRe[i]
      fIm[i] = pIm[i]
    }
    hostFft(fRe, fIm, -1)
    for (let i = 0; i < pn; i++) {
      pRe[i] = fRe[i]
      pIm[i] = fIm[i]
    }
    for (let q = 0; q < readLength; q++) {
      pRe[readOffset + q] /= blackman[q]
      pIm[readOffset + q] /= blackman[q]
    }
    for (let i = 0; i < pn; i++) {
      carrier[0][i] = outScale * pRe[i]
      if (ch === 2) carrier[1][i] = outScale * pIm[i]
    }

    // Overlap-add, write one hop, and shift the accumulator.
    const count = Math.min(hop, total - pos)
    for (let c = 0; c < ch; c++) {
      const a = acc[c]
      const buf = carrier[c]
      for (let i = 0; i < blockLength; i++) a[i] = Math.fround(overlap[i] * buf[blockOffset + i] + a[i])
      for (let i = 0; i < count; i++) out[c][pos + i] = a[i] / SCALE_16
      a.copyWithin(0, hop)
      a.fill(0, blockLength - hop)
    }
  }
  return out
}

function bad(why: string): Error {
  return new Error(`Bad Vocoder preset: ${why}`)
}

const FIELDS = 9

/**
 * Reads a Cool Edit Vocoder preset string: name, version 3, Interval Size in frames, Vocal Crossover, Overlays,
 * Resynthesis Window, a window type Cool Edit always sets to 3, Affect Level, Amplification, FFT Size, and a cache size
 * Cool Edit ignores.
 */
export function parseVocoderPreset(text: string): { name: string; params: VocoderSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 2 || tokens[1].trim() !== '3') throw bad('not a Cool Edit preset string.')
  const v = tokens.slice(2).map((t) => {
    const x = Number(t.trim())
    if (t.trim() === '' || !Number.isFinite(x)) throw bad('every field must be a number.')
    return x
  })
  if (v.length !== FIELDS) throw bad('wrong number of fields.')
  if (!(VOCODER_FFT_SIZES as readonly number[]).includes(v[7])) throw bad('unknown FFT size.')
  return {
    name,
    params: clampVocoderSettings({
      intervalFrames: v[0],
      crossoverHz: v[1],
      overlays: v[2],
      resynthesisWindow: v[3],
      affectLevelPercent: v[5],
      amplificationDb: v[6],
      fftSize: v[7],
    }),
  }
}
