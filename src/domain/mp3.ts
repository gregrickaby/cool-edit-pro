// An MPEG-1 Layer III (MP3) encoder written from ISO/IEC 11172-3: constant 192 kbps, 32, 44.1 or 48 kHz, mono or
// plain stereo, long blocks only, flat scalefactors, and no bit reservoir, so every frame stands alone. Each
// granule's global gain is the smallest one whose Huffman bits fit what the frame has left. The first frame is
// an Info frame (the CBR form of the Xing header) with the LAME tag extension that carries the encoder delay and
// padding, so a player can trim the stream to the original length. Pure bytes, so it runs in Node tests.

import type { Audio } from './audio.ts'
import { frameCount } from './audio.ts'
import { GRANULE_SAMPLES, type ChannelFilterbank, analyzeGranule, createChannelFilterbank } from './mp3-filterbank.ts'
import {
  type HuffmanTable,
  BITRATE_192_INDEX,
  BITRATE_KBPS,
  COUNT1_TABLE_A,
  COUNT1_TABLE_B,
  HUFFMAN_TABLES,
  MPEG1_RATES,
} from './mp3-tables.ts'

export const SAMPLES_PER_FRAME = 2 * GRANULE_SAMPLES
/** Samples a standard decoder's synthesis filterbank adds: the player removes these itself. */
export const DECODER_DELAY_SAMPLES = 529
/** Samples of lead this encoder adds beyond the decoder's own delay, measured by decoding an impulse; written into the tag. */
export const ENCODER_DELAY_SAMPLES = 528

/** Written into the tag's 9-byte encoder field. Players only honour the delay and padding when it starts with LAME. */
const ENCODER_TAG = 'LAME3.100'

const MAX_QUANT = 8191 + 15
const MAX_PLAIN_VALUE = 15
const LINE_COUNT = GRANULE_SAMPLES
const BANDS = 22
const EDGES = BANDS + 1
const INFINITE_BITS = 1e9
const HEADER_BYTES = 4
const XING_OFFSET_IN_TAG = 0
const LAME_OFFSET_IN_TAG = 120
const MAX_PART23_BITS = 4095

/** Linbits of each table, and the largest value each can code. */
const LINBITS = HUFFMAN_TABLES.map((t) => t?.linbits ?? 0)
const CAPACITY = HUFFMAN_TABLES.map((t) => (t ? (t.linbits ? 15 + 2 ** t.linbits - 1 : t.size - 1) : -1))

/** The 16 x 16 code sets that tables 16 to 23 and 24 to 31 share, flattened for the bit counter. */
const CORE_A = HUFFMAN_TABLES[16]!
const CORE_B = HUFFMAN_TABLES[24]!
/** Tables 1 to 15 that have no linbits, in the order the bit counter tries them. */
const PLAIN_TABLES = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15]
const COUNT1_A_LENGTHS = Uint8Array.from(COUNT1_TABLE_A.lengths)
const COUNT1_B_LENGTH = COUNT1_TABLE_B.lengths[0]!

/** Tables worth trying for a region whose largest value is at most the index (0 to 15). */
const SMALL_CANDIDATES: readonly (readonly number[])[] = Array.from({ length: 16 }, (_, max) => {
  if (max === 0) return [0]
  if (max === 1) return [1]
  if (max === 2) return [2, 3]
  if (max === 3) return [5, 6]
  if (max <= 5) return [7, 8, 9]
  if (max <= 7) return [10, 11, 12]
  return [13, 15, 16, 24]
})

/** Smallest-linbits table in `from..from + 7` that holds `max`, or -1. */
function escapeTable(from: number, max: number): number {
  for (let t = from; t < from + 8; t++) if (CAPACITY[t]! >= max) return t
  return -1
}

/** The quantiser's step for each global gain: 2^(-3 (gain - 210) / 16), the inverse of the decoder's 2^((gain - 210) / 4) on |x|^0.75. */
const GAIN_SCALE = Float64Array.from({ length: 256 }, (_, g) => 2 ** (-0.1875 * (g - 210)))

const CRC16_TABLE = new Uint16Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1
  CRC16_TABLE[i] = c
}

function crc16(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0
  for (let i = from; i < to; i++) crc = (crc >>> 8) ^ CRC16_TABLE[(crc ^ bytes[i]!) & 0xff]!
  return crc
}

/** Writes bits, most significant first, into a zeroed byte array at a bit position. */
class BitSink {
  bytes: Uint8Array
  position: number

  constructor(bytes: Uint8Array, bytePosition: number) {
    this.bytes = bytes
    this.position = bytePosition * 8
  }

  /** ORs the low `count` bits (0 to 24) of `value` in at the current position. */
  put(value: number, count: number) {
    let remaining = count
    let pos = this.position
    while (remaining > 0) {
      const free = 8 - (pos & 7)
      const take = remaining < free ? remaining : free
      const bits = (value >>> (remaining - take)) & ((1 << take) - 1)
      this.bytes[pos >> 3]! |= bits << (free - take)
      pos += take
      remaining -= take
    }
    this.position = pos
  }
}

/** Everything the bitstream needs about one channel's granule. */
interface GranuleCode {
  /** Quantised magnitudes. */
  q: Int32Array
  /** 1 where the line is negative. */
  neg: Uint8Array
  globalGain: number
  bigValues: number
  count1Quads: number
  count1Table: number
  tables: Int32Array
  region0Count: number
  region1Count: number
  part23Bits: number
}

function createGranuleCode(): GranuleCode {
  return {
    q: new Int32Array(LINE_COUNT),
    neg: new Uint8Array(LINE_COUNT),
    globalGain: 0,
    bigValues: 0,
    count1Quads: 0,
    count1Table: 0,
    tables: new Int32Array(3),
    region0Count: 0,
    region1Count: 0,
    part23Bits: 0,
  }
}

/** Working space for choosing a granule's global gain, regions and tables. */
interface Scratch {
  magnitude: Float64Array
  clipped: Int32Array
  bandMax: Int32Array
  rangeMax: Int32Array
  /** Running bit totals per table row over the 22 bands; row 0 counts escape values instead. */
  cum: Int32Array
  bestTables: Int32Array
}

function createScratch(): Scratch {
  return {
    magnitude: new Float64Array(LINE_COUNT),
    clipped: new Int32Array(EDGES),
    bandMax: new Int32Array(BANDS),
    rangeMax: new Int32Array(EDGES * EDGES),
    cum: new Int32Array(32 * EDGES),
    bestTables: new Int32Array(3),
  }
}

/** Bits the table costs over bands a..b-1, including the escape bits of the linbits tables. */
function tableBits(s: Scratch, table: number, a: number, b: number): number {
  const { cum } = s
  if (table < 16) return cum[table * EDGES + b]! - cum[table * EDGES + a]!
  const row = table < 24 ? 16 : 24
  return cum[row * EDGES + b]! - cum[row * EDGES + a]! + LINBITS[table]! * (cum[b]! - cum[a]!)
}

/** The cheapest valid table for bands a..b-1. Returns its bits, and leaves its number in `s.bestTables[slot]`. */
function bestTable(s: Scratch, a: number, b: number, slot: number): number {
  const max = s.rangeMax[a * EDGES + b]!
  if (max === 0) {
    s.bestTables[slot] = 0
    return 0
  }
  let best = INFINITE_BITS
  let bestTableNumber = 0
  if (max <= MAX_PLAIN_VALUE) {
    for (const t of SMALL_CANDIDATES[max]!) {
      const bits = tableBits(s, t, a, b)
      if (bits < best) {
        best = bits
        bestTableNumber = t
      }
    }
  } else {
    const a16 = escapeTable(16, max)
    const a24 = escapeTable(24, max)
    const bits16 = a16 < 0 ? INFINITE_BITS : tableBits(s, a16, a, b)
    const bits24 = a24 < 0 ? INFINITE_BITS : tableBits(s, a24, a, b)
    best = bits16 <= bits24 ? bits16 : bits24
    bestTableNumber = bits16 <= bits24 ? a16 : a24
  }
  s.bestTables[slot] = bestTableNumber
  return best
}

/**
 * Adds band `b`'s bits under a 16 x 16 code set to row `row` of `cum`, counting values of 15 and up as
 * escapes. Returns the number of escape values. Writes `cum` in place.
 */
function coreBits(
  cum: Int32Array,
  row: number,
  core: HuffmanTable,
  q: Int32Array,
  lo: number,
  hi: number,
  b: number,
  max: number,
): number {
  let bits = 0
  let escapes = 0
  if (max > 0) {
    for (let i = lo; i < hi; i += 2) {
      const x = q[i]!
      const y = q[i + 1]!
      bits += core.lengths[(x < 15 ? x : 15) * 16 + (y < 15 ? y : 15)]! + (x > 0 ? 1 : 0) + (y > 0 ? 1 : 0)
      if (x >= 15) escapes++
      if (y >= 15) escapes++
    }
  }
  cum[row * EDGES + b + 1] = cum[row * EDGES + b]! + bits
  return escapes
}

/**
 * Quantises `gc.q` for `globalGain` from the powered magnitudes in `s.magnitude`, then counts the Huffman bits the
 * granule needs and, with `commit`, records the table and region choices in `gc`. Returns INFINITE_BITS when a
 * value is too large to code. Writes `gc` and `s` in place.
 */
function codeGranule(
  gc: GranuleCode,
  s: Scratch,
  edges: readonly number[],
  globalGain: number,
  commit: boolean,
): number {
  const { q } = gc
  const { magnitude, clipped, bandMax, rangeMax, cum } = s
  const scale = GAIN_SCALE[globalGain]!
  let top = 0
  let nonZeroEnd = 0
  for (let i = 0; i < LINE_COUNT; i++) {
    const v = Math.floor(magnitude[i]! * scale + 0.4054)
    q[i] = v
    if (v > top) top = v
    if (v !== 0) nonZeroEnd = i + 1
  }
  if (top > MAX_QUANT) return INFINITE_BITS

  // Lines from `bigEnd` on are all 0 or 1 and go in quadruples; the rest are pairs.
  let bigEnd = 0
  for (let i = nonZeroEnd - 1; i >= 0; i--) {
    if (q[i]! > 1) {
      bigEnd = (i + 2) & ~1
      break
    }
  }
  let quads = Math.max(0, Math.ceil((nonZeroEnd - bigEnd) / 4))
  if (bigEnd + quads * 4 > LINE_COUNT) {
    // The last quadruple would run past line 576; code those lines as pairs instead.
    bigEnd = (nonZeroEnd + 1) & ~1
    quads = 0
  }
  let bitsA = 0
  let bitsB = 0
  for (let i = 0; i < quads; i++) {
    const at = bigEnd + i * 4
    const v = q[at]!
    const w = q[at + 1]!
    const x = q[at + 2]!
    const y = q[at + 3]!
    bitsA += COUNT1_A_LENGTHS[v * 8 + w * 4 + x * 2 + y]! + v + w + x + y
    bitsB += COUNT1_B_LENGTH + v + w + x + y
  }
  const count1Bits = bitsA <= bitsB ? bitsA : bitsB

  for (let b = 0; b < EDGES; b++) clipped[b] = edges[b]! < bigEnd ? edges[b]! : bigEnd
  for (let b = 0; b < BANDS; b++) {
    let m = 0
    for (let i = clipped[b]!; i < clipped[b + 1]!; i++) if (q[i]! > m) m = q[i]!
    bandMax[b] = m
  }
  for (let a = 0; a < EDGES; a++) {
    let m = 0
    rangeMax[a * EDGES + a] = 0
    for (let b = a + 1; b < EDGES; b++) {
      if (bandMax[b - 1]! > m) m = bandMax[b - 1]!
      rangeMax[a * EDGES + b] = m
    }
  }

  // Cumulative bits per table over the bands. A table is only counted in bands it can code; the regions that
  // use it never include any other band, so the gaps cancel in the differences.
  cum[0] = 0
  for (let k = 0; k < PLAIN_TABLES.length; k++) cum[PLAIN_TABLES[k]! * EDGES] = 0
  cum[16 * EDGES] = 0
  cum[24 * EDGES] = 0
  for (let b = 0; b < BANDS; b++) {
    const lo = clipped[b]!
    const hi = clipped[b + 1]!
    const max = bandMax[b]!
    for (let k = 0; k < PLAIN_TABLES.length; k++) {
      const t = PLAIN_TABLES[k]!
      let bits = 0
      if (max <= CAPACITY[t]!) {
        const { size, lengths } = HUFFMAN_TABLES[t]!
        for (let i = lo; i < hi; i += 2) {
          const x = q[i]!
          const y = q[i + 1]!
          bits += lengths[x * size + y]! + (x > 0 ? 1 : 0) + (y > 0 ? 1 : 0)
        }
      }
      cum[t * EDGES + b + 1] = cum[t * EDGES + b]! + bits
    }
    const escapes = coreBits(cum, 16, CORE_A, q, lo, hi, b, max)
    cum[b + 1] = cum[b]! + escapes
    coreBits(cum, 24, CORE_B, q, lo, hi, b, max)
  }

  let bigBits = 0
  let region0Count = 0
  let region1Count = 0
  if (bigEnd === 0) {
    s.bestTables.fill(0)
  } else {
    let best = INFINITE_BITS
    for (let r0 = 0; r0 < 16; r0++) {
      const b1 = r0 + 1
      for (let r1 = 0; r1 < 8 && b1 + r1 + 1 <= BANDS; r1++) {
        const b2 = b1 + r1 + 1
        const total = bestTable(s, 0, b1, 0) + bestTable(s, b1, b2, 1) + bestTable(s, b2, BANDS, 2)
        if (total < best) {
          best = total
          region0Count = r0
          region1Count = r1
          if (commit) {
            gc.tables[0] = s.bestTables[0]!
            gc.tables[1] = s.bestTables[1]!
            gc.tables[2] = s.bestTables[2]!
          }
        }
      }
    }
    bigBits = best
  }
  if (commit) {
    gc.globalGain = globalGain
    gc.bigValues = bigEnd / 2
    gc.count1Quads = quads
    gc.count1Table = bitsA <= bitsB ? 0 : 1
    gc.region0Count = region0Count
    gc.region1Count = region1Count
    if (bigEnd === 0) gc.tables.fill(0)
  }
  return bigBits + count1Bits
}

/**
 * Finds the smallest global gain whose bits fit `budgetBits`, and leaves the granule's quantised lines and
 * table choices in `gc`. Writes `gc` and `s` in place.
 */
function fitGranule(spectrum: Float64Array, gc: GranuleCode, s: Scratch, edges: readonly number[], budgetBits: number) {
  const cap = Math.min(budgetBits, MAX_PART23_BITS)
  for (let i = 0; i < LINE_COUNT; i++) {
    const v = spectrum[i]!
    gc.neg[i] = v < 0 ? 1 : 0
    s.magnitude[i] = Math.abs(v) ** 0.75
  }
  let lo = 0
  let hi = 255
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (codeGranule(gc, s, edges, mid, false) <= cap) hi = mid
    else lo = mid + 1
  }
  // The search's estimate can fall short of what the recorded regions and tables really cost, so recount them and
  // walk up until the granule truly fits.
  for (;;) {
    codeGranule(gc, s, edges, lo, true)
    if (lo === 255 || granuleBits(gc, edges) <= cap) break
    lo++
  }
}

/** Bits the granule's main data takes with the tables and regions it records. */
function granuleBits(gc: GranuleCode, edges: readonly number[]): number {
  const { q } = gc
  const bigEnd = gc.bigValues * 2
  const ends = regionEnds(gc, edges)
  let bits = 0
  let from = 0
  for (let r = 0; r < 3; r++) {
    const to = ends[r]!
    const table = gc.tables[r]!
    if (table !== 0) {
      const { size, linbits, lengths } = HUFFMAN_TABLES[table]!
      for (let i = from; i < to; i += 2) {
        const x = q[i]!
        const y = q[i + 1]!
        if (linbits === 0) {
          bits += lengths[x * size + y]!
        } else {
          bits += lengths[(x < 15 ? x : 15) * 16 + (y < 15 ? y : 15)]!
          if (x >= 15) bits += linbits
          if (y >= 15) bits += linbits
        }
        if (x > 0) bits++
        if (y > 0) bits++
      }
    }
    from = to
  }
  const count1Lengths = gc.count1Table ? COUNT1_TABLE_B.lengths : COUNT1_TABLE_A.lengths
  for (let i = 0; i < gc.count1Quads; i++) {
    const at = bigEnd + i * 4
    const v = q[at]!
    const w = q[at + 1]!
    const x = q[at + 2]!
    const y = q[at + 3]!
    bits += count1Lengths[v * 8 + w * 4 + x * 2 + y]! + v + w + x + y
  }
  return bits
}

const REGION_ENDS = new Int32Array(3)

/** The line each region ends at, clipped to the big_values region the way a decoder clips it. */
function regionEnds(gc: GranuleCode, edges: readonly number[]): Int32Array {
  const bigEnd = gc.bigValues * 2
  const r1 = edges[gc.region0Count + 1]!
  const r2 = edges[Math.min(gc.region0Count + gc.region1Count + 2, EDGES - 1)]!
  REGION_ENDS[0] = Math.min(r1, bigEnd)
  REGION_ENDS[1] = Math.min(r2, bigEnd)
  REGION_ENDS[2] = bigEnd
  return REGION_ENDS
}

/** Writes the granule's Huffman bits: its three pair regions, then the count1 quadruples. */
function writeGranuleData(sink: BitSink, gc: GranuleCode, edges: readonly number[]) {
  const { q, neg } = gc
  const ends = regionEnds(gc, edges)
  let from = 0
  for (let r = 0; r < 3; r++) {
    const to = ends[r]!
    const table = gc.tables[r]!
    if (table !== 0) {
      const { size, linbits, lengths, codes } = HUFFMAN_TABLES[table]!
      for (let i = from; i < to; i += 2) {
        const x = q[i]!
        const y = q[i + 1]!
        if (linbits === 0) {
          sink.put(codes[x * size + y]!, lengths[x * size + y]!)
          if (x > 0) sink.put(neg[i]!, 1)
          if (y > 0) sink.put(neg[i + 1]!, 1)
        } else {
          const index = (x < 15 ? x : 15) * 16 + (y < 15 ? y : 15)
          sink.put(codes[index]!, lengths[index]!)
          if (x >= 15) sink.put(x - 15, linbits)
          if (x > 0) sink.put(neg[i]!, 1)
          if (y >= 15) sink.put(y - 15, linbits)
          if (y > 0) sink.put(neg[i + 1]!, 1)
        }
      }
    }
    from = to
  }
  const { lengths, codes } = gc.count1Table ? COUNT1_TABLE_B : COUNT1_TABLE_A
  const bigEnd = gc.bigValues * 2
  for (let i = 0; i < gc.count1Quads; i++) {
    const at = bigEnd + i * 4
    const index = q[at]! * 8 + q[at + 1]! * 4 + q[at + 2]! * 2 + q[at + 3]!
    sink.put(codes[index]!, lengths[index]!)
    for (let k = 0; k < 4; k++) if (q[at + k]! > 0) sink.put(neg[at + k]!, 1)
  }
}

function sideInfoBytes(channels: number): number {
  return channels === 1 ? 17 : 32
}

/** Byte length of frame `index` (0 is the Info frame): the 144 * bitrate / rate bytes, with the fraction carried by the padding slot. */
function frameBytes(index: number, rateHz: number): number {
  const perFrame = 144 * BITRATE_KBPS * 1000
  return Math.floor(((index + 1) * perFrame) / rateHz) - Math.floor((index * perFrame) / rateHz)
}

/** Byte offset where frame `index` starts. */
function frameStart(index: number, rateHz: number): number {
  return Math.floor((index * 144 * BITRATE_KBPS * 1000) / rateHz)
}

function writeHeader(sink: BitSink, rateCode: number, padding: number, channels: number) {
  sink.put(0xfffb, 16)
  sink.put(BITRATE_192_INDEX, 4)
  sink.put(rateCode, 2)
  sink.put(padding, 1)
  sink.put(0, 1)
  sink.put(channels === 1 ? 3 : 0, 2)
  sink.put(0, 6)
}

function writeSideInfo(sink: BitSink, codes: readonly GranuleCode[], channels: number) {
  sink.put(0, 9)
  sink.put(0, channels === 1 ? 5 : 3)
  sink.put(0, channels * 4)
  for (const gc of codes) {
    sink.put(gc.part23Bits, 12)
    sink.put(gc.bigValues, 9)
    sink.put(gc.globalGain, 8)
    sink.put(0, 4)
    sink.put(0, 1)
    sink.put(gc.tables[0]!, 5)
    sink.put(gc.tables[1]!, 5)
    sink.put(gc.tables[2]!, 5)
    sink.put(gc.region0Count, 4)
    sink.put(gc.region1Count, 3)
    sink.put(0, 2)
    sink.put(gc.count1Table, 1)
  }
}

/** Audio frames needed to cover `lengthSamples` after the encoder's lead, with room for the decoder's delay. */
export function audioFrameCount(lengthSamples: number): number {
  if (lengthSamples === 0) return 0
  return Math.ceil((ENCODER_DELAY_SAMPLES + DECODER_DELAY_SAMPLES + lengthSamples) / SAMPLES_PER_FRAME)
}

/** Writes the Info frame: a Xing-style header with a LAME tag, over an otherwise empty MPEG frame. */
function writeInfoFrame(
  out: Uint8Array,
  padding: number,
  rateCode: number,
  channels: number,
  audioFrames: number,
  rateHz: number,
  totalBytes: number,
  lengthSamples: number,
  musicCrc: number,
) {
  writeHeader(new BitSink(out, 0), rateCode, padding, channels)
  const xing = HEADER_BYTES + sideInfoBytes(channels) + XING_OFFSET_IN_TAG
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  for (let i = 0; i < 4; i++) out[xing + i] = 'Info'.charCodeAt(i)
  view.setUint32(xing + 4, 0x0f)
  view.setUint32(xing + 8, audioFrames)
  view.setUint32(xing + 12, totalBytes)
  for (let i = 0; i < 100; i++) {
    let entry = 0
    if (i > 0 && audioFrames > 0) {
      const k = Math.floor((i * audioFrames) / 100)
      entry = Math.min(255, Math.round((256 * frameStart(k + 1, rateHz)) / totalBytes))
    }
    out[xing + 16 + i] = entry
  }
  const lame = xing + LAME_OFFSET_IN_TAG
  for (let i = 0; i < ENCODER_TAG.length; i++) out[lame + i] = ENCODER_TAG.charCodeAt(i)
  out[lame + 9] = 1
  out[lame + 20] = BITRATE_KBPS
  const delay = audioFrames === 0 ? 0 : ENCODER_DELAY_SAMPLES
  const tail = audioFrames === 0 ? 0 : audioFrames * SAMPLES_PER_FRAME - delay - lengthSamples
  out[lame + 21] = delay >> 4
  out[lame + 22] = ((delay & 15) << 4) | (tail >> 8)
  out[lame + 23] = tail & 255
  view.setUint32(lame + 28, totalBytes)
  view.setUint16(lame + 32, musicCrc)
  view.setUint16(lame + 34, crc16(out, 0, lame + 34))
}

/**
 * Encodes `audio` as an MP3 at 192 kbps. The file must be 32, 44.1 or 48 kHz with one or two channels. Samples clip
 * at full scale and NaN becomes 0. The first frame is an Info frame whose LAME tag gives the delay and padding.
 */
export function encodeMp3(audio: Audio): Uint8Array {
  const rate = MPEG1_RATES.find((r) => r.rateHz === audio.format.sampleRate)
  if (!rate) throw new Error('MP3 export needs a 32, 44.1 or 48 kHz file')
  const channels = audio.data.length
  if (channels < 1 || channels > 2) throw new Error('MP3 export needs one or two channels')
  const lengthSamples = frameCount(audio.data)
  const rateHz = rate.rateHz
  const audioFrames = audioFrameCount(lengthSamples)
  const totalFrames = audioFrames + 1
  const totalBytes = frameStart(totalFrames, rateHz)
  const out = new Uint8Array(totalBytes)

  const padded = audio.data.map((channel) => {
    const copy = new Float32Array(audioFrames * SAMPLES_PER_FRAME)
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i]!
      copy[i] = v > 1 ? 1 : v < -1 ? -1 : v === v ? v : 0
    }
    return copy
  })
  const banks: ChannelFilterbank[] = padded.map(() => createChannelFilterbank())
  const spectra = Array.from({ length: 2 * channels }, () => new Float64Array(LINE_COUNT))
  const codes = Array.from({ length: 2 * channels }, () => createGranuleCode())
  const scratch = createScratch()
  const sideBytes = sideInfoBytes(channels)

  for (let f = 0; f < audioFrames; f++) {
    for (let gr = 0; gr < 2; gr++) {
      for (let ch = 0; ch < channels; ch++) {
        analyzeGranule(banks[ch]!, padded[ch]!, (2 * f + gr) * LINE_COUNT, 0, spectra[gr * channels + ch]!)
      }
    }
    const index = f + 1
    const size = frameBytes(index, rateHz)
    let remaining = (size - HEADER_BYTES - sideBytes) * 8
    for (let slot = 0; slot < 2 * channels; slot++) {
      const gc = codes[slot]!
      fitGranule(spectra[slot]!, gc, scratch, rate.bands.long, Math.floor(remaining / (2 * channels - slot)))
      gc.part23Bits = granuleBits(gc, rate.bands.long)
      remaining -= gc.part23Bits
    }
    const start = frameStart(index, rateHz)
    const sink = new BitSink(out, start)
    writeHeader(sink, rate.code, size - Math.floor((144 * BITRATE_KBPS * 1000) / rateHz), channels)
    writeSideInfo(sink, codes, channels)
    for (let slot = 0; slot < 2 * channels; slot++) writeGranuleData(sink, codes[slot]!, rate.bands.long)
    if (sink.position > (start + size) * 8) throw new Error('MP3 frame overran its byte count')
  }

  const infoSize = frameBytes(0, rateHz)
  const musicCrc = crc16(out, infoSize, totalBytes)
  writeInfoFrame(
    out,
    infoSize - Math.floor((144 * BITRATE_KBPS * 1000) / rateHz),
    rate.code,
    channels,
    audioFrames,
    rateHz,
    totalBytes,
    lengthSamples,
    musicCrc,
  )
  return out
}

/** A granule's quantised lines and coding choices, for building a frame by hand in tests. */
export interface QuantizedGranule {
  /** 576 signed quantised lines. */
  values: ArrayLike<number>
  globalGain: number
  /** The table_select of the three regions. */
  tables: readonly [number, number, number]
  region0Count: number
  region1Count: number
  /** 0 for count1 table A, 1 for B. */
  count1Table: 0 | 1
}

/**
 * Packs one MPEG-1 frame (header, side info and main data) from already quantised granules: two for mono, four for
 * stereo in granule-major order. The tables are used as given, so a test can code the same values several ways.
 */
export function packQuantizedFrame(sampleRateHz: number, granules: readonly QuantizedGranule[]): Uint8Array {
  const rate = MPEG1_RATES.find((r) => r.rateHz === sampleRateHz)
  if (!rate) throw new Error('MP3 export needs a 32, 44.1 or 48 kHz file')
  if (granules.length !== 2 && granules.length !== 4) throw new Error('A frame needs 2 granules (mono) or 4 (stereo)')
  const channels = granules.length / 2
  const size = frameBytes(0, sampleRateHz)
  const out = new Uint8Array(size)
  const codes = granules.map((g) => {
    const gc = createGranuleCode()
    let last = 0
    for (let i = 0; i < LINE_COUNT; i++) {
      const v = g.values[i]!
      gc.q[i] = Math.abs(v)
      gc.neg[i] = v < 0 ? 1 : 0
      if (v !== 0) last = i + 1
    }
    let bigEnd = 0
    for (let i = last - 1; i >= 0; i--) {
      if (gc.q[i]! > 1) {
        bigEnd = (i + 2) & ~1
        break
      }
    }
    let quads = Math.max(0, Math.ceil((last - bigEnd) / 4))
    if (bigEnd + quads * 4 > LINE_COUNT) {
      bigEnd = (last + 1) & ~1
      quads = 0
    }
    gc.bigValues = bigEnd / 2
    gc.count1Quads = quads
    gc.count1Table = g.count1Table
    gc.globalGain = g.globalGain
    gc.tables.set(g.tables)
    gc.region0Count = g.region0Count
    gc.region1Count = g.region1Count
    gc.part23Bits = granuleBits(gc, rate.bands.long)
    if (gc.part23Bits > MAX_PART23_BITS) throw new Error('Quantized granule does not fit part2_3_length')
    return gc
  })
  const capacityBits = (size - HEADER_BYTES - sideInfoBytes(channels)) * 8
  if (codes.reduce((sum, gc) => sum + gc.part23Bits, 0) > capacityBits) throw new Error('Quantized frame does not fit')
  const sink = new BitSink(out, 0)
  writeHeader(sink, rate.code, 0, channels)
  writeSideInfo(sink, codes, channels)
  for (const gc of codes) writeGranuleData(sink, gc, rate.bands.long)
  return out
}
