// An MPEG-1 Layer III (MP3) encoder written from ISO/IEC 11172-3: constant 192 kbps, 32, 44.1 or 48 kHz, mono or
// plain stereo. A psychoacoustic model (mp3-psy.ts) says how much noise each scalefactor band may carry; an outer loop
// raises the scalefactors of the bands that exceed it while an inner loop keeps each granule inside its bit budget,
// and a bit reservoir lets hard granules borrow bytes that easy ones left unused. Granules switch to short blocks
// around attacks. The first frame is an Info frame (the CBR form of the Xing header) with the LAME tag extension that
// carries the encoder delay and padding, so a player can trim the stream to the original length. Pure bytes, so it
// runs in Node tests.

import type { Audio } from './audio.ts'
import { frameCount } from './audio.ts'
import {
  GRANULE_SAMPLES,
  type BlockType,
  type ChannelFilterbank,
  analyzeGranule,
  createChannelFilterbank,
} from './mp3-filterbank.ts'
import { resample } from './resample.ts'
import { PE_SWITCH_BITS, type PsyResult, analyzePsy, createPsyResult, createPsyState } from './mp3-psy.ts'
import {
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

/** The 9-bit main_data_begin field: the most bytes of earlier frames a frame's main data may start in. */
export const MAX_MAIN_DATA_BEGIN = 511

/** The decoder's input buffer the standard allows: a frame's own bytes plus the reservoir it reaches back into. */
const DECODER_BUFFER_BITS = 7680

/**
 * The deepest `main_data_begin` a frame of `frameSizeBytes` may use: the 9-bit field's limit, or what keeps the
 * frame and its reservoir inside the decoder's 7680-bit buffer, whichever is less.
 */
function maxMainDataBegin(frameSizeBytes: number): number {
  return Math.max(0, Math.min(MAX_MAIN_DATA_BEGIN, Math.floor(DECODER_BUFFER_BITS / 8) - frameSizeBytes))
}

/**
 * The outer loop's iteration cap. Each pass raises the scalefactors of the bands over their allowance and re-solves
 * the global gain; most granules end in one to three, and a granule the bit budget will not let reach its allowance
 * stops here with the best pass it saw.
 */
const MAX_OUTER_ITERATIONS = 30

/**
 * Bit policy. A frame's main-data bytes split evenly over its granules and channels (the mean). A long granule
 * budgets the mean less LONG_RESERVE_SHARE of it, which stays in the reservoir, plus a share of the surplus (the
 * reservoir and whatever earlier granules of the frame left unused) that grows with its perceptual entropy: half
 * of it at PE_SWITCH_BITS; start and stop granules count as long. A short granule (an attack) budgets the mean plus
 * nine tenths of the surplus. Each granule's share is split over the channels it has left, so the left channel
 * doesn't take it first.
 * The budget is a ceiling the finest gain that fits gets close to, so the reservoir is fed by the reserve share and
 * by the slack of each granule's gain step, and the bytes the next frame cannot reach back to are zero stuffing.
 */
const LONG_RESERVE_SHARE = 0.06
const LONG_SURPLUS_SHARE = 0.5
const SWITCHED_SURPLUS_SHARE = 0.9

/** The largest scalefactor of the first and the second group of bands (the widest `slen1` is 4 bits, `slen2` 3). */
const MAX_SCALEFAC_GROUP1 = 15
const MAX_SCALEFAC_GROUP2 = 7

/** Global gain steps one scalefactor step takes off a band, with `scalefac_scale` 0: a step of 2^(-1/2). */
const SCALEFAC_GAIN_STEP = 2

/** The `scalefac_compress` table: bits of the first group's scalefactors and of the second group's. */
const SLEN: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 1],
  [0, 2],
  [0, 3],
  [3, 0],
  [1, 1],
  [1, 2],
  [1, 3],
  [2, 1],
  [2, 2],
  [2, 3],
  [3, 1],
  [3, 2],
  [3, 3],
  [4, 2],
  [4, 3],
]

/** Scalefactor bands with a scalefactor: long 0..20 (11 in the first group, 10 in the second), short 0..11 x 3 windows. */
const LONG_SCALEFAC_BANDS = 21
const LONG_GROUP1_BANDS = 11
const SHORT_SCALEFAC_BANDS = 12
const SHORT_GROUP1_BANDS = 6
const SHORT_SFB = 13
const SHORT_WINDOWS = 3
const SHORT_BAND_SLOTS = SHORT_SFB * SHORT_WINDOWS

/** The line the second region starts at in a block-switched granule, for every block type and sample rate. */
const SWITCHED_REGION_LINE = 36

/** Region edges that make the generic region search give a block-switched granule's two regions: lines 0..35 and the rest. */
const SWITCHED_EDGES: readonly number[] = Array.from({ length: EDGES }, (_, i) =>
  i === 0 ? 0 : i === 1 ? SWITCHED_REGION_LINE : LINE_COUNT,
)

/** The most scalefactor bits a quantised granule can use. */
const BAND_SLOTS = Math.max(BANDS, SHORT_BAND_SLOTS)
/** Linbits of each table, and the largest value each can code. */
const LINBITS = HUFFMAN_TABLES.map((t) => t?.linbits ?? 0)
const CAPACITY = HUFFMAN_TABLES.map((t) => (t ? (t.linbits ? 15 + 2 ** t.linbits - 1 : t.size - 1) : -1))

/** Bits of a pair under each table 1 to 15, sign bits included, indexed `x * size + y`. */
const PAIR_COST: readonly (Uint8Array | undefined)[] = HUFFMAN_TABLES.map((t, number) =>
  t && number < 16
    ? Uint8Array.from(
        t.lengths,
        (length, at) => length + (Math.floor(at / t.size) > 0 ? 1 : 0) + (at % t.size > 0 ? 1 : 0),
      )
    : undefined,
)

/** The 16 x 16 code sets that tables 16 to 23 and 24 to 31 share, flattened for the bit counter. */
const CORE_A = HUFFMAN_TABLES[16]!
const CORE_B = HUFFMAN_TABLES[24]!
/** Bits of a pair, sign bits included, under the two 16 x 16 code sets, indexed by the values clamped to 15. */
const CORE_COST_A = Uint8Array.from(
  CORE_A.lengths,
  (length, at) => length + (at >> 4 > 0 ? 1 : 0) + ((at & 15) > 0 ? 1 : 0),
)
const CORE_COST_B = Uint8Array.from(
  CORE_B.lengths,
  (length, at) => length + (at >> 4 > 0 ? 1 : 0) + ((at & 15) > 0 ? 1 : 0),
)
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
/** Offset into the gain tables, so an effective gain below 0 (a scalefactor on a low global gain) still indexes. */
const GAIN_OFFSET = 128

/** The quantiser's step for each effective gain: 2^(-3 (gain - 210) / 16), the inverse of the decoder's 2^((gain - 210) / 4) on |x|^0.75. Indexed by gain + GAIN_OFFSET. */
const GAIN_SCALE = Float64Array.from({ length: 256 + GAIN_OFFSET }, (_, g) => 2 ** (-0.1875 * (g - GAIN_OFFSET - 210)))

/** The decoder's step for each effective gain, 2^((gain - 210) / 4), which multiplies q^(4/3). Indexed by gain + GAIN_OFFSET. */
const DEQUANT_STEP = Float64Array.from({ length: 256 + GAIN_OFFSET }, (_, g) => 2 ** ((g - GAIN_OFFSET - 210) / 4))

/** q^(4/3) for every value the quantiser can produce. */
const POW43 = Float64Array.from({ length: MAX_QUANT + 1 }, (_, q) => q ** (4 / 3))

/** The standard's rounding offset: a magnitude rounds up from 0.5946 of a step. */
const ROUNDING = 0.4054

/** The scalefactor bands of one block shape, as ranges of the granule's 576 lines in bitstream order. */
interface BandLayout {
  /** Number of bands: 22 long, 39 short (13 scalefactor bands x 3 windows, index sfb * 3 + window). */
  count: number
  lo: Int32Array
  hi: Int32Array
  /** The largest scalefactor each band takes; 0 for the bands that have none. */
  scalefacMax: Int32Array
  /** Bands whose scalefactors use `slen1` and `slen2`: the first group, then the second. */
  group1Bands: number
  group2Bands: number
}

function longLayout(edges: readonly number[]): BandLayout {
  const lo = new Int32Array(BANDS)
  const hi = new Int32Array(BANDS)
  const scalefacMax = new Int32Array(BANDS)
  for (let b = 0; b < BANDS; b++) {
    lo[b] = edges[b]!
    hi[b] = edges[b + 1]!
    if (b < LONG_SCALEFAC_BANDS) scalefacMax[b] = b < LONG_GROUP1_BANDS ? MAX_SCALEFAC_GROUP1 : MAX_SCALEFAC_GROUP2
  }
  return {
    count: BANDS,
    lo,
    hi,
    scalefacMax,
    group1Bands: LONG_GROUP1_BANDS,
    group2Bands: LONG_SCALEFAC_BANDS - LONG_GROUP1_BANDS,
  }
}

function shortLayout(edges: readonly number[]): BandLayout {
  const lo = new Int32Array(SHORT_BAND_SLOTS)
  const hi = new Int32Array(SHORT_BAND_SLOTS)
  const scalefacMax = new Int32Array(SHORT_BAND_SLOTS)
  for (let sfb = 0; sfb < SHORT_SFB; sfb++) {
    const width = edges[sfb + 1]! - edges[sfb]!
    for (let w = 0; w < SHORT_WINDOWS; w++) {
      const band = sfb * SHORT_WINDOWS + w
      lo[band] = SHORT_WINDOWS * edges[sfb]! + w * width
      hi[band] = lo[band]! + width
      if (sfb < SHORT_SCALEFAC_BANDS)
        scalefacMax[band] = sfb < SHORT_GROUP1_BANDS ? MAX_SCALEFAC_GROUP1 : MAX_SCALEFAC_GROUP2
    }
  }
  return {
    count: SHORT_BAND_SLOTS,
    lo,
    hi,
    scalefacMax,
    group1Bands: SHORT_GROUP1_BANDS * SHORT_WINDOWS,
    group2Bands: (SHORT_SCALEFAC_BANDS - SHORT_GROUP1_BANDS) * SHORT_WINDOWS,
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
  /** Bits of scalefactors and Huffman data together, as `part2_3_length` counts them. */
  part23Bits: number
  /** 0 normal, 1 start, 2 short, 3 stop. Any other than 0 sets window_switching_flag. */
  blockType: BlockType
  /** Per band (long band, or short sfb * 3 + window), the scalefactor; bands with none stay 0. */
  scalefac: Int32Array
  scalefacCompress: number
  scalefacScale: number
  preflag: number
  subblockGain: Int32Array
  /** Bits of scalefactors. */
  part2Bits: number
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
    blockType: 0,
    scalefac: new Int32Array(BAND_SLOTS),
    scalefacCompress: 0,
    scalefacScale: 0,
    preflag: 0,
    subblockGain: new Int32Array(3),
    part2Bits: 0,
  }
}

/** Copies every field of `from` into `to`. Writes `to` in place. */
function copyGranuleCode(to: GranuleCode, from: GranuleCode) {
  to.q.set(from.q)
  to.neg.set(from.neg)
  to.tables.set(from.tables)
  to.scalefac.set(from.scalefac)
  to.subblockGain.set(from.subblockGain)
  to.globalGain = from.globalGain
  to.bigValues = from.bigValues
  to.count1Quads = from.count1Quads
  to.count1Table = from.count1Table
  to.region0Count = from.region0Count
  to.region1Count = from.region1Count
  to.part23Bits = from.part23Bits
  to.blockType = from.blockType
  to.scalefacCompress = from.scalefacCompress
  to.scalefacScale = from.scalefacScale
  to.preflag = from.preflag
  to.part2Bits = from.part2Bits
}

/** Resets `gc` to a granule with no lines at all, which decodes to silence. Writes `gc` in place. */
function emptyGranule(gc: GranuleCode) {
  gc.q.fill(0)
  gc.tables.fill(0)
  gc.scalefac.fill(0)
  gc.subblockGain.fill(0)
  gc.globalGain = 0
  gc.bigValues = 0
  gc.count1Quads = 0
  gc.count1Table = 0
  gc.region0Count = 0
  gc.region1Count = 0
  gc.part23Bits = 0
  gc.part2Bits = 0
  gc.scalefacCompress = 0
  gc.scalefacScale = 0
  gc.preflag = 0
}

/** Working space for choosing a granule's global gain, scalefactors, regions and tables. */
interface Scratch {
  /** |x| and |x|^0.75 of the granule's lines. */
  abs: Float64Array
  magnitude: Float64Array
  /** The largest |x|^0.75 in each band. */
  bandMagnitude: Float64Array
  /** Quantisation noise energy of each band at the last gain tried. */
  noise: Float64Array
  nonZeroEnd: number
  /** Bits any coding of the lines `quantise` last produced must take: a sign per nonzero line and the escape bits of lines of 15 and up. */
  minBits: number
  clipped: Int32Array
  bandMax: Int32Array
  rangeMax: Int32Array
  /** Running bit totals per table row over the 22 bands; row 0 counts escape values instead. */
  cum: Int32Array
  /** Per table 1 to 15, whether `cum` holds its bits for the granule being counted. */
  tableReady: Uint8Array
  bestTables: Int32Array
  /** The cheapest table and its bits for the first region ending at each band edge, and for the third region starting at each. */
  firstTables: Int32Array
  firstBits: Int32Array
  lastTables: Int32Array
  lastBits: Int32Array
  /** The best pass of the outer loop so far. */
  best: GranuleCode
}

function createScratch(): Scratch {
  return {
    abs: new Float64Array(LINE_COUNT),
    magnitude: new Float64Array(LINE_COUNT),
    bandMagnitude: new Float64Array(BAND_SLOTS),
    noise: new Float64Array(BAND_SLOTS),
    nonZeroEnd: 0,
    minBits: 0,
    clipped: new Int32Array(EDGES),
    bandMax: new Int32Array(BANDS),
    rangeMax: new Int32Array(EDGES * EDGES),
    cum: new Int32Array(32 * EDGES),
    tableReady: new Uint8Array(16),
    bestTables: new Int32Array(3),
    firstTables: new Int32Array(EDGES),
    firstBits: new Int32Array(EDGES),
    lastTables: new Int32Array(EDGES),
    lastBits: new Int32Array(EDGES),
    best: createGranuleCode(),
  }
}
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
/**
 * Fills row `table` of `cum` with the cumulative bits of a table 1 to 15 over the bands, counting it only in bands it
 * can code. Writes `s.cum` and `s.tableReady` in place.
 */
function fillPlainTable(s: Scratch, q: Int32Array, table: number): void {
  const { cum, clipped, bandMax } = s
  const size = HUFFMAN_TABLES[table]!.size
  const cost = PAIR_COST[table]!
  const capacity = CAPACITY[table]!
  const row = table * EDGES
  cum[row] = 0
  for (let b = 0; b < BANDS; b++) {
    let bits = 0
    if (bandMax[b]! <= capacity) {
      const hi = clipped[b + 1]!
      for (let i = clipped[b]!; i < hi; i += 2) {
        const x = q[i]!
        const y = q[i + 1]!
        bits += cost[x * size + y]!
      }
    }
    cum[row + b + 1] = cum[row + b]! + bits
  }
  s.tableReady[table] = 1
}

/** Bits the table costs over bands a..b-1, including the escape bits of the linbits tables. */
function tableBits(s: Scratch, q: Int32Array, table: number, a: number, b: number): number {
  const { cum } = s
  if (table < 16) {
    if (s.tableReady[table] === 0) fillPlainTable(s, q, table)
    return cum[table * EDGES + b]! - cum[table * EDGES + a]!
  }
  const row = table < 24 ? 16 : 24
  return cum[row * EDGES + b]! - cum[row * EDGES + a]! + LINBITS[table]! * (cum[b]! - cum[a]!)
}

/** The cheapest valid table for bands a..b-1. Returns its bits, and leaves its number in `s.bestTables[slot]`. */
function bestTable(s: Scratch, q: Int32Array, a: number, b: number, slot: number): number {
  const max = s.rangeMax[a * EDGES + b]!
  if (max === 0) {
    s.bestTables[slot] = 0
    return 0
  }
  let best = INFINITE_BITS
  let bestTableNumber = 0
  if (max <= MAX_PLAIN_VALUE) {
    for (const t of SMALL_CANDIDATES[max]!) {
      const bits = tableBits(s, q, t, a, b)
      if (bits < best) {
        best = bits
        bestTableNumber = t
      }
    }
  } else {
    const a16 = escapeTable(16, max)
    const a24 = escapeTable(24, max)
    const bits16 = a16 < 0 ? INFINITE_BITS : tableBits(s, q, a16, a, b)
    const bits24 = a24 < 0 ? INFINITE_BITS : tableBits(s, q, a24, a, b)
    best = bits16 <= bits24 ? bits16 : bits24
    bestTableNumber = bits16 <= bits24 ? a16 : a24
  }
  s.bestTables[slot] = bestTableNumber
  return best
}

/**
 * Adds band `b`'s bits under both 16 x 16 code sets to rows 16 and 24 of `cum`, and its escape values (15 and up) to
 * row 0, which the linbits tables share. Writes `cum` in place.
 */
function coreBits(cum: Int32Array, q: Int32Array, lo: number, hi: number, b: number, max: number): void {
  let bitsA = 0
  let bitsB = 0
  let escapes = 0
  if (max > 0) {
    for (let i = lo; i < hi; i += 2) {
      const x = q[i]!
      const y = q[i + 1]!
      const at = (x < 15 ? x : 15) * 16 + (y < 15 ? y : 15)
      bitsA += CORE_COST_A[at]!
      bitsB += CORE_COST_B[at]!
      if (x >= 15) escapes++
      if (y >= 15) escapes++
    }
  }
  cum[16 * EDGES + b + 1] = cum[16 * EDGES + b]! + bitsA
  cum[24 * EDGES + b + 1] = cum[24 * EDGES + b]! + bitsB
  cum[b + 1] = cum[b]! + escapes
}

/**
 * Counts the Huffman bits the quantised lines in `gc.q` need (up to `s.nonZeroEnd`) and, with `commit`, records the
 * big_values, count1, region and table choices in `gc`. A block-switched granule has two regions, split at line 36.
 * Writes `gc` and `s` in place.
 */
function huffmanBits(gc: GranuleCode, s: Scratch, longEdges: readonly number[], commit: boolean): number {
  const { q } = gc
  const { clipped, bandMax, rangeMax, cum, nonZeroEnd } = s
  const switched = gc.blockType !== 0
  const edges = switched ? SWITCHED_EDGES : longEdges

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
  s.tableReady.fill(0)
  cum[0] = 0
  cum[16 * EDGES] = 0
  cum[24 * EDGES] = 0
  for (let b = 0; b < BANDS; b++) {
    const lo = clipped[b]!
    const hi = clipped[b + 1]!
    const max = bandMax[b]!
    coreBits(cum, q, lo, hi, b, max)
  }

  let bigBits = 0
  let region0Count = 0
  let region1Count = 0
  if (bigEnd === 0) {
    s.bestTables.fill(0)
  } else {
    // The first region depends only on where it ends and the third only on where it starts, so each is solved once
    // per edge; the middle region is solved per pair.
    const r0Count = switched ? 1 : Math.min(16, BANDS - 1)
    for (let r0 = 0; r0 < r0Count; r0++) {
      s.firstBits[r0 + 1] = bestTable(s, q, 0, r0 + 1, 0)
      s.firstTables[r0 + 1] = s.bestTables[0]!
    }
    const lastFrom = 2
    const lastTo = switched ? 2 : Math.min(BANDS, 16 + 8)
    for (let b2 = lastFrom; b2 <= lastTo; b2++) {
      s.lastBits[b2] = bestTable(s, q, b2, BANDS, 2)
      s.lastTables[b2] = s.bestTables[2]!
    }
    let best = INFINITE_BITS
    for (let r0 = 0; r0 < r0Count; r0++) {
      const b1 = r0 + 1
      for (let r1 = 0; r1 < (switched ? 1 : 8) && b1 + r1 + 1 <= BANDS; r1++) {
        const b2 = b1 + r1 + 1
        const total = s.firstBits[b1]! + bestTable(s, q, b1, b2, 1) + s.lastBits[b2]!
        if (total < best) {
          best = total
          region0Count = r0
          region1Count = r1
          if (commit) {
            gc.tables[0] = s.firstTables[b1]!
            gc.tables[1] = s.bestTables[1]!
            gc.tables[2] = s.lastTables[b2]!
          }
        }
      }
    }
    bigBits = best
  }
  if (commit) {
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
 * Quantises the granule into `gc.q` at `globalGain`, with each band's scalefactors from `gc.scalefac`, and notes
 * where the last nonzero line is in `s.nonZeroEnd`. Returns false when a line is too large to code. Writes `gc` and
 * `s` in place.
 */
function quantise(gc: GranuleCode, s: Scratch, layout: BandLayout, globalGain: number): boolean {
  const { q, scalefac } = gc
  const { magnitude } = s
  let top = 0
  let nonZeroEnd = 0
  let minBits = 0
  for (let b = 0; b < layout.count; b++) {
    const scale = GAIN_SCALE[globalGain - SCALEFAC_GAIN_STEP * scalefac[b]! + GAIN_OFFSET]!
    for (let i = layout.lo[b]!; i < layout.hi[b]!; i++) {
      const v = Math.floor(magnitude[i]! * scale + ROUNDING)
      q[i] = v
      if (v > top) top = v
      if (v !== 0) {
        nonZeroEnd = i + 1
        minBits += v < 15 ? 1 : 33 - Math.clz32(v - 15)
      }
    }
  }
  s.nonZeroEnd = nonZeroEnd
  s.minBits = minBits
  return top <= MAX_QUANT
}

/** The noise energy of each band, the squared difference between the lines and what a decoder rebuilds, into `s.noise`. Writes `s` in place. */
function bandNoise(gc: GranuleCode, s: Scratch, layout: BandLayout, globalGain: number) {
  const { q, scalefac } = gc
  for (let b = 0; b < layout.count; b++) {
    const step = DEQUANT_STEP[globalGain - SCALEFAC_GAIN_STEP * scalefac[b]! + GAIN_OFFSET]!
    let sum = 0
    for (let i = layout.lo[b]!; i < layout.hi[b]!; i++) {
      const d = s.abs[i]! - POW43[q[i]!]! * step
      sum += d * d
    }
    s.noise[b] = sum
  }
}

/** The smallest global gain at which no line of the granule quantises past what the tables can code. */
function lowestCodableGain(gc: GranuleCode, s: Scratch, layout: BandLayout): number {
  let lo = 0
  let hi = 255
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    let fits = true
    for (let b = 0; b < layout.count && fits; b++) {
      const scale = GAIN_SCALE[mid - SCALEFAC_GAIN_STEP * gc.scalefac[b]! + GAIN_OFFSET]!
      if (Math.floor(s.bandMagnitude[b]! * scale + ROUNDING) > MAX_QUANT) fits = false
    }
    if (fits) hi = mid
    else lo = mid + 1
  }
  return lo
}

/**
 * Picks the smallest `scalefac_compress` (fewest scalefactor bits) whose widths hold the granule's scalefactors, and
 * records it and the bits in `gc`. Returns false when the scalefactors do not fit any of the 16 (they always do for
 * values the outer loop makes). Writes `gc` in place.
 */
function chooseCompress(gc: GranuleCode, layout: BandLayout): boolean {
  let max1 = 0
  let max2 = 0
  for (let b = 0; b < layout.group1Bands; b++) if (gc.scalefac[b]! > max1) max1 = gc.scalefac[b]!
  for (let b = layout.group1Bands; b < layout.group1Bands + layout.group2Bands; b++) {
    if (gc.scalefac[b]! > max2) max2 = gc.scalefac[b]!
  }
  let best = -1
  let bestBits = INFINITE_BITS
  for (let c = 0; c < SLEN.length; c++) {
    const [slen1, slen2] = SLEN[c]!
    if (max1 >= 2 ** slen1 || max2 >= 2 ** slen2) continue
    const bits = layout.group1Bands * slen1 + layout.group2Bands * slen2
    if (bits < bestBits) {
      bestBits = bits
      best = c
    }
  }
  if (best < 0) return false
  gc.scalefacCompress = best
  gc.part2Bits = bestBits
  return true
}

/** Records the table, region and count1 choices for the quantised lines in `gc.q`, and returns their Huffman bits. */
function commitAt(gc: GranuleCode, s: Scratch, edges: readonly number[], globalGain: number): number {
  gc.globalGain = globalGain
  huffmanBits(gc, s, edges, true)
  return granuleBits(gc, edges)
}

/**
 * Finds the finest global gain for the granule's current scalefactors whose Huffman bits fit `huffmanCapBits`, and
 * leaves its quantised lines and table choices in `gc`. Returns the gain, or -1 when nothing fits. Writes `gc` and
 * `s` in place.
 */
function pickGain(
  gc: GranuleCode,
  s: Scratch,
  layout: BandLayout,
  edges: readonly number[],
  huffmanCapBits: number,
): number {
  let lo = lowestCodableGain(gc, s, layout)
  let hi = 255
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    // A gain whose lines cannot be coded in the cap whatever the tables are is ruled out without counting them.
    if (
      quantise(gc, s, layout, mid) &&
      s.minBits <= huffmanCapBits &&
      huffmanBits(gc, s, edges, false) <= huffmanCapBits
    ) {
      hi = mid
    } else lo = mid + 1
  }
  // The search's estimate can fall short of what the recorded regions and tables really cost, so recount them and
  // walk up until the granule truly fits.
  for (; lo <= 255; lo++) {
    if (!quantise(gc, s, layout, lo)) continue
    if (commitAt(gc, s, edges, lo) <= huffmanCapBits) return lo
  }
  return -1
}

/**
 * Quantises one granule (`spectrum`, in the order of `gc.blockType`'s layout) so its part2_3_length stays within
 * `budgetBits`. Outer loop: solve the global gain (see `pickGain`), measure each band's noise against its allowance,
 * and add one to the scalefactor of every band over it; stop when no band is over, no band with a scalefactor
 * can take another (a scalefactor at its width limit, or every band already amplified), or after
 * MAX_OUTER_ITERATIONS passes. The pass with the lowest worst-band noise-to-allowance ratio wins, so a granule the
 * budget cannot satisfy keeps the best compromise it found. subblock_gain, scalefac_scale and preflag stay 0. Writes
 * `gc` and `s` in place.
 */
function fitGranule(
  spectrum: Float64Array,
  allowed: Float64Array,
  gc: GranuleCode,
  s: Scratch,
  edges: readonly number[],
  layout: BandLayout,
  budgetBits: number,
) {
  for (let i = 0; i < LINE_COUNT; i++) {
    const v = spectrum[i]!
    const a = Math.abs(v)
    gc.neg[i] = v < 0 ? 1 : 0
    s.abs[i] = a
    s.magnitude[i] = a ** 0.75
  }
  for (let b = 0; b < layout.count; b++) {
    let m = 0
    for (let i = layout.lo[b]!; i < layout.hi[b]!; i++) if (s.magnitude[i]! > m) m = s.magnitude[i]!
    s.bandMagnitude[b] = m
  }
  gc.scalefac.fill(0)
  gc.scalefacScale = 0
  gc.preflag = 0
  gc.subblockGain.fill(0)
  const capBits = Math.min(budgetBits, MAX_PART23_BITS)
  const { best } = s
  let bestWorst = Infinity
  for (let pass = 0; pass < MAX_OUTER_ITERATIONS; pass++) {
    if (!chooseCompress(gc, layout)) break
    const globalGain = pickGain(gc, s, layout, edges, capBits - gc.part2Bits)
    if (globalGain < 0) break
    gc.part23Bits = gc.part2Bits + granuleBits(gc, edges)
    bandNoise(gc, s, layout, globalGain)
    let worst = 0
    let over = 0
    for (let b = 0; b < layout.count; b++) {
      const ratio = s.noise[b]! / allowed[b]!
      if (ratio > worst) worst = ratio
      if (ratio > 1) over++
    }
    if (worst < bestWorst) {
      bestWorst = worst
      copyGranuleCode(best, gc)
    }
    if (over === 0) break
    let allAmplified = true
    for (let b = 0; b < layout.count; b++) if (layout.scalefacMax[b]! > 0 && gc.scalefac[b] === 0) allAmplified = false
    if (allAmplified) break
    let amplified = 0
    for (let b = 0; b < layout.count; b++) {
      if (s.noise[b]! > allowed[b]! && gc.scalefac[b]! < layout.scalefacMax[b]!) {
        gc.scalefac[b]!++
        amplified++
      }
    }
    if (amplified === 0) break
  }
  if (bestWorst === Infinity) emptyGranule(gc)
  else copyGranuleCode(gc, best)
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
  if (gc.blockType !== 0) {
    REGION_ENDS[0] = Math.min(SWITCHED_REGION_LINE, bigEnd)
    REGION_ENDS[1] = bigEnd
    REGION_ENDS[2] = bigEnd
    return REGION_ENDS
  }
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

/** Writes the granule's scalefactors: long bands 0..20 in order, short bands sfb by sfb with each one's three windows. */
function writeScalefactors(sink: BitSink, gc: GranuleCode) {
  const [slen1, slen2] = SLEN[gc.scalefacCompress]!
  const group2Start = gc.blockType === 2 ? SHORT_GROUP1_BANDS * SHORT_WINDOWS : LONG_GROUP1_BANDS
  const end = gc.blockType === 2 ? SHORT_SCALEFAC_BANDS * SHORT_WINDOWS : LONG_SCALEFAC_BANDS
  for (let b = 0; b < end; b++) sink.put(gc.scalefac[b]!, b < group2Start ? slen1 : slen2)
}

/** Writes the side info: main_data_begin, private bits, scfsi (never shared) and each granule's fields. */
function writeSideInfo(sink: BitSink, codes: readonly GranuleCode[], channels: number, mainDataBegin: number) {
  sink.put(mainDataBegin, 9)
  sink.put(0, channels === 1 ? 5 : 3)
  sink.put(0, channels * 4)
  for (const gc of codes) {
    sink.put(gc.part23Bits, 12)
    sink.put(gc.bigValues, 9)
    sink.put(gc.globalGain, 8)
    sink.put(gc.scalefacCompress, 4)
    if (gc.blockType !== 0) {
      sink.put(1, 1)
      sink.put(gc.blockType, 2)
      sink.put(0, 1)
      sink.put(gc.tables[0]!, 5)
      sink.put(gc.tables[1]!, 5)
      for (let w = 0; w < SHORT_WINDOWS; w++) sink.put(gc.subblockGain[w]!, 3)
    } else {
      sink.put(0, 1)
      sink.put(gc.tables[0]!, 5)
      sink.put(gc.tables[1]!, 5)
      sink.put(gc.tables[2]!, 5)
      sink.put(gc.region0Count, 4)
      sink.put(gc.region1Count, 3)
    }
    sink.put(gc.preflag, 1)
    sink.put(gc.scalefacScale, 1)
    sink.put(gc.count1Table, 1)
  }
}

/**
 * Where the frames' main data goes. A frame's main data is a byte stream that runs through the unused part of the
 * earlier frames' bytes: frame f's own bytes (after its header and side info) are `capacity` bytes at `regionAt[f]`,
 * and `streamAt[f]` is how many main-data bytes the frames before it hold. A frame's data starts `main_data_begin`
 * bytes before its own region, so it may sit partly in earlier frames.
 */
interface StreamLayout {
  out: Uint8Array
  rateHz: number
  rateCode: number
  /** The sample rate's long scalefactor band edges. */
  edges: readonly number[]
  channels: number
  sideBytes: number
  /** The file's frame number of audio frame 0 (1 after an Info frame, 0 without one). */
  firstIndex: number
  regionAt: Int32Array
  /** One more entry than there are frames: the stream's length at each frame's start, then at the end. */
  streamAt: Int32Array
  /** Holds a frame's data bytes before they are placed. */
  scratch: Uint8Array
  headSink: BitSink
  dataSink: BitSink
}

function createStreamLayout(
  out: Uint8Array,
  rate: (typeof MPEG1_RATES)[number],
  channels: number,
  firstIndex: number,
  frames: number,
): StreamLayout {
  const rateHz = rate.rateHz
  const sideBytes = sideInfoBytes(channels)
  const regionAt = new Int32Array(frames + 1)
  const streamAt = new Int32Array(frames + 1)
  for (let f = 0; f < frames; f++) {
    const index = firstIndex + f
    regionAt[f] = frameStart(index, rateHz) + HEADER_BYTES + sideBytes
    streamAt[f + 1] = streamAt[f]! + frameBytes(index, rateHz) - HEADER_BYTES - sideBytes
  }
  return {
    out,
    rateHz,
    rateCode: rate.code,
    edges: rate.bands.long,
    channels,
    sideBytes,
    firstIndex,
    regionAt,
    streamAt,
    scratch: new Uint8Array(MAX_MAIN_DATA_BEGIN + 1 + frameBytes(0, 32000) + 1),
    headSink: new BitSink(out, 0),
    dataSink: new BitSink(new Uint8Array(0), 0),
  }
}

/** Main-data bytes frame `f` holds of its own. */
function frameCapacity(layout: StreamLayout, f: number): number {
  return layout.streamAt[f + 1]! - layout.streamAt[f]!
}

/**
 * Writes frame `f`: its header and side info, and its main data (every granule's scalefactors and Huffman bits,
 * then zero stuffing up to `dataBytes`) at `main_data_begin` bytes before the frame's own main-data bytes. Throws
 * when the data would end past the frame's own bytes or start before the stream. Writes `layout` and its output in place.
 */
function emitFrame(
  layout: StreamLayout,
  f: number,
  codes: readonly GranuleCode[],
  mainDataBegin: number,
  dataBytes: number,
) {
  const { out, regionAt, streamAt, scratch, headSink, dataSink } = layout
  const index = layout.firstIndex + f
  const size = frameBytes(index, layout.rateHz)
  const first = streamAt[f]! - mainDataBegin
  if (first < 0) throw new Error('MP3 main_data_begin reaches before the first frame')
  if (first + dataBytes > streamAt[f + 1]! || dataBytes > scratch.length) {
    throw new Error('MP3 frame overran its byte count')
  }
  headSink.position = frameStart(index, layout.rateHz) * 8
  writeHeader(
    headSink,
    layout.rateCode,
    size - Math.floor((144 * BITRATE_KBPS * 1000) / layout.rateHz),
    layout.channels,
  )
  writeSideInfo(headSink, codes, layout.channels, mainDataBegin)
  scratch.fill(0, 0, dataBytes)
  dataSink.bytes = scratch
  dataSink.position = 0
  for (const gc of codes) {
    writeScalefactors(dataSink, gc)
    writeGranuleData(dataSink, gc, layout.edges)
  }
  if (dataSink.position > dataBytes * 8) throw new Error('MP3 frame overran its byte count')
  // Walk back to the frame that holds the first byte, then forward through the regions.
  let k = f
  while (streamAt[k]! > first) k--
  let pos = first
  for (let i = 0; i < dataBytes; i++, pos++) {
    while (pos >= streamAt[k + 1]!) k++
    out[regionAt[k]! + (pos - streamAt[k]!)] = scratch[i]!
  }
}

/**
 * The block type of a granule from the one before it and whether it and the next one hold an attack. An attack is
 * short, and so is the granule after a start. A granule before an attack is a start; one after a short granule is a
 * stop, unless an attack follows it at once, when it stays short so a stop never meets a start. Past either end of
 * the stream counts as no attack and as a normal block.
 */
export function nextBlockType(previous: BlockType, attackNow: boolean, attackNext: boolean): BlockType {
  if (attackNow || previous === 1) return 2
  if (previous === 2) return attackNext ? 2 : 3
  return attackNext ? 1 : 0
}

/** The block type of every granule, from whether each one holds an attack. */
export function blockTypeSequence(attacks: ArrayLike<boolean>): BlockType[] {
  const types: BlockType[] = []
  let previous: BlockType = 0
  for (let g = 0; g < attacks.length; g++) {
    previous = nextBlockType(previous, attacks[g]!, g + 1 < attacks.length && attacks[g + 1]!)
    types.push(previous)
  }
  return types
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
/** What `encodeMp3` can be told. */
export interface Mp3Options {
  /** false keeps every granule a long block, whatever the psychoacoustic model says. For tests that compare against long-only output. */
  blockSwitching?: boolean
}

/**
 * Encodes `audio` as an MP3 at 192 kbps. The file must be 32, 44.1 or 48 kHz with one or two channels. Samples clip
 * at full scale and NaN becomes 0. The first frame is an Info frame whose LAME tag gives the delay and padding.
 */
export function encodeMp3(audio: Audio, options: Mp3Options = {}): Uint8Array {
  const rate = MPEG1_RATES.find((r) => r.rateHz === audio.format.sampleRate)
  if (!rate) throw new Error('MP3 export needs a 32, 44.1 or 48 kHz file')
  const channels = audio.data.length
  if (channels < 1 || channels > 2) throw new Error('MP3 export needs one or two channels')
  const blockSwitching = options.blockSwitching !== false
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
  const psyStates = padded.map(() => createPsyState(rateHz))
  let current: PsyResult[] = padded.map(() => createPsyResult())
  let upcoming: PsyResult[] = padded.map(() => createPsyResult())
  const slots = 2 * channels
  const spectra = Array.from({ length: slots }, () => new Float64Array(LINE_COUNT))
  const codes = Array.from({ length: slots }, () => createGranuleCode())
  const scratch = createScratch()
  const longLayoutBands = longLayout(rate.bands.long)
  const shortLayoutBands = shortLayout(rate.bands.short)
  const layout = createStreamLayout(out, rate, channels, 1, audioFrames)
  const granules = 2 * audioFrames

  // The psychoacoustic model runs one granule ahead, so a granule knows whether an attack follows it.
  if (granules > 0) {
    for (let ch = 0; ch < channels; ch++) analyzePsy(psyStates[ch]!, padded[ch]!, 0, upcoming[ch]!)
  }
  let previousType: BlockType = 0
  let dataEnd = 0
  for (let f = 0; f < audioFrames; f++) {
    const capacityBytes = frameCapacity(layout, f)
    const reservoirBytes = layout.streamAt[f]! - dataEnd
    const meanBits = Math.floor((capacityBytes * 8) / slots)
    let leftBits = (capacityBytes + reservoirBytes) * 8
    for (let gr = 0; gr < 2; gr++) {
      const g = 2 * f + gr
      const swap = current
      current = upcoming
      upcoming = swap
      if (g + 1 < granules) {
        for (let ch = 0; ch < channels; ch++)
          analyzePsy(psyStates[ch]!, padded[ch]!, (g + 1) * LINE_COUNT, upcoming[ch]!)
      }
      let attackNow = false
      let attackNext = false
      for (let ch = 0; ch < channels; ch++) {
        if (current[ch]!.attack) attackNow = true
        if (g + 1 < granules && upcoming[ch]!.attack) attackNext = true
      }
      const type = nextBlockType(previousType, blockSwitching && attackNow, blockSwitching && attackNext)
      previousType = type
      for (let ch = 0; ch < channels; ch++) {
        const slot = gr * channels + ch
        analyzeGranule(banks[ch]!, padded[ch]!, g * LINE_COUNT, type, spectra[slot]!, rate.bands.short)
        const gc = codes[slot]!
        gc.blockType = type
        const surplusBits = Math.max(0, leftBits - (slots - slot) * meanBits)
        // The granule's share of the surplus is split over its channels, so the left channel doesn't take it first.
        const share =
          (type === 2 ? SWITCHED_SURPLUS_SHARE : LONG_SURPLUS_SHARE * Math.min(1, current[ch]!.pe / PE_SWITCH_BITS)) /
          (channels - ch)
        const ownBits = type === 2 ? meanBits : meanBits * (1 - LONG_RESERVE_SHARE)
        const result = current[ch]!
        fitGranule(
          spectra[slot]!,
          type === 2 ? result.allowedShort : result.allowedLong,
          gc,
          scratch,
          rate.bands.long,
          type === 2 ? shortLayoutBands : longLayoutBands,
          Math.floor(ownBits + share * surplusBits),
        )
        leftBits -= gc.part23Bits
      }
    }
    let usedBits = 0
    for (let slot = 0; slot < slots; slot++) usedBits += codes[slot]!.part23Bits
    const first = layout.streamAt[f]! - reservoirBytes
    let end = first + Math.ceil(usedBits / 8)
    // Bytes a frame leaves beyond what the next frame can reach back to are stuffing.
    const reach = layout.streamAt[f + 1]! - maxMainDataBegin(frameBytes(f + 2, rateHz))
    if (end < reach) end = reach
    emitFrame(layout, f, codes, reservoirBytes, end - first)
    dataEnd = end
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
  /** 576 signed quantised lines (for a short granule, in bitstream order: per band, window 0's lines, then 1's, then 2's). */
  values: ArrayLike<number>
  globalGain: number
  /** The table_select of the three regions (the third is not written for a block-switched granule). */
  tables: readonly [number, number, number]
  /** Region boundaries for a long granule; a block-switched granule has them fixed at 36 and 576. */
  region0Count: number
  region1Count: number
  /** 0 for count1 table A, 1 for B. */
  count1Table: 0 | 1
  /** 0 normal (default), 1 start, 2 short, 3 stop. */
  blockType?: BlockType
  /** Scalefactors by band: long bands 0..20, or short bands sfb * 3 + window for sfb 0..11. Missing ones are 0. */
  scalefactors?: ArrayLike<number>
  /** The `scalefac_compress` code. Left out, the smallest one that holds the scalefactors. */
  scalefacCompress?: number
  scalefacScale?: 0 | 1
  preflag?: 0 | 1
  /** The three windows' `subblock_gain` of a short granule. */
  subblockGain?: readonly [number, number, number]
}

/** One frame of a hand-built stream. */
export interface QuantizedFrame {
  /** 2 granules for mono, 4 for stereo, granule-major. */
  granules: readonly QuantizedGranule[]
  /** `main_data_begin`: bytes before this frame's own main-data bytes at which its data starts. Default 0. */
  mainDataBegin?: number
}

function codeFromQuantized(g: QuantizedGranule, rate: (typeof MPEG1_RATES)[number]): GranuleCode {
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
  gc.blockType = g.blockType ?? 0
  gc.bigValues = bigEnd / 2
  gc.count1Quads = quads
  gc.count1Table = g.count1Table
  gc.globalGain = g.globalGain
  gc.tables.set(g.tables)
  gc.region0Count = g.region0Count
  gc.region1Count = g.region1Count
  gc.scalefacScale = g.scalefacScale ?? 0
  gc.preflag = g.preflag ?? 0
  if (g.subblockGain) gc.subblockGain.set(g.subblockGain)
  if (g.scalefactors)
    for (let b = 0; b < BAND_SLOTS && b < g.scalefactors.length; b++) gc.scalefac[b] = g.scalefactors[b]!
  const layout = gc.blockType === 2 ? shortLayout(rate.bands.short) : longLayout(rate.bands.long)
  if (g.scalefacCompress === undefined) {
    if (!chooseCompress(gc, layout)) throw new Error('Scalefactors do not fit any scalefac_compress')
  } else {
    gc.scalefacCompress = g.scalefacCompress
    const [slen1, slen2] = SLEN[g.scalefacCompress]!
    gc.part2Bits = layout.group1Bands * slen1 + layout.group2Bands * slen2
  }
  gc.part23Bits = gc.part2Bits + granuleBits(gc, rate.bands.long)
  if (gc.part23Bits > MAX_PART23_BITS) throw new Error('Quantized granule does not fit part2_3_length')
  return gc
}

/**
 * Packs a run of MPEG-1 frames (header, side info and main data) from already quantised granules, with no Info
 * frame. Each frame's data starts `mainDataBegin` bytes before its own main-data bytes, so a test can spread one
 * frame over the end of another. The tables are used as given, so a test can code the same values several ways.
 */
export function packQuantizedStream(sampleRateHz: number, frames: readonly QuantizedFrame[]): Uint8Array {
  const rate = MPEG1_RATES.find((r) => r.rateHz === sampleRateHz)
  if (!rate) throw new Error('MP3 export needs a 32, 44.1 or 48 kHz file')
  const granuleCount = frames[0]?.granules.length ?? 2
  if (granuleCount !== 2 && granuleCount !== 4) throw new Error('A frame needs 2 granules (mono) or 4 (stereo)')
  const channels = granuleCount / 2
  const out = new Uint8Array(frameStart(frames.length, sampleRateHz))
  const layout = createStreamLayout(out, rate, channels, 0, frames.length)
  let dataEnd = 0
  frames.forEach((frame, f) => {
    if (frame.granules.length !== granuleCount) throw new Error('Every frame needs the same number of granules')
    const codes = frame.granules.map((g) => codeFromQuantized(g, rate))
    const mainDataBegin = frame.mainDataBegin ?? 0
    if (mainDataBegin < 0 || mainDataBegin > MAX_MAIN_DATA_BEGIN) throw new Error('MP3 main_data_begin is out of range')
    const first = layout.streamAt[f]! - mainDataBegin
    if (first < dataEnd) throw new Error('Quantized frame data overlaps the frame before it')
    const bits = codes.reduce((sum, gc) => sum + gc.part23Bits, 0)
    const bytes = Math.ceil(bits / 8)
    if (first + bytes > layout.streamAt[f + 1]!) throw new Error('Quantized frame does not fit')
    emitFrame(layout, f, codes, mainDataBegin, bytes)
    dataEnd = first + bytes
  })
  return out
}

/** Packs one MPEG-1 frame from already quantised granules: two for mono, four for stereo in granule-major order. */
export function packQuantizedFrame(sampleRateHz: number, granules: readonly QuantizedGranule[]): Uint8Array {
  return packQuantizedStream(sampleRateHz, [{ granules }])
}

/**
 * The MP3 sample rate for a file at `rateHz`: 32000, 44100 or 48000. The nearest one in a whole ratio to `rateHz`
 * (88.2 kHz to 44.1, 22.05 kHz to 44.1), which keeps the resample cheap, else the nearest.
 */
export function mp3RateHz(rateHz: number): number {
  const rates = MPEG1_RATES.map((r) => r.rateHz)
  const whole = rates.filter((r) => Math.max(r, rateHz) % Math.min(r, rateHz) === 0)
  const pool = whole.length > 0 ? whole : rates
  return pool.reduce((best, r) => (Math.abs(r - rateHz) < Math.abs(best - rateHz) ? r : best))
}

/**
 * Encodes `audio` as an MP3 at any sample rate. A rate MP3 can't carry is resampled first, to the rate `mp3RateHz`
 * picks; the input arrays are left as they are.
 */
export function encodeMp3File(audio: Audio): Uint8Array {
  const { sampleRate: fromHz } = audio.format
  const toHz = mp3RateHz(fromHz)
  if (toHz === fromHz) return encodeMp3(audio)
  const data = audio.data.map((ch) => resample(ch, { fromHz, toHz, quality: 400, prePost: true }))
  return encodeMp3({ format: { ...audio.format, sampleRate: toHz }, data })
}
