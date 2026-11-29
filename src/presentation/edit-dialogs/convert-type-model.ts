// Convert Sample Type: the form state, which fields apply, and the mapping to conversion options. Pure, so it can be tested.

import type { Bits, SampleFormat } from '../../domain/audio.ts'
import {
  DEFAULT_DITHER,
  NOISE_SHAPINGS,
  type ConvertOptions,
  type DitherPdf,
  type NoiseShaping,
} from '../../domain/convert.ts'
import { DEFAULT_QUALITY, MAX_QUALITY, MIN_QUALITY } from '../../domain/resample.ts'
import { MAX_RATE_HZ, MIN_RATE_HZ, parseSampleRate } from './new-waveform-model.ts'

/** What the dialog's controls hold, as typed. */
export interface ConvertForm {
  rate: string
  /** The Quality slider. */
  quality: number
  prePost: boolean
  channels: 1 | 2
  /** Percent. */
  leftMix: string
  rightMix: string
  bits: Bits
  ditherOn: boolean
  depth: string
  pdf: DitherPdf
  shaping: NoiseShaping
}

export interface PdfChoice {
  id: DitherPdf
  label: string
}

export const DITHER_PDFS: readonly PdfChoice[] = [
  { id: 'rectangular', label: 'Rectangular' },
  { id: 'triangular', label: 'Triangular' },
  { id: 'gaussian', label: 'Gaussian' },
  { id: 'shaped-triangular', label: 'Shaped Triangular' },
  { id: 'shaped-gaussian', label: 'Shaped Gaussian' },
]

const SHAPING_LABELS: Record<NoiseShaping, string> = {
  none: 'No Noise Shaping',
  A: 'Noise Shaping A',
  B: 'Noise Shaping B',
  C1: 'Noise Shaping C1',
  C2: 'Noise Shaping C2',
  C3: 'Noise Shaping C3',
  D: 'Noise Shaping D',
  E: 'Noise Shaping E',
  E2: 'Noise Shaping E2',
  '44.1kHz': 'Noise Shaping (44.1KHz)',
  '48kHz': 'Noise Shaping (48KHz)',
  '96kHz': 'Noise Shaping (96KHz)',
}

/** The Noise Shaping list, in Cool Edit's order. */
export const SHAPING_CHOICES: readonly { id: NoiseShaping; label: string }[] = NOISE_SHAPINGS.map((id) => ({
  id,
  label: SHAPING_LABELS[id],
}))

/** The mix pair, in percent, that fits the direction. Equal counts have no mix, so they show the mono to stereo pair. */
export function mixDefaults(from: 1 | 2, to: 1 | 2): { leftMix: string; rightMix: string } {
  return from === 2 && to === 1 ? { leftMix: '50', rightMix: '50' } : { leftMix: '100', rightMix: '100' }
}

export function defaultForm(format: SampleFormat): ConvertForm {
  return {
    rate: String(format.sampleRate),
    quality: DEFAULT_QUALITY,
    prePost: true,
    channels: format.channels,
    ...mixDefaults(format.channels, format.channels),
    bits: format.bits,
    ditherOn: DEFAULT_DITHER.enabled,
    depth: String(DEFAULT_DITHER.depth),
    pdf: DEFAULT_DITHER.pdf,
    shaping: 'none',
  }
}

export interface FieldStates {
  /** The Quality slider and the Pre/Post Filter check: only when the rate changes. */
  resample: boolean
  /** Left and Right Mix. */
  mix: boolean
  /** Enable Dithering. */
  ditherCheck: boolean
  /** Depth and the p.d.f. and shaping lists. */
  ditherDetail: boolean
}

export function fieldStates(source: SampleFormat, form: ConvertForm): FieldStates {
  const reduces = form.bits < source.bits
  const rate = parseSampleRate(form.rate)
  return {
    resample: rate !== null && rate !== source.sampleRate,
    mix: form.channels !== source.channels,
    ditherCheck: reduces,
    ditherDetail: reduces && form.ditherOn,
  }
}

export type ConvertParse = { ok: true; options: ConvertOptions; changes: boolean } | { ok: false; reason: string }

function number(text: string): number | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** Checks the form against the open file's format. Only the fields that apply are checked. `symmetric` is Settings' Use Symmetric Dithering. */
export function toOptions(source: SampleFormat, form: ConvertForm, symmetric = true): ConvertParse {
  const rate = parseSampleRate(form.rate)
  if (rate === null) return { ok: false, reason: `Enter a whole sample rate from ${MIN_RATE_HZ} to ${MAX_RATE_HZ} Hz.` }
  const states = fieldStates(source, form)
  if (
    states.resample &&
    !(Number.isInteger(form.quality) && form.quality >= MIN_QUALITY && form.quality <= MAX_QUALITY)
  )
    return { ok: false, reason: `Quality is from ${MIN_QUALITY} to ${MAX_QUALITY}.` }
  let leftMix = 1
  let rightMix = 1
  if (states.mix) {
    const l = number(form.leftMix)
    const r = number(form.rightMix)
    if (l === null || r === null) return { ok: false, reason: 'Enter the mix as a percentage.' }
    leftMix = l / 100
    rightMix = r / 100
  }
  let depth = DEFAULT_DITHER.depth
  if (states.ditherDetail) {
    const d = number(form.depth)
    if (d === null || d < 0) return { ok: false, reason: 'Enter a dither depth of 0 or more.' }
    depth = d
  }
  const options: ConvertOptions = {
    rate,
    quality: states.resample ? form.quality : DEFAULT_QUALITY,
    prePost: states.resample ? form.prePost : true,
    channels: form.channels,
    bits: form.bits,
    leftMix,
    rightMix,
    dither: { enabled: states.ditherDetail, depth, pdf: form.pdf, shaping: form.shaping, symmetric },
  }
  return {
    ok: true,
    options,
    changes: rate !== source.sampleRate || form.channels !== source.channels || form.bits !== source.bits,
  }
}

/** "48000 Hz, Stereo, 16-bit". */
export function describeFormat(f: SampleFormat): string {
  const bits = f.bits === 32 ? '32-bit float' : `${f.bits}-bit`
  return `${f.sampleRate} Hz, ${f.channels === 1 ? 'Mono' : 'Stereo'}, ${bits}`
}

/** A typed resolution when it's one the file formats hold (8, 16 or 32 bits), otherwise null. */
export function parseBits(text: string): Bits | null {
  const t = text.trim()
  return t === '8' || t === '16' || t === '32' ? (Number(t) as Bits) : null
}
