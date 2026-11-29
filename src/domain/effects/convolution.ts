import type { Channels } from '../audio.ts'
import { hostFft } from '../fft.ts'
import type { Convolver } from './fft-filter.ts'

/**
 * Cool Edit's Convolution: the impulse's samples, interleaved when it is stereo. `frames` is their count per
 * channel. The values are gains, so a single 1 at frame 0 passes the audio through.
 */
export interface ConvolutionImpulse {
  channels: 1 | 2
  samples: Float64Array
}

/** The Global Settings box: Volume in % and Shift in ms. A positive Shift moves the output earlier. */
export interface ConvolutionSettings {
  volumePercent: number
  shiftMs: number
}

export const convolutionDefaults: ConvolutionSettings = { volumePercent: 100, shiftMs: 0 }

/** The convolver takes at most this many impulse frames and drops the rest. */
export const CONVOLUTION_MAX_IMPULSE_FRAMES = 0x66666

/** The largest impulse value a file or preset may hold, so the output stays finite. */
export const CONVOLUTION_MAX_SAMPLE = 1e9

/** The impulse buffer never has fewer frames than this once anything is added to it. */
const CONVOLUTION_MIN_IMPULSE_FRAMES = 16

/** Add Echo's FIR Size range. Cool Edit doesn't cap it; the cap keeps the FFT within reach. */
export const CONVOLUTION_MAX_FIR = 65535

/** Add Sel.'s smallest "Scaled by 1/" value, as the dialog holds it. */
export const CONVOLUTION_MIN_SCALE = 0.01

const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback)

export function clampConvolution(p: ConvolutionSettings): ConvolutionSettings {
  return {
    volumePercent: finite(p.volumePercent, convolutionDefaults.volumePercent),
    shiftMs: finite(p.shiftMs, convolutionDefaults.shiftMs),
  }
}

export const impulseFrames = (impulse: ConvolutionImpulse): number =>
  Math.floor(impulse.samples.length / impulse.channels)

export const emptyImpulse = (channels: 1 | 2 = 1): ConvolutionImpulse => ({ channels, samples: new Float64Array(0) })

/** Frames for a delay in ms, as the dialog converts its Delay field. */
export const convolutionDelayFrames = (ms: number, sampleRate: number): number =>
  Math.trunc(sampleRate * finite(ms, 0) * 0.001)

/** The buffer grows to `needed` frames (at least 16) and never shrinks. */
function grow(impulse: ConvolutionImpulse, needed: number): ConvolutionImpulse {
  const frames = Math.max(needed, CONVOLUTION_MIN_IMPULSE_FRAMES)
  if (impulseFrames(impulse) >= frames && impulse.samples.length > 0)
    return { ...impulse, samples: impulse.samples.slice() }
  const samples = new Float64Array(frames * impulse.channels)
  samples.set(impulse.samples.subarray(0, impulseFrames(impulse) * impulse.channels))
  return { channels: impulse.channels, samples }
}

/**
 * The Mono and Stereo buttons. Stereo to mono averages the two sides, mono to stereo copies the one side to both.
 */
export function setImpulseChannels(impulse: ConvolutionImpulse, channels: 1 | 2): ConvolutionImpulse {
  if (impulse.channels === channels) return impulse
  const n = impulseFrames(impulse)
  const s = impulse.samples
  const out = new Float64Array(n * channels)
  for (let i = 0; i < n; i++) {
    if (channels === 1) out[i] = (s[2 * i + 1] + s[2 * i]) * 0.5
    else out[2 * i] = out[2 * i + 1] = s[i]
  }
  return { channels, samples: out }
}

/** Add Echo's settings. Gains are fractions (1 = 100 %). A mono impulse uses only `left`. */
export interface ConvolutionEcho {
  delayFrames: number
  firSize: number
  minHz: number
  maxHz: number
  left: number
  right: number
}

function clampConvolutionEcho(e: ConvolutionEcho): ConvolutionEcho {
  const fir = Math.trunc(finite(e.firSize, 1))
  return {
    delayFrames: Math.min(Math.max(Math.trunc(finite(e.delayFrames, 0)), 0), CONVOLUTION_MAX_IMPULSE_FRAMES),
    firSize: Math.min(Math.max(fir, 1), CONVOLUTION_MAX_FIR),
    minHz: Math.max(finite(e.minHz, 0), 0),
    maxHz: Math.max(finite(e.maxHz, 0), 0),
    left: finite(e.left, 0),
    right: finite(e.right, 0),
  }
}

/**
 * The windowed band-pass FIR of one Add Echo channel, from tap 0 (the centre) out: the ideal band's bins set to 1,
 * bin 0 copied from bin 1, the host FFT's inverse divided by its size, then a Blackman-Harris window over
 * `fir - 1`.
 */
function echoTaps(fir: number, minHz: number, maxHz: number, sampleRate: number): Float64Array {
  const size = 2 ** Math.trunc(Math.log2(1.5 * (fir - 1)) + 1)
  const half = size / 2
  const bin = (hz: number) => Math.min(Math.max(half - Math.trunc((size * hz) / sampleRate), 0), half)
  const lo = bin(maxHz)
  const hi = bin(minHz)
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let i = 0; i < hi - lo; i++) {
    re[half + lo + i] = 1
    re[half - lo - i] = 1
  }
  re[0] = re[1]
  hostFft(re, im, -1)
  const centre = (fir - 1) / 2
  const taps = new Float64Array(centre + 1)
  for (let i = 0; i <= centre; i++) {
    const n = centre + i
    const w =
      0.14128 * Math.cos((n * 12.566370614359172) / (fir - 1)) +
      (0.35875 - 0.48829 * Math.cos((n * 6.283185307179586) / (fir - 1))) -
      0.01168 * Math.cos((n * 18.84955592153876) / (fir - 1))
    taps[i] = w * (re[i] / size)
  }
  return taps
}

/**
 * Add Echo >>: a tick, or a band-passed echo, added at `delayFrames`. It is a tick when FIR Size is 1 or the band
 * is 0 Hz to Nyquist or more. Otherwise the FIR (an even size drops by one) is centred on the delay, and taps that
 * would fall before frame 0 are dropped. Min and Max swap when Max is the lower.
 */
export function addConvolutionEcho(
  impulse: ConvolutionImpulse,
  echo: ConvolutionEcho,
  sampleRate: number,
): ConvolutionImpulse {
  const e = clampConvolutionEcho(echo)
  const minHz = Math.min(e.minHz, e.maxHz)
  const maxHz = Math.max(e.minHz, e.maxHz)
  const fir = e.firSize % 2 === 0 ? e.firSize - 1 : e.firSize
  const d = e.delayFrames
  const ch = impulse.channels
  const gains = ch === 2 ? [e.left, e.right] : [e.left]
  if (fir === 1 || (minHz === 0 && sampleRate * 0.5 <= maxHz)) {
    const out = grow(impulse, d + 1)
    gains.forEach((g, c) => (out.samples[d * ch + c] += g))
    return out
  }
  const centre = (fir - 1) / 2
  const out = grow(impulse, centre + 1 + d)
  const taps = echoTaps(fir, minHz, maxHz, sampleRate)
  const s = out.samples
  gains.forEach((g, c) => {
    for (let i = 0; i <= centre; i++) {
      const v = taps[i] * g
      s[(d + i) * ch + c] += v
      if (i !== 0 && i <= d) s[(d - i) * ch + c] += v
    }
  })
  return out
}

/**
 * Add Sel. >>: the selection scaled by `left / scale` (and `right / scale`), added from `delayFrames` in float32.
 * Frames that would land before frame 0 are dropped. A stereo selection into a mono impulse adds L + R, not their
 * average. A mono selection into a stereo impulse adds both gains to the left side and leaves the right alone, as
 * Cool Edit does. The buffer grows to the selection's length plus the delay.
 */
export function addConvolutionSelection(
  impulse: ConvolutionImpulse,
  selection: Channels,
  delayFrames: number,
  scale: number,
  left: number,
  right: number,
): ConvolutionImpulse {
  const n = selection[0]?.length ?? 0
  const d = Math.min(Math.trunc(finite(delayFrames, 0)), CONVOLUTION_MAX_IMPULSE_FRAMES)
  const sc = Math.max(finite(scale, 1), CONVOLUTION_MIN_SCALE)
  const gl = Math.fround(finite(left, 0) / sc)
  const gr = Math.fround(finite(right, 0) / sc)
  const out = grow(impulse, n + d)
  const s = out.samples
  const [l, r] = selection
  const add = (at: number, v: number) => (s[at] = Math.fround(v + Math.fround(s[at])))
  for (let i = Math.max(0, -d); i < n; i++) {
    const at = d + i
    if (impulse.channels === 1) add(at, Math.fround(r === undefined ? l[i] : Math.fround(r[i] + l[i])) * gl)
    else if (r === undefined) {
      add(at * 2, Math.fround(l[i] * gl))
      add(at * 2, Math.fround(l[i] * gr))
    } else {
      add(at * 2, Math.fround(l[i] * gl))
      add(at * 2 + 1, Math.fround(r[i] * gr))
    }
  }
  return out
}

/**
 * The impulse a batch run builds when no impulse file is set: eight band-passed echoes at FIR Size 180, from a
 * 0 to rate/200 Hz low pass at frame 100, then bands rate/d to 2 rate/d for d = 200, 100, 50, 25, 12, 6 and 3,
 * each rate/200 frames after the last, at 100 % on both sides.
 */
export function defaultConvolutionImpulse(sampleRate: number, channels: 1 | 2 = 1): ConvolutionImpulse {
  let impulse = emptyImpulse(channels)
  let delay = 100
  for (let div = 400; div > 2; div = Math.trunc(div / 2)) {
    const lo = sampleRate / div
    impulse = addConvolutionEcho(
      impulse,
      { delayFrames: delay, firSize: 180, minHz: div === 400 ? 0 : lo, maxHz: lo + lo, left: 1, right: 1 },
      sampleRate,
    )
    delay += Math.trunc(sampleRate / 200)
  }
  return impulse
}

const IMPF = 0x66706d69
const RIFF = 0x46464952
const SFPI = 0x50494653
const FMT = 0x20746d66

/**
 * Reads an impulse file, as Load... does: Cool Edit's `.imp` (`impf`, frames, flags, data offset, then float64
 * frames, flag 1 mono, 2 stereo, 4 required) or a RIFF `SFPI` file of 16-bit stereo frames. Either way the
 * impulse gets one zero frame more than the file holds (at least 16 in all). Missing bytes read as zeros. Returns
 * null for anything else, or for a `.imp` value that isn't finite or is over `CONVOLUTION_MAX_SAMPLE`.
 */
export function parseImpulseFile(bytes: Uint8Array): ConvolutionImpulse | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (at: number) => (at + 4 <= bytes.byteLength ? view.getUint32(at, true) : 0)
  const magic = u32(0)
  if (magic === RIFF) {
    if (u32(8) !== SFPI || u32(12) !== FMT) return null
    const a = u32(16)
    const b = u32(20)
    const count = ((a - b) >>> 0) >>> 2
    if (count + 1 > CONVOLUTION_MAX_IMPULSE_FRAMES) return null
    const out = grow(emptyImpulse(2), count + 1)
    const start = b + 0x18
    for (let i = 0; i < count * 2; i++) {
      const at = start + i * 2
      if (at + 2 > bytes.byteLength) break
      out.samples[i] = view.getInt16(at, true) * 3.0517578125e-5
    }
    return out
  }
  if (magic !== IMPF) return null
  const frames = u32(4)
  const flags = u32(8)
  const offset = u32(12)
  if ((flags & 4) === 0 || frames + 1 > CONVOLUTION_MAX_IMPULSE_FRAMES) return null
  const channels: 1 | 2 = (flags & 1) !== 0 ? 1 : (flags & 2) !== 0 ? 2 : 1
  const out = grow(emptyImpulse(channels), frames + 1)
  const values = (flags & 3) === 0 ? 0 : frames * channels
  for (let i = 0; i < values; i++) {
    const at = offset + i * 8
    if (at + 8 > bytes.byteLength) break
    const x = view.getFloat64(at, true)
    if (!Number.isFinite(x) || Math.abs(x) > CONVOLUTION_MAX_SAMPLE) return null
    out.samples[i] = x
  }
  return out
}

/** Save...: the `.imp` bytes of the impulse, every frame as float64. */
export function encodeImpulseFile(impulse: ConvolutionImpulse): Uint8Array {
  const frames = impulseFrames(impulse)
  const out = new Uint8Array(16 + frames * impulse.channels * 8)
  const view = new DataView(out.buffer)
  view.setUint32(0, IMPF, true)
  view.setUint32(4, frames, true)
  view.setUint32(8, impulse.channels === 1 ? 5 : 6, true)
  view.setUint32(12, 16, true)
  for (let i = 0; i < frames * impulse.channels; i++) view.setFloat64(16 + i * 8, impulse.samples[i], true)
  return out
}

/**
 * The convolver's coefficients for output channel `c`, in float32 and times Volume. A mono impulse serves every
 * channel. A stereo impulse runs left on left and right on right, but on mono audio the convolver reads the
 * interleaved buffer as one mono impulse of the same frame count.
 */
function coefficients(impulse: ConvolutionImpulse, frames: number, audioChannels: number, c: number, gain: number) {
  const h = new Float32Array(frames)
  const s = impulse.samples
  const stride = impulse.channels === 2 && audioChannels === 2 ? 2 : 1
  const at = stride === 2 ? c : 0
  for (let k = 0; k < frames; k++) h[k] = Math.fround(s[k * stride + at]) * gain
  return h
}

/**
 * Convolves each channel with the impulse and returns the new channels, the length of the input. Output frame p is
 * the sum of h[k] times input frame p + shift - k, with silence before the selection and past its end. A negative
 * Shift leaves the first |shift| frames dry and feeds output back into the frames still to be read (`convolveAhead`).
 * With no impulse the audio is left alone.
 */
export async function applyConvolution(
  data: Channels,
  settings: ConvolutionSettings,
  impulse: ConvolutionImpulse | null,
  sampleRate: number,
  convolve: Convolver,
): Promise<Channels> {
  const p = clampConvolution(settings)
  const n = data[0]?.length ?? 0
  const frames = impulse ? Math.min(impulseFrames(impulse), CONVOLUTION_MAX_IMPULSE_FRAMES) : 0
  if (!impulse || frames === 0 || n === 0 || data.length > 2) return data
  const gain = Math.fround(p.volumePercent * 0.01)
  const shift = Math.trunc(sampleRate * p.shiftMs * 0.001)
  return Promise.all(
    data.map(async (x, c) => {
      const h = coefficients(impulse, frames, data.length, c, gain)
      if (shift >= 0) return convolve(x, h, shift)
      return convolveAhead(x, h, -shift, data.length === 1 ? 2 : 1, convolve)
    }),
  )
}

/**
 * Cool Edit's convolver reads blocks of FFT size minus the impulse frames. Its FFT size is 256 under 256 frames,
 * else the power of 2 at or over twice the frames, doubled when that is under 2.2 times the frames.
 */
export function convolverBlockFrames(frames: number): number {
  if (frames < 256) return 256 - frames
  let size = 2 ** Math.ceil(Math.log2(2 * frames))
  if (size < frames * 2.2) size *= 2
  return size - frames
}

/**
 * A negative Shift of `ahead` frames, as Cool Edit runs it in place. Each pass reads `blocks` blocks (two on mono
 * audio, one on stereo), then writes each block's output `ahead` frames past where it was read. Those writes land on
 * frames the next pass reads, so later blocks convolve frames that are already wet. The first `ahead` frames stay dry.
 */
async function convolveAhead(x: Float32Array, h: Float32Array, ahead: number, blocks: number, convolve: Convolver) {
  const n = x.length
  const taps = h.length
  const block = convolverBlockFrames(taps)
  const buf = x.slice()
  const read = new Float32Array(n)
  for (let r = 0; r < n - ahead; r += block * blocks) {
    const end = Math.min(r + block * blocks, n)
    read.set(buf.subarray(r, end), r)
    for (let b = r; b < r + block * blocks; b += block) {
      const from = b + ahead
      if (from >= n) break
      const count = Math.min(block, n - from)
      const lo = b - (taps - 1)
      const seg = new Float32Array(count + taps - 1)
      const s0 = Math.max(lo, 0)
      seg.set(read.subarray(s0, Math.min(b + count, n)), s0 - lo)
      const wet = await convolve(seg, h, taps - 1)
      buf.set(wet.subarray(0, count), from)
    }
  }
  return buf
}
