import type { Channels } from '../audio.ts'

/** Reverse: the samples of each channel in the opposite order. Returns new arrays and leaves the input alone. */
export function reverseChannels(data: Channels): Float32Array[] {
  return data.map((channel) => channel.toReversed())
}
