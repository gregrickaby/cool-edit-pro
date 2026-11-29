import type { Channels } from '../audio.ts'

/** Invert: flips the sign of every sample, a 180 degree phase turn. Returns new arrays and leaves the input alone. */
export function invertChannels(data: Channels): Float32Array[] {
  return data.map((channel) => channel.map((v) => -v))
}
