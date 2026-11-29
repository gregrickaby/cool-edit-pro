// Smooth all edit boundaries by crossfading: the first and last frames of an effect's output fade in from, and back
// out to, the audio it replaced, so the edit has no step at either edge.

import type { EffectId } from './settings.ts'

/**
 * The effects Cool Edit crossfades. Each one is flagged to crossfade; the
 * others, such as Amplify, Echo and Normalize, are written as they come out.
 */
export const CROSSFADED_EFFECTS: ReadonlySet<EffectId> = new Set<EffectId>([
  'brainwave-synchronizer',
  'channel-mixer',
  'chorus',
  'convolution',
  'delay',
  'distortion',
  'doppler-shifter',
  'dynamic-delay',
  'dynamic-eq',
  'dynamics',
  'echo-chamber',
  'fft-filter',
  'flanger',
  'full-reverb',
  'graphic-phase-shifter',
  'hiss-reduction',
  'multitap-delay',
  'noise-reduction',
  'notch-filter',
  'pan-expand',
  'parametric-equalizer',
  'pitch-bender',
  'quickverb',
  'reverb',
  'scientific-filters',
  'stereo-field-rotate',
  'stretch',
  'sweeping-phaser',
  'tones',
])

/** The fade length in frames: `ms` at the rate, truncated, held to a quarter of the selection. */
export function crossfadeFrames(ms: number, sampleRate: number, selectionFrames: number): number {
  const frames = Math.trunc(sampleRate * ms * 0.001)
  return Math.max(0, Math.min(frames, selectionFrames >> 2))
}

/**
 * Fades `wet` in from `dry` over its first `fadeFrames` frames (with `atStart`) and back out to `dry` over its last
 * (with `atEnd`), on a sine-squared curve. Both are one channel of the same length. Returns a new array.
 */
export function crossfadeEdges(
  dry: Float32Array,
  wet: Float32Array,
  fadeFrames: number,
  atStart: boolean,
  atEnd: boolean,
): Float32Array {
  const out = wet.slice()
  const n = Math.min(fadeFrames, out.length)
  if (n <= 0) return out
  const weight = (i: number) => Math.sin((i * Math.PI) / (2 * n)) ** 2
  if (atStart) {
    for (let i = 0; i < n; i++) {
      const w = weight(i)
      out[i] = dry[i] * (1 - w) + wet[i] * w
    }
  }
  if (atEnd) {
    const from = out.length - n
    for (let j = 0; j < n; j++) {
      const w = weight(j)
      out[from + j] = wet[from + j] * (1 - w) + dry[from + j] * w
    }
  }
  return out
}
