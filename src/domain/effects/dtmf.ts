// Generate > DTMF Signals in Cool Edit's units: each key is two sines on the 16-bit scale, divided by 32768 at the end.

/** DTMF and MF (CCITT R1) use their standard pairs; Custom builds the DTMF keypad from the eight custom tones. */
export type DtmfSignals = 'dtmf' | 'mf' | 'custom'

export interface DtmfSettings {
  /** The keys to dial. Characters that aren't keys or the pause character are skipped. */
  dialString: string
  toneSeconds: number
  /** Silence between two keys, and once more after the last one. */
  breakSeconds: number
  pauseSeconds: number
  pauseCharacter: string
  signals: DtmfSignals
  /** 1 is 100 %, where each tone peaks at half of full scale. */
  amplitude: number
  /** Custom low tones for the keypad rows 1 2 3, 4 5 6, 7 8 9, * 0 #. */
  lowHz: number[]
  /** Custom high tones for the keypad columns 1 4 7 *, 2 5 8 0, 3 6 9 #, a b c d. */
  highHz: number[]
  /** Above 0 the low tone drops by this many dB, below 0 the high tone does. */
  twistDb: number
}

export const dtmfDefaults: DtmfSettings = {
  dialString: '',
  toneSeconds: 0.1,
  breakSeconds: 0.04,
  pauseSeconds: 0.5,
  pauseCharacter: ',',
  signals: 'dtmf',
  amplitude: 0.5,
  lowHz: [697, 770, 852, 941],
  highHz: [1209, 1336, 1477, 1633],
  twistDb: 0,
}

/** Cool Edit's factory preset. U+008C stands for a comma inside the dial string. */
export const DTMF_FACTORY_PRESETS: readonly string[] = [
  'Syntrillium Software,3,0.5,0.08,0.4,0.15,0,1\u008c480-941-4327,44,697,770,852,941,1,1,1,1,0',
]

const SCALE = 32768
const TONE_SCALE = 16384
/** Cool Edit's 2π, cut to ten digits. */
const TWO_PI = 6.283185307
const FADE_FRAMES = 100
const FADE_STEP = 0.01
const TWIST_STEP = 0.05
const MAX_DIAL = 255
const MAX_SECONDS = 10
const MIN_TONE_SECONDS = 0.001
const MAX_AMPLITUDE = 2
const MAX_HZ = 50000
const MAX_TWIST = 100

const DTMF_KEYS = '1234567890*#abcd'
const MF_KEYS = '1234567890*#abc'
/** Each key's (row, column) on the DTMF keypad, in DTMF_KEYS order. */
const KEYPAD: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 1],
  [0, 2],
  [1, 0],
  [1, 1],
  [1, 2],
  [2, 0],
  [2, 1],
  [2, 2],
  [3, 1],
  [3, 0],
  [3, 2],
  [0, 3],
  [1, 3],
  [2, 3],
  [3, 3],
]
const DTMF_LOW = [697, 770, 852, 941]
const DTMF_HIGH = [1209, 1336, 1477, 1633]
/** MF pairs in MF_KEYS order. */
const MF_PAIRS: readonly (readonly [number, number])[] = [
  [700, 900],
  [700, 1100],
  [900, 1100],
  [700, 1300],
  [900, 1300],
  [1100, 1300],
  [700, 1500],
  [900, 1500],
  [1100, 1500],
  [1300, 1500],
  [1100, 1700],
  [1500, 1700],
  [900, 1700],
  [1300, 1700],
  [700, 1700],
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const clampHz = (v: number) => Math.trunc(clamp(v, 0, MAX_HZ))
/** Cool Edit keeps each custom tone in 16 bits, so tones above 32767 Hz wrap to negative. */
const asInt16 = (v: number) => (v << 16) >> 16

const clampTones = (list: number[], fallback: number[]) => fallback.map((f, k) => clampHz(list[k] ?? f))

/** The settings held to the dialog's limits. Custom tones are whole Hz, as the dialog stores them. */
export function clampDtmf(p: DtmfSettings): DtmfSettings {
  return {
    ...p,
    dialString: p.dialString.slice(0, MAX_DIAL),
    toneSeconds: clamp(p.toneSeconds, MIN_TONE_SECONDS, MAX_SECONDS),
    breakSeconds: clamp(p.breakSeconds, 0, MAX_SECONDS),
    pauseSeconds: clamp(p.pauseSeconds, MIN_TONE_SECONDS, MAX_SECONDS),
    pauseCharacter: p.pauseCharacter.slice(0, 1) || dtmfDefaults.pauseCharacter,
    amplitude: clamp(p.amplitude, 0, MAX_AMPLITUDE),
    lowHz: clampTones(p.lowHz, DTMF_LOW),
    highHz: clampTones(p.highHz, DTMF_HIGH),
    twistDb: clamp(p.twistDb, -MAX_TWIST, MAX_TWIST),
  }
}

/** The low and high tone of a key, or undefined when the character isn't a key of these signals. */
function keyPair(p: DtmfSettings, key: string): readonly [number, number] | undefined {
  if (p.signals === 'mf') {
    const k = MF_KEYS.indexOf(key)
    return k < 0 ? undefined : MF_PAIRS[k]
  }
  const k = DTMF_KEYS.indexOf(key)
  const cell = KEYPAD[k]
  if (k < 0 || !cell) return undefined
  const [low, high] = p.signals === 'custom' ? [p.lowHz, p.highHz] : [DTMF_LOW, DTMF_HIGH]
  return [asInt16(low[cell[0]] ?? 0), asInt16(high[cell[1]] ?? 0)]
}

const framesOf = (seconds: number, sampleRate: number) => Math.max(0, Math.trunc(sampleRate * seconds))

type Part = { kind: 'silence'; frames: number } | { kind: 'tone'; frames: number; low: number; high: number }

/** The run as silences and tones: a break between keys and after the last, a pause for each pause character. */
function parts(p: DtmfSettings, sampleRate: number): Part[] {
  const out: Part[] = []
  let first = true
  for (const ch of p.dialString) {
    if (ch === p.pauseCharacter) {
      out.push({ kind: 'silence', frames: framesOf(p.pauseSeconds, sampleRate) })
      continue
    }
    const pair = keyPair(p, ch)
    if (!pair) continue
    if (!first) out.push({ kind: 'silence', frames: framesOf(p.breakSeconds, sampleRate) })
    first = false
    out.push({ kind: 'tone', frames: framesOf(p.toneSeconds, sampleRate), low: pair[0], high: pair[1] })
  }
  out.push({ kind: 'silence', frames: framesOf(p.breakSeconds, sampleRate) })
  return out
}

/** The number of frames a run makes, which is what Cool Edit reports back. */
export function dtmfFrames(p: DtmfSettings, sampleRate: number): number {
  return parts(clampDtmf(p), sampleRate).reduce((n, part) => n + part.frames, 0)
}

/**
 * Writes one key's tone into `out` from `start`, in place: the two sines with their twist gains, faded in and out
 * over the first and last 100 frames.
 */
function writeTone(
  out: Float32Array,
  start: number,
  frames: number,
  incLow: number,
  incHigh: number,
  gainLow: number,
  gainHigh: number,
): void {
  let phaseLow = 0
  let phaseHigh = 0
  for (let i = 0; i < frames; i++) {
    let v = (Math.sin(phaseHigh) * gainHigh + Math.sin(phaseLow) * gainLow) * TONE_SCALE
    const left = frames - i
    if (left < FADE_FRAMES) v = left * v * FADE_STEP
    if (i < FADE_FRAMES) v = i * v * FADE_STEP
    out[start + i] = Math.fround(v) / SCALE
    phaseLow += incLow
    phaseHigh += incHigh
  }
}

/** Makes the dialed signal from the settings held to the dialog's limits. Every channel gets the same samples. */
export function generateDtmf(settings: DtmfSettings, channels: 1 | 2, sampleRate: number): Float32Array[] {
  const p = clampDtmf(settings)
  let gainLow = 1
  let gainHigh = 1
  if (p.twistDb < 0) gainHigh = 10 ** (p.twistDb * TWIST_STEP)
  else if (p.twistDb > 0) gainLow = 10 ** (p.twistDb * -TWIST_STEP)
  gainLow *= p.amplitude
  gainHigh *= p.amplitude
  const list = parts(p, sampleRate)
  const out = new Float32Array(list.reduce((n, part) => n + part.frames, 0))
  let at = 0
  for (const part of list) {
    if (part.kind === 'tone') {
      const incLow = (part.low * TWO_PI) / sampleRate
      const incHigh = (part.high * TWO_PI) / sampleRate
      writeTone(out, at, part.frames, incLow, incHigh, gainLow, gainHigh)
    }
    at += part.frames
  }
  return Array.from({ length: channels }, (_, c) => (c === 0 ? out : out.slice()))
}

const SIGNALS: readonly DtmfSignals[] = ['dtmf', 'mf', 'custom']
const PRESET_FIELDS = 18
const PRESET_COMMA = '\u008c'

function presetNumber(token: string | undefined, what: string): number {
  const text = token?.trim() ?? ''
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad DTMF Signals preset: ${what} is not a number.`)
  return v
}

/** Reads a Cool Edit DTMF Signals preset string: name, version, then the settings block's fields in order. */
export function parseDtmfPreset(text: string): { name: string; params: DtmfSettings } {
  const tokens = text.split(',')
  const name = tokens[0]?.trim() ?? ''
  if (!name || tokens.length !== PRESET_FIELDS) {
    throw new Error('Bad DTMF Signals preset: not a Cool Edit preset string.')
  }
  presetNumber(tokens[1], 'the version')
  const signals = SIGNALS[presetNumber(tokens[6], 'the signal type')]
  if (!signals) throw new Error('Bad DTMF Signals preset: unknown signal type.')
  const pauseCode = presetNumber(tokens[8], 'the pause character')
  if (!Number.isInteger(pauseCode) || pauseCode < 1 || pauseCode > 255) {
    throw new Error('Bad DTMF Signals preset: the pause character is out of range.')
  }
  const tones = tokens.slice(9, 17).map((t, k) => presetNumber(t, `custom tone ${k + 1}`))
  return {
    name,
    params: clampDtmf({
      amplitude: presetNumber(tokens[2], 'the amplitude'),
      breakSeconds: presetNumber(tokens[3], 'the break time'),
      pauseSeconds: presetNumber(tokens[4], 'the pause time'),
      toneSeconds: presetNumber(tokens[5], 'the tone time'),
      signals,
      dialString: (tokens[7] ?? '').split(PRESET_COMMA).join(','),
      pauseCharacter: String.fromCharCode(pauseCode),
      lowHz: tones.slice(0, 4),
      highHz: tones.slice(4),
      twistDb: presetNumber(tokens[17], 'the twist'),
    }),
  }
}
