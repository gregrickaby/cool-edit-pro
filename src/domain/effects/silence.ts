// Generate > Silence: zeroed frames of a set duration, as Cool Edit's Generate Silence dialog makes. It reads no audio.

export interface SilenceSettings {
  /** The Silence Time field, in seconds. */
  durationSeconds: number
}

/** Cool Edit's starting value, the SilenceDuration preference's default. */
export const silenceDefaults: SilenceSettings = { durationSeconds: 10 }

/** The number of frames a run makes: rate times duration, truncated. Nothing for a duration that isn't positive. */
export function silenceFrames(durationSeconds: number, sampleRate: number): number {
  if (!(durationSeconds > 0)) return 0
  return Math.trunc(sampleRate * durationSeconds)
}

/** One zeroed channel of the duration's length per channel. */
export function generateSilence(p: SilenceSettings, channels: number, sampleRate: number): Float32Array[] {
  const frames = silenceFrames(p.durationSeconds, sampleRate)
  return Array.from({ length: channels }, () => new Float32Array(frames))
}
