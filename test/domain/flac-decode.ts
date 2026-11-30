// A small FLAC decoder for tests. It reads only what `encodeFlac` writes: independent channels, fixed-blocksize
// frames, and CONSTANT, VERBATIM and FIXED subframes with Rice residuals. It checks both CRCs.

export interface DecodedFlac {
  sampleRate: number
  channels: number
  bitsPerSample: number
  totalSamples: number
  md5: Uint8Array
  minBlockSize: number
  maxBlockSize: number
  /** Decoded integer samples, one array per channel. */
  samples: Int32Array[]
  /** Samples per frame, in stream order. */
  blockSizes: number[]
  /** How many subframes of each kind the stream holds, and how many used the 5-bit Rice parameter method. */
  stats: { constant: number; verbatim: number; fixed: number; rice5: number }
}

const pow2 = (n: number) => 2 ** n

function crc8(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0
  for (let i = from; i < to; i++) {
    crc ^= bytes[i]!
    for (let k = 0; k < 8; k++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff
  }
  return crc
}

function crc16(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0
  for (let i = from; i < to; i++) {
    crc ^= bytes[i]! << 8
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}

class BitReader {
  bytes: Uint8Array
  pos = 0

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  readBits(count: number): number {
    let value = 0
    let left = count
    while (left > 0) {
      const index = Math.floor(this.pos / 8)
      if (index >= this.bytes.length) throw new Error('read past the end of the stream')
      const offset = this.pos % 8
      const take = Math.min(8 - offset, left)
      const bits = (this.bytes[index]! >> (8 - offset - take)) & ((1 << take) - 1)
      value = value * pow2(take) + bits
      this.pos += take
      left -= take
    }
    return value
  }

  readSigned(count: number): number {
    const v = this.readBits(count)
    return v >= pow2(count - 1) ? v - pow2(count) : v
  }

  align() {
    this.pos = Math.ceil(this.pos / 8) * 8
  }
}

const SAMPLE_RATES: Record<number, number> = {
  1: 88200,
  2: 176400,
  3: 192000,
  4: 8000,
  5: 16000,
  6: 22050,
  7: 24000,
  8: 32000,
  9: 44100,
  10: 48000,
  11: 96000,
}

function readFrameNumber(r: BitReader): number {
  const first = r.readBits(8)
  if (first < 0x80) return first
  let extra = 0
  while (first & (0x80 >> (extra + 1))) extra++
  let value = first & (0x7f >> (extra + 1))
  for (let i = 0; i < extra; i++) {
    const b = r.readBits(8)
    if ((b & 0xc0) !== 0x80) throw new Error('bad frame number continuation byte')
    value = value * 64 + (b & 0x3f)
  }
  return value
}

/** Decodes a stream written by `encodeFlac` and throws on anything outside that subset or on a CRC mismatch. */
export function decodeFlac(bytes: Uint8Array): DecodedFlac {
  const r = new BitReader(bytes)
  if (String.fromCharCode(r.readBits(8), r.readBits(8), r.readBits(8), r.readBits(8)) !== 'fLaC')
    throw new Error('missing fLaC marker')
  const blockHeader = r.readBits(8)
  if (blockHeader !== 0x80) throw new Error(`first block must be STREAMINFO and last, got ${blockHeader}`)
  if (r.readBits(24) !== 34) throw new Error('STREAMINFO length is not 34')
  const minBlockSize = r.readBits(16)
  const maxBlockSize = r.readBits(16)
  r.readBits(24)
  r.readBits(24)
  const sampleRate = r.readBits(20)
  const channels = r.readBits(3) + 1
  const bitsPerSample = r.readBits(5) + 1
  const totalSamples = r.readBits(4) * pow2(32) + r.readBits(32)
  const md5 = new Uint8Array(16)
  for (let i = 0; i < 16; i++) md5[i] = r.readBits(8)

  const samples = Array.from({ length: channels }, () => new Int32Array(totalSamples))
  const blockSizes: number[] = []
  const stats = { constant: 0, verbatim: 0, fixed: 0, rice5: 0 }
  let done = 0
  let frameIndex = 0
  while (done < totalSamples) {
    const start = r.pos / 8
    if (r.readBits(16) !== 0xfff8) throw new Error('bad frame sync')
    const sizeCode = r.readBits(4)
    const rateCode = r.readBits(4)
    const channelCode = r.readBits(4)
    const sizeBitsCode = r.readBits(3)
    if (r.readBits(1) !== 0) throw new Error('reserved bit set')
    if (channelCode !== channels - 1) throw new Error(`channel assignment ${channelCode}`)
    const bps = sizeBitsCode === 4 ? 16 : sizeBitsCode === 6 ? 24 : 0
    if (bps !== bitsPerSample) throw new Error(`sample size code ${sizeBitsCode}`)
    if (readFrameNumber(r) !== frameIndex) throw new Error(`frame number out of order at frame ${frameIndex}`)
    let n: number
    if (sizeCode === 12) n = 4096
    else if (sizeCode === 6) n = r.readBits(8) + 1
    else if (sizeCode === 7) n = r.readBits(16) + 1
    else throw new Error(`block size code ${sizeCode}`)
    let rate: number
    if (rateCode === 12) rate = r.readBits(8) * 1000
    else if (rateCode === 13) rate = r.readBits(16)
    else if (rateCode === 14) rate = r.readBits(16) * 10
    else if (rateCode === 0) rate = sampleRate
    else rate = SAMPLE_RATES[rateCode] ?? 0
    if (rate !== sampleRate) throw new Error(`frame rate ${rate} differs from STREAMINFO ${sampleRate}`)
    const headerEnd = r.pos / 8
    if (r.readBits(8) !== crc8(bytes, start, headerEnd)) throw new Error('frame header CRC-8 mismatch')
    if (n > maxBlockSize) throw new Error('frame is longer than the maximum block size')
    if (done + n > totalSamples) throw new Error('frames hold more samples than STREAMINFO says')

    for (let c = 0; c < channels; c++) samples[c]!.set(subframe(r, n, bps, stats), done)
    r.align()
    const end = r.pos / 8
    if (r.readBits(16) !== crc16(bytes, start, end)) throw new Error('frame CRC-16 mismatch')
    blockSizes.push(n)
    done += n
    frameIndex++
  }
  if (r.pos / 8 !== bytes.length) throw new Error('bytes left after the last frame')
  return {
    sampleRate,
    channels,
    bitsPerSample,
    totalSamples,
    md5,
    minBlockSize,
    maxBlockSize,
    samples,
    blockSizes,
    stats,
  }
}

function subframe(r: BitReader, n: number, bps: number, stats: DecodedFlac['stats']): Int32Array {
  if (r.readBits(1) !== 0) throw new Error('subframe padding bit set')
  const type = r.readBits(6)
  if (r.readBits(1) !== 0) throw new Error('wasted bits are not used')
  const out = new Int32Array(n)
  if (type === 0) {
    stats.constant++
    out.fill(r.readSigned(bps))
  } else if (type === 1) {
    stats.verbatim++
    for (let i = 0; i < n; i++) out[i] = r.readSigned(bps)
  } else if (type >= 8 && type <= 12) {
    stats.fixed++
    const order = type - 8
    if (order > n) throw new Error('predictor order exceeds block size')
    for (let i = 0; i < order; i++) out[i] = r.readSigned(bps)
    const method = r.readBits(2)
    if (method > 1) throw new Error(`Rice method ${method}`)
    if (method === 1) stats.rice5++
    const partitionOrder = r.readBits(4)
    const partitions = pow2(partitionOrder)
    let at = order
    for (let p = 0; p < partitions; p++) {
      const k = r.readBits(method === 0 ? 4 : 5)
      if (k === (method === 0 ? 15 : 31)) throw new Error('escaped Rice partition')
      const count = Math.floor(n / partitions) - (p === 0 ? order : 0)
      for (let i = 0; i < count; i++) {
        let q = 0
        while (r.readBits(1) === 0) q++
        const u = q * pow2(k) + r.readBits(k)
        const residual = u % 2 === 0 ? u / 2 : -(u + 1) / 2
        out[at] = residual + predict(out, at, order)
        at++
      }
    }
    if (at !== n) throw new Error('residual count does not fill the block')
  } else {
    throw new Error(`subframe type ${type}`)
  }
  return out
}

function predict(x: Int32Array, i: number, order: number): number {
  if (order === 0) return 0
  if (order === 1) return x[i - 1]!
  if (order === 2) return 2 * x[i - 1]! - x[i - 2]!
  if (order === 3) return 3 * x[i - 1]! - 3 * x[i - 2]! + x[i - 3]!
  return 4 * x[i - 1]! - 6 * x[i - 2]! + 4 * x[i - 3]! - x[i - 4]!
}
