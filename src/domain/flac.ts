// A FLAC encoder (RFC 9639): 16 or 24-bit audio in 4096-sample blocks, with CONSTANT, FIXED (Rice residuals)
// and VERBATIM subframes. Pure bytes, so it runs in Node tests. Sample math stays in doubles wherever a value
// can pass 31 bits, since JavaScript's bitwise operators work on 32.

import type { Audio } from './audio.ts'
import { frameCount } from './audio.ts'

const BLOCK_SAMPLES = 4096
const MAX_FIXED_ORDER = 4
const RICE_FIELD_BITS_SHORT = 4
const RICE_FIELD_BITS_LONG = 5
/** Largest parameter the 4-bit field holds; the all-ones value is an escape. */
const MAX_SHORT_RICE_PARAM = 14
/** Largest parameter the 5-bit field holds; the all-ones value is an escape. */
const MAX_LONG_RICE_PARAM = 30

/** The 20-bit STREAMINFO field's largest rate. */
const MAX_STREAMINFO_RATE_HZ = 1048575

const POW2 = Array.from({ length: 41 }, (_, i) => 2 ** i)

/** Sample rates the frame header names with a 4-bit code. */
const RATE_CODES = new Map([
  [88200, 1],
  [176400, 2],
  [192000, 3],
  [8000, 4],
  [16000, 5],
  [22050, 6],
  [24000, 7],
  [32000, 8],
  [44100, 9],
  [48000, 10],
  [96000, 11],
])

const CRC8_TABLE = new Uint8Array(256)
const CRC16_TABLE = new Uint16Array(256)
for (let i = 0; i < 256; i++) {
  let c8 = i
  let c16 = i << 8
  for (let k = 0; k < 8; k++) {
    c8 = c8 & 0x80 ? ((c8 << 1) ^ 0x07) & 0xff : (c8 << 1) & 0xff
    c16 = c16 & 0x8000 ? ((c16 << 1) ^ 0x8005) & 0xffff : (c16 << 1) & 0xffff
  }
  CRC8_TABLE[i] = c8
  CRC16_TABLE[i] = c16
}

function crc8(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0
  for (let i = from; i < to; i++) crc = CRC8_TABLE[crc ^ bytes[i]!]!
  return crc
}

function crc16(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0
  for (let i = from; i < to; i++) crc = ((crc << 8) & 0xffff) ^ CRC16_TABLE[(crc >> 8) ^ bytes[i]!]!
  return crc
}

/** Big-endian bit writer. Values go in as doubles, so a field may be up to 32 bits wide. */
class BitWriter {
  bytes = new Uint8Array(1 << 16)
  length = 0
  private acc = 0
  private accBits = 0

  /** Appends the low `count` bits (0 to 32) of the non-negative integer `value`. */
  writeBits(value: number, count: number) {
    this.acc = this.acc * POW2[count]! + value
    this.accBits += count
    while (this.accBits >= 8) {
      const shift = this.accBits - 8
      const byte = Math.floor(this.acc / POW2[shift]!)
      this.acc -= byte * POW2[shift]!
      this.accBits -= 8
      if (this.length === this.bytes.length) this.grow()
      this.bytes[this.length++] = byte
    }
  }

  /** Appends `count` zero bits, any count. */
  writeZeros(count: number) {
    for (let left = count; left > 0; left -= 24) this.writeBits(0, Math.min(left, 24))
  }

  /** Pads the current byte with zero bits. */
  align() {
    if (this.accBits > 0) this.writeBits(0, 8 - this.accBits)
  }

  private grow() {
    const next = new Uint8Array(this.bytes.length * 2)
    next.set(this.bytes)
    this.bytes = next
  }
}

/** Header fields for a sample rate: the 4-bit code, and the extra bits some codes append after the block size. */
function sampleRateFields(rateHz: number): { code: number; extraBits: number; extra: number } {
  if (!Number.isInteger(rateHz) || rateHz < 1 || rateHz > MAX_STREAMINFO_RATE_HZ)
    throw new Error(`FLAC can't store a sample rate of ${rateHz} Hz`)
  const tabled = RATE_CODES.get(rateHz)
  if (tabled !== undefined) return { code: tabled, extraBits: 0, extra: 0 }
  if (rateHz % 1000 === 0 && rateHz / 1000 <= 255) return { code: 12, extraBits: 8, extra: rateHz / 1000 }
  if (rateHz <= 65535) return { code: 13, extraBits: 16, extra: rateHz }
  if (rateHz % 10 === 0 && rateHz / 10 <= 65535) return { code: 14, extraBits: 16, extra: rateHz / 10 }
  // Code 0: the decoder takes the rate from STREAMINFO.
  return { code: 0, extraBits: 0, extra: 0 }
}

/** Frame number in the UTF-8-like coding: one byte up to 127, then a lead byte and 6-bit continuation bytes. */
function writeFrameNumber(w: BitWriter, n: number) {
  if (n < 0x80) {
    w.writeBits(n, 8)
    return
  }
  let extra = 1
  while (extra < 6 && n >= POW2[5 * extra + 6]!) extra++
  const lead = (0xff00 >> (extra + 1)) & 0xff
  w.writeBits(lead | Math.floor(n / POW2[6 * extra]!), 8)
  for (let i = extra - 1; i >= 0; i--) w.writeBits(0x80 | (Math.floor(n / POW2[6 * i]!) % 64), 8)
}

/** Scratch buffers for one block: the samples, then each order of successive differences. */
interface Scratch {
  diffs: Int32Array[]
}

/** Quantizes `count` samples of one channel from `from` into `out` at the FLAC bit depth. */
function quantizeBlock(src: Float32Array, from: number, count: number, scale: number, out: Int32Array) {
  const max = scale - 1
  const min = -scale
  for (let i = 0; i < count; i++) {
    const v = Math.round(src[from + i]! * scale)
    // NaN fails both comparisons and falls through to 0.
    out[i] = v > max ? max : v < min ? min : v === v ? v : 0
  }
}

/** Bits a Rice-coded run takes: each sample's remainder and stop bit, plus its quotient in unary. */
function riceBits(residuals: Int32Array, from: number, count: number, k: number): number {
  let bits = count * (k + 1)
  for (let i = from; i < from + count; i++) {
    const r = residuals[i]!
    // Order-4 residuals of 24-bit audio stay under 2^30 after zigzag, so a 32-bit shift is exact here.
    bits += (r >= 0 ? r * 2 : -r * 2 - 1) >>> k
  }
  return bits
}

function writeSubframe(w: BitWriter, samples: Int32Array, n: number, bps: number, scratch: Scratch) {
  let constant = true
  for (let i = 1; i < n; i++) {
    if (samples[i] !== samples[0]) {
      constant = false
      break
    }
  }
  const writeSigned = (v: number) => w.writeBits(v < 0 ? v + POW2[bps]! : v, bps)
  if (constant) {
    w.writeBits(0, 8)
    writeSigned(samples[0] ?? 0)
    return
  }

  // Successive differences: diffs[m][i] is the order-m residual of sample i, valid from i = m.
  const maxOrder = Math.min(MAX_FIXED_ORDER, n - 1)
  const { diffs } = scratch
  diffs[0]!.set(samples.subarray(0, n))
  let order = 0
  let bestAbs = Infinity
  for (let m = 0; m <= maxOrder; m++) {
    const d = diffs[m]!
    if (m > 0) {
      const prev = diffs[m - 1]!
      for (let i = m; i < n; i++) d[i] = prev[i]! - prev[i - 1]!
    }
    let sum = 0
    for (let i = m; i < n; i++) sum += Math.abs(d[i]!)
    if (sum < bestAbs) {
      bestAbs = sum
      order = m
    }
  }

  // Zigzag sum fixes the search window for the Rice parameter; the exact bit counts pick within it.
  const res = diffs[order]!
  const count = n - order
  let sumU = 0
  for (let i = order; i < n; i++) sumU += res[i]! >= 0 ? res[i]! * 2 : -res[i]! * 2 - 1
  const mean = sumU / count
  const estimate = mean < 1 ? 0 : Math.floor(Math.log2(mean))
  let k = 0
  let bestBits = Infinity
  for (let cand = Math.max(0, estimate - 1); cand <= Math.min(MAX_LONG_RICE_PARAM, estimate + 1); cand++) {
    const bits = riceBits(res, order, count, cand)
    if (bits < bestBits) {
      bestBits = bits
      k = cand
    }
  }
  const longMethod = k > MAX_SHORT_RICE_PARAM
  const fixedBits = 8 + order * bps + 2 + 4 + (longMethod ? RICE_FIELD_BITS_LONG : RICE_FIELD_BITS_SHORT) + bestBits
  const verbatimBits = 8 + n * bps

  if (verbatimBits <= fixedBits) {
    w.writeBits(1 << 1, 8)
    for (let i = 0; i < n; i++) writeSigned(samples[i]!)
    return
  }

  w.writeBits((8 + order) << 1, 8)
  for (let i = 0; i < order; i++) writeSigned(samples[i]!)
  w.writeBits(longMethod ? 1 : 0, 2)
  w.writeBits(0, 4)
  w.writeBits(k, longMethod ? RICE_FIELD_BITS_LONG : RICE_FIELD_BITS_SHORT)
  const unit = POW2[k]!
  for (let i = order; i < n; i++) {
    const r = res[i]!
    const u = r >= 0 ? r * 2 : -r * 2 - 1
    const q = u >>> k
    const rem = u - q * unit
    if (q + k + 1 <= 32) {
      w.writeBits(unit + rem, q + k + 1)
    } else {
      w.writeZeros(q)
      w.writeBits(unit + rem, k + 1)
    }
  }
}

function writeFrame(
  w: BitWriter,
  frameNumber: number,
  channels: Int32Array[],
  n: number,
  rateHz: number,
  bps: number,
  scratch: Scratch,
) {
  const start = w.length
  const rate = sampleRateFields(rateHz)
  const sizeCode = n === BLOCK_SAMPLES ? 12 : n <= 256 ? 6 : 7
  w.writeBits(0xfff8, 16)
  w.writeBits(sizeCode, 4)
  w.writeBits(rate.code, 4)
  w.writeBits(channels.length - 1, 4)
  w.writeBits(bps === 16 ? 4 : 6, 3)
  w.writeBits(0, 1)
  writeFrameNumber(w, frameNumber)
  if (sizeCode === 6) w.writeBits(n - 1, 8)
  else if (sizeCode === 7) w.writeBits(n - 1, 16)
  if (rate.extraBits) w.writeBits(rate.extra, rate.extraBits)
  w.writeBits(crc8(w.bytes, start, w.length), 8)
  for (const samples of channels) writeSubframe(w, samples, n, bps, scratch)
  w.align()
  w.writeBits(crc16(w.bytes, start, w.length), 16)
}

/**
 * Encodes `audio` as a FLAC stream. Depths 8 and 16 become 16-bit FLAC and float becomes 24-bit; samples round
 * to the nearest step, clip at full scale, and NaN becomes 0. The MD5 field is left at zero, which means unknown.
 */
export function encodeFlac(audio: Audio): Uint8Array {
  const { format, data } = audio
  const channelCount = data.length
  if (channelCount < 1 || channelCount > 2) throw new Error('FLAC export needs one or two channels')
  const totalSamples = frameCount(data)
  const bps = format.bits === 32 ? 24 : 16
  const scale = POW2[bps - 1]!
  sampleRateFields(format.sampleRate)

  const w = new BitWriter()
  for (const c of 'fLaC') w.writeBits(c.charCodeAt(0), 8)
  w.writeBits(0x80, 8)
  w.writeBits(34, 24)
  w.writeBits(BLOCK_SAMPLES, 16)
  w.writeBits(BLOCK_SAMPLES, 16)
  w.writeBits(0, 24)
  w.writeBits(0, 24)
  w.writeBits(format.sampleRate, 20)
  w.writeBits(channelCount - 1, 3)
  w.writeBits(bps - 1, 5)
  w.writeBits(Math.floor(totalSamples / POW2[32]!), 4)
  w.writeBits(totalSamples % POW2[32]!, 32)
  w.writeZeros(128)

  const scratch: Scratch = { diffs: Array.from({ length: MAX_FIXED_ORDER + 1 }, () => new Int32Array(BLOCK_SAMPLES)) }
  const ints = data.map(() => new Int32Array(BLOCK_SAMPLES))
  for (let at = 0, frame = 0; at < totalSamples; at += BLOCK_SAMPLES, frame++) {
    const n = Math.min(BLOCK_SAMPLES, totalSamples - at)
    data.forEach((src, c) => quantizeBlock(src, at, n, scale, ints[c]!))
    writeFrame(w, frame, ints, n, format.sampleRate, bps, scratch)
  }
  return w.bytes.slice(0, w.length)
}
