// The audio model: a sample format, and a list of channels that share one length.

/** Bits per sample. 32 means 32-bit float. */
export type Bits = 8 | 16 | 32

export interface SampleFormat {
  sampleRate: number
  bits: Bits
  channels: 1 | 2
}

/** Which channels an edit touches. Mono files always use both. */
export type EditChannel = 'both' | 'left' | 'right'

/** Channel indices an edit on `channel` touches, in a file of `count` channels. */
export function laneIndices(channel: EditChannel, count: number): number[] {
  if (count < 2 || channel === 'both') return Array.from({ length: count }, (_, i) => i)
  return [channel === 'left' ? 0 : 1]
}

/** One array per channel, all the same length. */
export type Channels = readonly Float32Array[]

export interface Audio {
  format: SampleFormat
  data: Channels
}

/** Samples per channel. 0 when there are no channels. */
export function frameCount(data: Channels): number {
  return data.length ? data[0].length : 0
}

/** Bytes held by all channels. */
export function byteLength(data: Channels): number {
  return data.reduce((n, c) => n + c.byteLength, 0)
}

/** Audio of `frames` samples of silence per channel. */
export function silentAudio(format: SampleFormat, frames: number): Audio {
  return { format, data: Array.from({ length: format.channels }, () => new Float32Array(frames)) }
}

/** Copies `clip` to `count` channels: mono is copied to both sides, stereo is averaged down to mono. */
export function matchChannels(clip: Channels, count: 1 | 2): Float32Array[] {
  if (clip.length === count || clip.length === 0) return clip.map((c) => c.slice())
  if (count === 2) return [clip[0].slice(), clip[0].slice()]
  const [l, r] = clip
  const out = new Float32Array(l.length)
  for (let i = 0; i < out.length; i++) out[i] = (l[i] + r[i]) / 2
  return [out]
}
