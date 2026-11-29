import type { Channels } from '../audio.ts'

/** One of the six tones in the Tones to Notch box. */
export interface NotchFilterTone {
  enabled: boolean
  frequencyHz: number
  /** dB cut at the tone. A negative value boosts it. */
  attenuationDb: number
}

/** The Notch Width choices: each step runs the whole set of notches once more, splitting the cut between the runs. */
export const NOTCH_FILTER_WIDTHS = ['narrow', 'veryNarrow', 'superNarrow'] as const
export type NotchFilterWidth = (typeof NOTCH_FILTER_WIDTHS)[number]

/** Settings of the Notch Filter: up to six tones and the two sets of DTMF tones, each notched by a peaking filter. */
export interface NotchFilterSettings {
  tones: NotchFilterTone[]
  /** Uses `fixedAttenuationDb` for every notch, DTMF ones included. */
  fixAttenuation: boolean
  fixedAttenuationDb: number
  /** 697, 770, 852 and 941 Hz. */
  dtmfLower: boolean
  dtmfLowerAttenuationDb: number
  /** 1209, 1336, 1477 and 1633 Hz. */
  dtmfUpper: boolean
  dtmfUpperAttenuationDb: number
  width: NotchFilterWidth
}

const NOTCH_FILTER_DTMF_LOWER_HZ: readonly number[] = [697, 770, 852, 941]
const NOTCH_FILTER_DTMF_UPPER_HZ: readonly number[] = [1209, 1336, 1477, 1633]

/** Cool Edit's dialog defaults: 60 Hz and its harmonics, Very Narrow. */
export const notchFilterDefaults: NotchFilterSettings = {
  tones: [
    { enabled: true, frequencyHz: 60, attenuationDb: 25 },
    { enabled: true, frequencyHz: 180, attenuationDb: 18 },
    { enabled: true, frequencyHz: 300, attenuationDb: 12 },
    { enabled: true, frequencyHz: 420, attenuationDb: 8 },
    { enabled: true, frequencyHz: 540, attenuationDb: 3 },
    { enabled: true, frequencyHz: 660, attenuationDb: 2 },
  ],
  fixAttenuation: false,
  fixedAttenuationDb: 30,
  dtmfLower: false,
  dtmfLowerAttenuationDb: 30,
  dtmfUpper: false,
  dtmfUpperAttenuationDb: 30,
  width: 'veryNarrow',
}

/** Tones at or under this frequency are skipped. DTMF tones are always kept. */
const MIN_TONE_HZ = 2
/** Each notch's bandwidth is its frequency over this. */
const BANDWIDTH_DIVISOR = 720
const TWO_PI = 6.283185307179586

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/**
 * A peaking filter with `gainDb` at `hz` (negative cuts), its bandwidth measured at the gain's edge level: half the
 * gain within ±6 dB, else 3 dB less than the gain.
 */
function peaking(hz: number, gainDb: number, sampleRate: number): Biquad {
  const edgeDb = gainDb > 6 ? gainDb - 3 : gainDb > -6 ? gainDb * 0.5 : gainDb + 3
  const bandwidth = Math.min(hz * (1 / BANDWIDTH_DIVISOR), sampleRate * 0.5)
  const gain = 10 ** (gainDb * 0.05)
  const edge = 10 ** (edgeDb * 0.05)
  const edge2 = edge * edge
  const k = Math.tan(((bandwidth * TWO_PI) / sampleRate) * 0.5) * Math.sqrt((edge2 - 1) / (gain * gain - edge2))
  const norm = k + 1
  const c = Math.cos((hz * TWO_PI) / sampleRate)
  const kg = k * gain
  return { b0: (kg + 1) / norm, b1: (c / norm) * -2, b2: (1 - kg) / norm, a1: (c / norm) * -2, a2: (1 - k) / norm }
}

/** The filters in Cool Edit's order: per pass, the lower DTMF tones, the upper ones, then tones 1 to 6. */
function notches(p: NotchFilterSettings, sampleRate: number): Biquad[] {
  const passes = NOTCH_FILTER_WIDTHS.indexOf(p.width) + 1
  const out: Biquad[] = []
  const add = (hz: number, db: number) => {
    const gainDb = -((p.fixAttenuation ? p.fixedAttenuationDb : db) / passes)
    if (gainDb !== 0) out.push(peaking(hz, gainDb, sampleRate))
  }
  for (let pass = 0; pass < passes; pass++) {
    if (p.dtmfLower) for (const hz of NOTCH_FILTER_DTMF_LOWER_HZ) add(hz, p.dtmfLowerAttenuationDb)
    if (p.dtmfUpper) for (const hz of NOTCH_FILTER_DTMF_UPPER_HZ) add(hz, p.dtmfUpperAttenuationDb)
    for (const t of p.tones) if (t.enabled && t.frequencyHz > MIN_TONE_HZ) add(t.frequencyHz, t.attenuationDb)
  }
  return out
}

// Cool Edit sums each filter's three products in an order that depends on the channel, and the order changes the
// rounding: mono, a stereo file's left channel, then its right channel.
type Sum = (f: Biquad, w: number, w1: number, w2: number) => number
const SUM_MONO: Sum = (f, w, w1, w2) => w * f.b0 + f.b1 * w1 + f.b2 * w2
const SUM_LEFT: Sum = (f, w, w1, w2) => f.b1 * w1 + f.b2 * w2 + w * f.b0
const SUM_RIGHT: Sum = (f, w, w1, w2) => w * f.b0 + f.b2 * w2 + f.b1 * w1

/**
 * The Notch Filter on a selection, in place. Each channel runs through a chain of peaking filters (direct form II),
 * one per tone per pass, in double precision. A 0 dB notch is left out.
 */
export function applyNotchFilter(data: Channels, p: NotchFilterSettings, sampleRate: number): Channels {
  const chain = notches(p, sampleRate)
  data.forEach((ch, c) => {
    const sum = data.length === 1 ? SUM_MONO : c === 0 ? SUM_LEFT : SUM_RIGHT
    const w1 = new Float64Array(chain.length)
    const w2 = new Float64Array(chain.length)
    for (let i = 0; i < ch.length; i++) {
      let x = ch[i]
      for (let k = 0; k < chain.length; k++) {
        const f = chain[k]
        const w = x - w1[k] * f.a1 - w2[k] * f.a2
        x = sum(f, w, w1[k], w2[k])
        w2[k] = w1[k]
        w1[k] = w
      }
      ch[i] = x
    }
  })
  return data
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Notch Filter presets: name, a version, the two DTMF boxes, the six frequencies, the fixed
 * attenuation, the lower and upper DTMF attenuations, the six attenuations, Fix Attenuations, the six tone boxes, then
 * the width (1 to 3).
 */
export const NOTCH_FILTER_FACTORY_PRESETS: readonly string[] = [
  'DTMF Tones Removal,3,1,1,60,180,300,420,540,660,24,30,30,25,18,12,8,3,2,1,0,0,0,0,0,0,2',
  '50Hz + Harmonics Removal,3,0,0,50,150,250,350,450,550,30,30,30,25,18,12,8,3,2,0,1,1,1,1,1,1,2',
  '50Hz + Harmonics (heavy),3,0,0,50,150,250,350,450,550,30,30,30,40,32,24,16,8,4,0,1,1,1,1,1,1,3',
  '60Hz + Harmonics Removal,3,0,0,60,180,300,420,540,660,30,30,30,25,18,12,8,3,2,0,1,1,1,1,1,1,2',
  '60Hz + Harmonics (heavy),3,0,0,60,180,300,420,540,660,30,30,30,40,32,24,16,8,4,0,1,1,1,1,1,1,3',
  'Ice Cream Truck,3,0,0,1000,1333,1500,2000,2666,3000,-25,30,30,0,18,12,8,3,2,1,1,1,1,1,1,1,3',
  'Sibilance Softener (De-Ess),3,0,0,5800,6000,6300,6500,540,660,30,30,30,30,30,30,15,3,2,0,1,1,1,1,0,0,1',
]

const FIELDS = 25

/** Reads a Cool Edit Notch Filter preset string. */
export function parseNotchFilterPreset(text: string): { name: string; params: NotchFilterSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 2 + FIELDS) {
    throw new Error('Bad Notch Filter preset: not a Cool Edit preset string.')
  }
  const v = tokens.slice(1).map((t, k) => {
    const s = t.trim()
    const n = Number(s)
    if (s === '' || !Number.isFinite(n)) throw new Error(`Bad Notch Filter preset: field ${k + 1} must be a number.`)
    return n
  })
  const f = v.slice(1)
  const width = NOTCH_FILTER_WIDTHS[f[24] - 1]
  if (width === undefined) throw new Error('Bad Notch Filter preset: the width must be 1, 2 or 3.')
  return {
    name,
    params: {
      tones: Array.from({ length: 6 }, (_, k) => ({
        enabled: f[18 + k] !== 0,
        frequencyHz: f[2 + k],
        attenuationDb: f[11 + k],
      })),
      fixAttenuation: f[17] !== 0,
      fixedAttenuationDb: f[8],
      dtmfLower: f[0] !== 0,
      dtmfLowerAttenuationDb: f[9],
      dtmfUpper: f[1] !== 0,
      dtmfUpperAttenuationDb: f[10],
      width,
    },
  }
}
