// Shared pieces of the multitrack effect dialogs (Frequency Band Splitter, Vocoder, Envelope Follower): the name of a
// new output wave, and Preview through the dialog context's multi port.

import type { Channels } from '../../domain/audio.ts'
import type { MultiStep } from '../../domain/multi.ts'
import type { PreviewPlayer } from './preview.ts'
import type { MultiPort } from './types.ts'

/** The lowest `Track N` that no file is named. */
export function nextTrackName(names: readonly string[]): string {
  const used = new Set(names)
  let n = 1
  while (used.has(`Track ${n}`)) n++
  return `Track ${n}`
}

/** The waves summed sample by sample, in the first wave's shape. */
export function mixWaves(waves: readonly Channels[]): Float32Array[] {
  const [first] = waves
  if (!first) return []
  return first.map((c, ch) => {
    const out = new Float32Array(c.length)
    for (const w of waves) {
      const src = w[ch]
      if (src) for (let i = 0; i < out.length && i < src.length; i++) out[i] += src[i]
    }
    return out
  })
}

/** What a multitrack Preview plays: the step on the sources, or with `bypass`, the source at `dry` as it is. */
export type MultiPreviewKey = {
  step: MultiStep
  sources: readonly string[]
  dry: number
  bypass: boolean
} | null

export interface MultiClip {
  channels: Channels
  sampleRate: number
}

/**
 * A preview player for `mountPreviewWith` on the multi port. `pick` turns the effect's output waves into the one to
 * play. The clip plays at the first source's rate, which every output takes.
 */
export function multiPreviewPlayer(
  port: MultiPort,
  pick: (waves: Channels[]) => Channels,
): PreviewPlayer<MultiPreviewKey, MultiClip> {
  return {
    async render(key) {
      if (!key) return null
      const first = port.sources().find((w) => w.id === key.sources[0])
      if (!first) return null
      const sampleRate = first.format.sampleRate
      if (key.bypass) {
        const dry = await port.dry(key.sources, key.dry)
        return dry ? { channels: dry, sampleRate } : null
      }
      const waves = await port.preview(key.step, key.sources)
      return waves ? { channels: pick(waves), sampleRate } : null
    },
    play: (clip) => port.play(clip.channels, clip.sampleRate),
    stop: () => port.stop(),
  }
}
