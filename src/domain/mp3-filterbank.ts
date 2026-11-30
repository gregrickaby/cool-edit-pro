// The MPEG-1 Layer III analysis hybrid filterbank (ISO/IEC 11172-3): a 32-band polyphase filterbank, an MDCT in
// every band (36 points for normal, start and stop blocks, three 12-point transforms for short blocks), and the
// alias-reduction butterflies of the long shapes. One `ChannelFilterbank` owns the history of one
// channel and every scratch array, so a granule is analysed without allocating.

import { ANALYSIS_WINDOW } from './mp3-tables.ts'

export const SUBBANDS = 32
export const SLOTS_PER_GRANULE = 18
export const GRANULE_SAMPLES = SUBBANDS * SLOTS_PER_GRANULE
const WINDOW_TAPS = 512
const MDCT_POINTS = 2 * SLOTS_PER_GRANULE

/** The decoder's inverse MDCT sums 18 terms with no normalisation, which gives a gain of 9 on windowed overlap. */
const MDCT_GAIN = 1 / 9

/** The 12-point decoder IMDCT sums 6 terms with no normalisation, which gives a gain of 3 on windowed overlap. */
const SHORT_MDCT_GAIN = 1 / 3

const SHORT_POINTS = 12
const SHORT_LINES = 6
const SHORT_WINDOW_COUNT = 3

/** Where the first short window starts in a band's 36 subband samples; each next one starts 6 later. */
const SHORT_FIRST_OFFSET = 6

/** Block types by their `block_type` side info value: 0 normal, 1 start, 2 short, 3 stop. */
export type BlockType = 0 | 1 | 2 | 3

/** Matrixing coefficients M[k][i] = cos((2k + 1)(i - 16)pi / 64) of the polyphase filterbank. */
const MATRIX = new Float64Array(SUBBANDS * 64)
for (let k = 0; k < SUBBANDS; k++) {
  for (let i = 0; i < 64; i++) MATRIX[k * 64 + i] = Math.cos(((2 * k + 1) * (i - 16) * Math.PI) / 64)
}

/** MDCT basis cos(pi / 72 * (2n + 1 + 18)(2k + 1)), indexed `k * 36 + n`. */
const MDCT_BASIS = new Float64Array(SLOTS_PER_GRANULE * MDCT_POINTS)
for (let k = 0; k < SLOTS_PER_GRANULE; k++) {
  for (let n = 0; n < MDCT_POINTS; n++) {
    MDCT_BASIS[k * MDCT_POINTS + n] = Math.cos((Math.PI / 72) * (2 * n + 1 + SLOTS_PER_GRANULE) * (2 * k + 1))
  }
}

/** MDCT basis cos(pi / 24 * (2n + 1 + 6)(2k + 1)), indexed `k * 12 + n`. */
const SHORT_BASIS = new Float64Array(SHORT_LINES * SHORT_POINTS)
for (let k = 0; k < SHORT_LINES; k++) {
  for (let n = 0; n < SHORT_POINTS; n++) {
    SHORT_BASIS[k * SHORT_POINTS + n] = Math.cos((Math.PI / 24) * (2 * n + 1 + SHORT_LINES) * (2 * k + 1))
  }
}

/** The 12-point sine window of a short block. */
export const SHORT_WINDOW = Float64Array.from({ length: SHORT_POINTS }, (_, n) => Math.sin((Math.PI / 12) * (n + 0.5)))

/** The half window of a 12-point short block, used by the start and stop shapes. */
const shortSine = (n: number) => SHORT_WINDOW[n]!

/**
 * The windows by block type: 36 points for normal, start and stop blocks (the start and stop shapes join the sine
 * window to short blocks), and the 12-point sine window that each of a short block's three transforms uses.
 */
export const MDCT_WINDOWS: readonly Float64Array[] = [0, 1, 2, 3].map((type) => {
  if (type === 2) return SHORT_WINDOW
  const w = new Float64Array(MDCT_POINTS)
  const sine = (n: number) => Math.sin((Math.PI / MDCT_POINTS) * (n + 0.5))
  for (let n = 0; n < MDCT_POINTS; n++) {
    if (type === 0) w[n] = sine(n)
    else if (type === 1) {
      // Start: sine rise, flat top, then the falling half of a short window, then zeros.
      w[n] = n < 18 ? sine(n) : n < 24 ? 1 : n < 30 ? shortSine(n - 18) : 0
    } else {
      // Stop: the mirror image of start.
      w[n] = n < 6 ? 0 : n < 12 ? shortSine(n - 6) : n < 18 ? 1 : sine(n)
    }
  }
  return w
})

/** cs and ca of the alias-reduction butterflies, from the standard's c[i]. */
const ALIAS_COEFFS = [-0.6, -0.535, -0.33, -0.185, -0.095, -0.041, -0.0142, -0.0037]
export const ALIAS_CS = Float64Array.from(ALIAS_COEFFS, (c) => 1 / Math.sqrt(1 + c * c))
export const ALIAS_CA = Float64Array.from(ALIAS_COEFFS, (c) => c / Math.sqrt(1 + c * c))

/** History and scratch space of one channel's analysis. */
export interface ChannelFilterbank {
  /** The newest 512 input samples, newest first, as the standard's X vector. */
  history: Float64Array
  /** Per band, the previous granule's 18 subband samples then the current granule's. */
  subband: Float64Array
  partial: Float64Array
  slot: Float64Array
  /** 576 values of scratch for reordering short-block lines. */
  reorder: Float64Array
}

/** A filterbank with silent history. */
export function createChannelFilterbank(): ChannelFilterbank {
  return {
    history: new Float64Array(WINDOW_TAPS),
    subband: new Float64Array(SUBBANDS * MDCT_POINTS),
    partial: new Float64Array(64),
    slot: new Float64Array(SUBBANDS),
    reorder: new Float64Array(GRANULE_SAMPLES),
  }
}

/**
 * Pushes 32 samples (`input[offset..offset + 32)`, oldest first) through the polyphase filterbank and writes the
 * 32 subband samples to `out`. Writes `fb.history` and `out` in place.
 */
export function analyzePolyphase(fb: ChannelFilterbank, input: ArrayLike<number>, offset: number, out: Float64Array) {
  const x = fb.history
  x.copyWithin(SUBBANDS, 0, WINDOW_TAPS - SUBBANDS)
  for (let i = 0; i < SUBBANDS; i++) x[SUBBANDS - 1 - i] = input[offset + i]!
  const y = fb.partial
  for (let i = 0; i < 64; i++) {
    let sum = 0
    for (let j = 0; j < 8; j++) sum += ANALYSIS_WINDOW[i + 64 * j]! * x[i + 64 * j]!
    y[i] = sum
  }
  for (let k = 0; k < SUBBANDS; k++) {
    let sum = 0
    const row = k * 64
    for (let i = 0; i < 64; i++) sum += MATRIX[row + i]! * y[i]!
    out[k] = sum
  }
}

/**
 * The MDCT of one band: `out[outOffset + k] = sum over n of window[n] * input[inputOffset + n] *
 * cos(pi / 72 * (2n + 1 + 18)(2k + 1))`, k = 0..17, n = 0..35, with no scaling. Writes `out` in place.
 */
export function mdct36(
  input: Float64Array,
  inputOffset: number,
  window: Float64Array,
  out: Float64Array,
  outOffset: number,
) {
  for (let k = 0; k < SLOTS_PER_GRANULE; k++) {
    let sum = 0
    const row = k * MDCT_POINTS
    for (let n = 0; n < MDCT_POINTS; n++) sum += window[n]! * input[inputOffset + n]! * MDCT_BASIS[row + n]!
    out[outOffset + k] = sum
  }
}

/**
 * The MDCT of one short window: `out[outOffset + k * outStride] = sum over n of window[n] * input[inputOffset + n] *
 * cos(pi / 24 * (2n + 1 + 6)(2k + 1))`, k = 0..5, n = 0..11, with no scaling. Writes `out` in place.
 */
export function mdct12(
  input: Float64Array,
  inputOffset: number,
  window: Float64Array,
  out: Float64Array,
  outOffset: number,
  outStride = 1,
) {
  for (let k = 0; k < SHORT_LINES; k++) {
    let sum = 0
    const row = k * SHORT_POINTS
    for (let n = 0; n < SHORT_POINTS; n++) sum += window[n]! * input[inputOffset + n]! * SHORT_BASIS[row + n]!
    out[outOffset + k * outStride] = sum
  }
}

/**
 * Converts the 576 lines of a short granule from subband order to the bitstream's scalefactor band order. In
 * subband order, line `f` (0..191) of window `w` (0..2) is at `18 * floor(f / 6) + 3 * (f % 6) + w`, which is what a
 * decoder's reorder step produces. In bitstream order, each short band `s` (lines `shortEdges[s]` up to
 * `shortEdges[s + 1]`, width `m`) holds all of window 0's lines, then window 1's, then window 2's, starting at
 * `3 * shortEdges[s]`: line `f` of window `w` is at `3 * shortEdges[s] + w * m + f - shortEdges[s]`. Writes
 * `spectrum` in place, with `scratch` (576 values) as working space.
 */
export function reorderShort(spectrum: Float64Array, shortEdges: readonly number[], scratch: Float64Array) {
  scratch.set(spectrum.subarray(0, GRANULE_SAMPLES))
  for (let s = 0; s + 1 < shortEdges.length; s++) {
    const start = shortEdges[s]!
    const width = shortEdges[s + 1]! - start
    for (let w = 0; w < SHORT_WINDOW_COUNT; w++) {
      for (let f = start; f < start + width; f++) {
        const source = SLOTS_PER_GRANULE * Math.floor(f / SHORT_LINES) + SHORT_WINDOW_COUNT * (f % SHORT_LINES) + w
        spectrum[SHORT_WINDOW_COUNT * start + w * width + f - start] = scratch[source]!
      }
    }
  }
}

/**
 * The encoder's alias-reduction butterflies across the 31 band edges of `spectrum[0..576)`, the inverse rotation
 * of the decoder's. Writes `spectrum` in place. Long blocks only.
 */
export function aliasReduce(spectrum: Float64Array) {
  for (let sb = 1; sb < SUBBANDS; sb++) {
    const edge = sb * SLOTS_PER_GRANULE
    for (let i = 0; i < 8; i++) {
      const lower = spectrum[edge - 1 - i]!
      const upper = spectrum[edge + i]!
      spectrum[edge - 1 - i] = lower * ALIAS_CS[i]! + upper * ALIAS_CA[i]!
      spectrum[edge + i] = upper * ALIAS_CS[i]! - lower * ALIAS_CA[i]!
    }
  }
}

/**
 * Analyses one granule: 576 samples from `input[offset..]` become 576 spectral lines in `spectrum`, band by band
 * (`spectrum[18 * band + line]`), after the MDCT of `blockType` and alias reduction. The lines are scaled so a
 * decoder's unnormalised inverse MDCT returns unit gain. Short blocks (type 2) take `shortEdges`, the sample rate's
 * `bands.short`: they get no alias reduction, and the lines come out in the bitstream order that `reorderShort`
 * describes. Writes `fb` and `spectrum` in place.
 */
export function analyzeGranule(
  fb: ChannelFilterbank,
  input: ArrayLike<number>,
  offset: number,
  blockType: BlockType,
  spectrum: Float64Array,
  shortEdges?: readonly number[],
) {
  const window = MDCT_WINDOWS[blockType]!
  if (blockType === 2 && !shortEdges) throw new Error('Short blocks need the short band edges')
  const { subband, slot } = fb
  for (let t = 0; t < SLOTS_PER_GRANULE; t++) {
    analyzePolyphase(fb, input, offset + t * SUBBANDS, slot)
    // Odd bands run backwards in frequency after the polyphase stage; flipping every odd slot undoes it, as the
    // decoder does after its inverse MDCT.
    const flip = t & 1
    for (let sb = 0; sb < SUBBANDS; sb++) {
      subband[sb * MDCT_POINTS + SLOTS_PER_GRANULE + t] = flip && sb & 1 ? -slot[sb]! : slot[sb]!
    }
  }
  const short = blockType === 2
  for (let sb = 0; sb < SUBBANDS; sb++) {
    const base = sb * MDCT_POINTS
    if (short) {
      for (let w = 0; w < SHORT_WINDOW_COUNT; w++) {
        mdct12(subband, base + SHORT_FIRST_OFFSET + SHORT_LINES * w, window, spectrum, sb * SLOTS_PER_GRANULE + w, 3)
      }
    } else mdct36(subband, base, window, spectrum, sb * SLOTS_PER_GRANULE)
    subband.copyWithin(base, base + SLOTS_PER_GRANULE, base + MDCT_POINTS)
  }
  if (short) reorderShort(spectrum, shortEdges!, fb.reorder)
  else aliasReduce(spectrum)
  const gain = short ? SHORT_MDCT_GAIN : MDCT_GAIN
  for (let i = 0; i < GRANULE_SAMPLES; i++) spectrum[i] = spectrum[i]! * gain
}
