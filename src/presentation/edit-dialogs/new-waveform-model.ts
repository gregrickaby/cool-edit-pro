// New Waveform: the sample rates, the typed-rate rule and the remembered format. Pure, so it can be tested.

import type { Bits, SampleFormat } from '../../domain/audio.ts'

/** The common rates, in the order Cool Edit's help lists them. */
export const SAMPLE_RATES: readonly number[] = [11025, 22050, 32000, 44100, 48000, 96000]

/** The help gives no limits for a typed rate, so these bound what the Web Audio API and sound cards handle. */
export const MIN_RATE_HZ = 6000
export const MAX_RATE_HZ = 192000

export const DEFAULT_NEW_FORMAT: SampleFormat = { sampleRate: 48000, bits: 32, channels: 2 }

/** A typed rate as whole hertz, or null when it isn't a whole number inside the limits. */
export function parseSampleRate(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const hz = Number(t)
  return hz >= MIN_RATE_HZ && hz <= MAX_RATE_HZ ? hz : null
}

const isBits = (v: unknown): v is Bits => v === 8 || v === 16 || v === 32

/** The remembered format from its stored text. Anything bad or missing gives the default. */
export function parseStoredFormat(raw: string | null): SampleFormat {
  if (raw === null) return { ...DEFAULT_NEW_FORMAT }
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return { ...DEFAULT_NEW_FORMAT }
  }
  if (typeof v !== 'object' || v === null) return { ...DEFAULT_NEW_FORMAT }
  const o = v as Record<string, unknown>
  const hz = typeof o.sampleRate === 'number' ? parseSampleRate(String(o.sampleRate)) : null
  if (hz === null || !isBits(o.bits) || (o.channels !== 1 && o.channels !== 2)) return { ...DEFAULT_NEW_FORMAT }
  return { sampleRate: hz, bits: o.bits, channels: o.channels }
}

/** Where File > New keeps the last format it created, for the next New and the first file. */
export const FORMAT_KEY = 'cool-edit-new-format'

/** The text to store for a format. */
export function serializeFormat(f: SampleFormat): string {
  return JSON.stringify({ sampleRate: f.sampleRate, bits: f.bits, channels: f.channels })
}
