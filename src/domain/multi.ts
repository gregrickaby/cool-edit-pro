// Multitrack effects: effects that read one or more waves and write one or more new waves, such as Frequency Band
// Splitter, Vocoder and Envelope Follower. They run apart from `processChain`, whose steps read and write one wave.

import { matchChannels, type Channels } from './audio.ts'
import { clampBandSplitter, splitBands, type BandSplitterSettings } from './effects/band-splitter.ts'
import { applyEnvelopeFollower, type EnvelopeFollowerSettings } from './effects/envelope-follower.ts'
import { applyVocoder, type VocoderSettings } from './effects/vocoder.ts'

/** One multitrack effect and its settings. */
export type MultiStep =
  | { effect: 'band-splitter'; params: BandSplitterSettings }
  /** Inputs: the control wave (the voice), then the process wave (the synth). */
  | { effect: 'vocoder'; params: VocoderSettings }
  /** Inputs: the analysis wave, then the process wave. */
  | { effect: 'envelope-follower'; params: EnvelopeFollowerSettings }

/** A source wave: its rate and channels. */
export interface MultiInput {
  sampleRate: number
  data: Channels
}

/** How many input waves the effect reads. */
export function multiInputCount(step: MultiStep): number {
  return step.effect === 'band-splitter' ? 1 : 2
}

/** How many waves the effect writes: one per band for Frequency Band Splitter, else one. */
export function multiOutputCount(step: MultiStep, sampleRate: number): number {
  return step.effect === 'band-splitter' ? clampBandSplitter(step.params, sampleRate).bands : 1
}

/**
 * Copies the inputs to one shape: the first input's length, with the others padded with silence or cut, and stereo
 * when any input is stereo, a mono input copied to both sides. Every array returned is a new copy, even when the same
 * wave comes twice. Throws when the sample rates differ.
 */
export function matchInputs(inputs: readonly MultiInput[]): Float32Array[][] {
  const [first] = inputs
  if (!first) return []
  if (inputs.some((w) => w.sampleRate !== first.sampleRate))
    throw new Error('The waves must have the same sample rate.')
  const frames = first.data[0]?.length ?? 0
  const channels: 1 | 2 = inputs.some((w) => w.data.length === 2) ? 2 : 1
  return inputs.map((w) =>
    matchChannels(w.data, channels).map((c) => {
      if (c.length === frames) return c
      const out = new Float32Array(frames)
      out.set(c.subarray(0, frames))
      return out
    }),
  )
}

/**
 * Runs a multitrack effect on inputs of the same channels and length (see `matchInputs`). Returns one channel set
 * per output wave, in the effect's order: lowest band first for Frequency Band Splitter.
 */
export function processMulti(inputs: readonly Channels[], sampleRate: number, step: MultiStep): Float32Array[][] {
  const count = multiInputCount(step)
  if (inputs.length !== count) throw new Error(`The effect needs ${count} input wave${count === 1 ? '' : 's'}.`)
  switch (step.effect) {
    case 'band-splitter':
      return splitBands(inputs[0], step.params, sampleRate)
    case 'vocoder':
      return [applyVocoder(inputs[0], inputs[1], step.params, sampleRate)]
    case 'envelope-follower':
      return [Array.from(applyEnvelopeFollower(inputs[0], inputs[1], step.params, sampleRate))]
  }
}
