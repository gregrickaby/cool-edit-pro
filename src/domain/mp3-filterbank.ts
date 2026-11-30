// The MPEG-1 Layer III analysis hybrid filterbank (ISO/IEC 11172-3): a 32-band polyphase filterbank, a 36-point
// MDCT in every band, and the alias-reduction butterflies. One `ChannelFilterbank` owns the history of one
// channel and every scratch array, so a granule is analysed without allocating.

import { ANALYSIS_WINDOW } from './mp3-tables.ts'

export const SUBBANDS = 32
export const SLOTS_PER_GRANULE = 18
export const GRANULE_SAMPLES = SUBBANDS * SLOTS_PER_GRANULE
const WINDOW_TAPS = 512
const MDCT_POINTS = 2 * SLOTS_PER_GRANULE

/** The decoder's inverse MDCT sums 18 terms with no normalisation, which gives a gain of 9 on windowed overlap. */
const MDCT_GAIN = 1 / 9

/** Block types by their `block_type` side info value. Only the long-block shapes are implemented. */
export type BlockType = 0 | 1 | 3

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

/** The half window of a 12-point short block, used by the start and stop shapes. */
const shortSine = (n: number) => Math.sin((Math.PI / 12) * (n + 0.5))

/**
 * The 36-point windows by block type: the sine window for normal blocks, and the start and stop shapes that join
 * it to short blocks. Short blocks themselves are not implemented yet.
 */
export const MDCT_WINDOWS: readonly (Float64Array | null)[] = [0, 1, 2, 3].map((type) => {
  if (type === 2) return null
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
}

/** A filterbank with silent history. */
export function createChannelFilterbank(): ChannelFilterbank {
  return {
    history: new Float64Array(WINDOW_TAPS),
    subband: new Float64Array(SUBBANDS * MDCT_POINTS),
    partial: new Float64Array(64),
    slot: new Float64Array(SUBBANDS),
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
 * decoder's unnormalised inverse MDCT returns unit gain. Writes `fb` and `spectrum` in place.
 */
export function analyzeGranule(
  fb: ChannelFilterbank,
  input: ArrayLike<number>,
  offset: number,
  blockType: BlockType,
  spectrum: Float64Array,
) {
  const window = MDCT_WINDOWS[blockType]
  if (!window) throw new Error('Short blocks are not supported')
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
  for (let sb = 0; sb < SUBBANDS; sb++) {
    mdct36(subband, sb * MDCT_POINTS, window, spectrum, sb * SLOTS_PER_GRANULE)
    subband.copyWithin(sb * MDCT_POINTS, sb * MDCT_POINTS + SLOTS_PER_GRANULE, (sb + 1) * MDCT_POINTS)
  }
  aliasReduce(spectrum)
  for (let i = 0; i < GRANULE_SAMPLES; i++) spectrum[i] = spectrum[i]! * MDCT_GAIN
}
