import type { Channels } from '../audio.ts'

/** One of the five peaking bands. */
export interface ParametricEqualizerBand {
  enabled: boolean
  frequencyHz: number
  /** The band's Q with Constant Q, else its bandwidth in Hz. */
  width: number
  /** Boost at the center frequency; negative cuts. */
  gainDb: number
}

/** Settings of the Parametric Equalizer: a low and a high shelf, five peaking bands and a master gain. */
export interface ParametricEqualizerSettings {
  /** Reads each band's `width` as a Q (Constant Q), else as a width in Hz (Constant Width). */
  constantQ: boolean
  lowShelfHz: number
  lowShelfDb: number
  highShelfHz: number
  highShelfDb: number
  bands: ParametricEqualizerBand[]
  /** Applied to the input, before the filters. */
  masterGainDb: number
}

/** Cool Edit's dialog defaults: flat, Constant Q, every band off. */
export const parametricEqualizerDefaults: ParametricEqualizerSettings = {
  constantQ: true,
  lowShelfHz: 40,
  lowShelfDb: 0,
  highShelfHz: 18000,
  highShelfDb: 0,
  bands: [50, 200, 800, 3200, 12800].map((frequencyHz) => ({ enabled: false, frequencyHz, width: 2, gainDb: 0 })),
  masterGainDb: 0,
}

/** A smaller band width (or Q) is raised to this. */
const MIN_WIDTH = 0.0001
/** Band centers are held under this fraction of the sample rate. */
const MAX_CENTER = 0.4999
const TWO_PI = 6.283185307179586

/** dB to a linear gain, as `10^(dB / 20)`. */
const linear = (db: number) => 10 ** (db * 0.05)

/** The level at which a filter's width is measured: half the gain within ±6 dB, else 3 dB inside the gain. */
const edgeDb = (db: number) => (db > 6 ? db - 3 : db > -6 ? db * 0.5 : db + 3)

/** The width factor of a filter with `gain` and edge level `edge`, both linear. */
function spread(gain: number, edge: number): number {
  const e2 = edge * edge
  return Math.sqrt((e2 - 1) / (gain * gain - e2))
}

/** A first-order shelf in direct form II: `v = x - fb * v1`, `y = b0 * v + b1 * v1`. */
interface Shelf {
  b0: number
  b1: number
  fb: number
}

const FLAT_SHELF: Shelf = { b0: 1, b1: 0, fb: 0 }

function lowShelf(hz: number, db: number, sampleRate: number): Shelf {
  if (db === 0) return FLAT_SHELF
  const g = linear(db)
  const k = Math.tan(((hz * TWO_PI) / sampleRate) * 0.5) * spread(g, linear(edgeDb(db)))
  const n = k + 1
  const kg = k * g
  return { b0: (kg + 1) / n, b1: -((1 - kg) / n), fb: -((1 - k) / n) }
}

function highShelf(hz: number, db: number, sampleRate: number): Shelf {
  if (db === 0 || sampleRate * 0.5 <= hz) return FLAT_SHELF
  const g = linear(db)
  const k = spread(g, linear(edgeDb(db))) / Math.tan(((hz * TWO_PI) / sampleRate) * 0.5)
  const n = k + 1
  const kg = k * g
  return { b0: (kg + 1) / n, b1: (1 - kg) / n, fb: (1 - k) / n }
}

interface Peak {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** The enabled bands as peaking filters. A band at 0 dB or above Nyquist is left out. */
function peaks(p: ParametricEqualizerSettings, sampleRate: number): Peak[] {
  const nyquist = sampleRate * 0.5
  const out: Peak[] = []
  for (const b of p.bands) {
    if (!b.enabled || b.gainDb === 0 || nyquist < b.frequencyHz) continue
    const center = Math.min(b.frequencyHz, sampleRate * MAX_CENTER)
    const width = b.width < MIN_WIDTH ? MIN_WIDTH : b.width
    const bandwidth = Math.min(p.constantQ ? b.frequencyHz / width : width, nyquist)
    const g = linear(b.gainDb)
    const k = Math.tan(((bandwidth * TWO_PI) / sampleRate) * 0.5) * spread(g, linear(edgeDb(b.gainDb)))
    const n = k + 1
    const kg = k * g
    const c = Math.cos((center * TWO_PI) / sampleRate)
    out.push({ b0: (kg + 1) / n, b1: (c / n) * -2, b2: (1 - kg) / n, a1: (c / n) * -2, a2: (1 - k) / n })
  }
  return out
}

/**
 * The Parametric Equalizer on a selection, in place. Each sample is scaled by the master gain, then runs through the
 * low shelf, the high shelf and the enabled bands in order, in double precision.
 */
export function applyParametricEqualizer(data: Channels, p: ParametricEqualizerSettings, sampleRate: number): Channels {
  const master = linear(p.masterGainDb)
  const lo = lowShelf(p.lowShelfHz, p.lowShelfDb, sampleRate)
  const hi = highShelf(p.highShelfHz, p.highShelfDb, sampleRate)
  const chain = peaks(p, sampleRate)
  for (const ch of data) {
    let lo1 = 0
    let hi1 = 0
    const u1 = new Float64Array(chain.length)
    const u2 = new Float64Array(chain.length)
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i] * master - lo.fb * lo1
      let y = lo.b1 * lo1 + lo.b0 * v
      lo1 = v
      const w = y - hi.fb * hi1
      y = hi.b1 * hi1 + hi.b0 * w
      hi1 = w
      for (let k = 0; k < chain.length; k++) {
        const f = chain[k]
        const u = y - f.a1 * u1[k] - f.a2 * u2[k]
        y = f.b2 * u2[k] + f.b1 * u1[k] + f.b0 * u
        u2[k] = u1[k]
        u1[k] = u
      }
      ch[i] = y
    }
  }
  return data
}

/** The magnitude in dB at `hz` of `num` over `den`, both polynomials in z^-1. */
function sectionDb(num: readonly number[], den: readonly number[], hz: number, sampleRate: number): number {
  const w = (hz * TWO_PI) / sampleRate
  const at = (c: readonly number[]) => {
    let re = 0
    let im = 0
    c.forEach((v, k) => {
      re += v * Math.cos(k * w)
      im -= v * Math.sin(k * w)
    })
    return re * re + im * im
  }
  return 10 * Math.log10(at(num) / at(den))
}

/** The equalizer's gain in dB at `hz`: the master gain, both shelves and the enabled bands. */
export function parametricEqualizerResponseDb(p: ParametricEqualizerSettings, hz: number, sampleRate: number): number {
  const lo = lowShelf(p.lowShelfHz, p.lowShelfDb, sampleRate)
  const hi = highShelf(p.highShelfHz, p.highShelfDb, sampleRate)
  let db = p.masterGainDb
  for (const s of [lo, hi]) db += sectionDb([s.b0, s.b1], [1, s.fb], hz, sampleRate)
  for (const f of peaks(p, sampleRate)) db += sectionDb([f.b0, f.b1, f.b2], [1, f.a1, f.a2], hz, sampleRate)
  return db
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Parametric Equalizer presets: name, a version, Constant Q, the low shelf's Hz and dB, the high
 * shelf's Hz and dB, the five band boxes, the five centers in Hz, the five widths, the five gains in dB, then the master
 * gain in dB.
 */
export const PARAMETRIC_EQUALIZER_FACTORY_PRESETS: readonly string[] = [
  'Hum and Hiss Removal,3,0,500,0,16000,-8,1,0,0,0,0,60,10000,880,1760,3520,1,1000,220,440,880,-20,-27.6,0,0,0,0',
  'Old Time Radio,3,1,21.657,-4.6,3354.9,-6.9,1,1,1,1,0,623.07,83.674,1663.7,192.45,3520,4,4,4,4,4,11.6,-18.8,17.7,11,0,-3',
  'Highs Softener,3,1,500,3,16000,-1,1,1,1,0,0,1000,9000,6500,1760,3520,1,1.8,1.3,4,4,-8,-8,-4,0,0,0',
  '250Hz Cut with Low End Shelf,3,0,10,-16,7000,0,1,0,0,0,0,250,440,880,1760,3520,50,110,220,440,880,-20,0,0,0,0,0',
  'High Boost with 16k notch,3,0,1,0,16000,0,1,1,1,0,0,50.106,3090.4,16000,1760,3520,200,1000,300,440,880,-18.8,3.9,-48,0,0,8',
  'Added Dimension,3,0,10,-20,18000,-6,1,1,1,0,0,50.106,148.93,1260.7,1760,3520,200,5000,300,440,880,0,3.9,4,0,0,-5',
  'Mackie Mid (Boost),3,1,40,0,18000,0,0,1,0,0,0,80,2500,12000,15000,17000,0.16,0.5,1.2,4,4,0,5,0,0,0,0',
  'Mackie Mid (Cut),3,1,40,0,18000,0,0,1,0,0,0,80,2500,12000,15000,17000,0.16,0.5,1.2,4,4,0,-5,0,0,0,0',
  'Reset to Zero (Flat),3,1,40,0,18000,0,0,0,0,0,0,50,200,800,3200,12800,2,2,2,2,2,0,0,0,0,0,0',
  'Mackie Low (Boost),3,1,40,0,18000,0,1,0,0,0,0,80,2500,12000,15000,17000,0.16,0.5,1.2,4,4,6,0,0,0,0,0',
  'Mackie Low (Cut),3,1,40,0,18000,0,1,0,0,0,0,80,2500,12000,15000,17000,0.16,0.5,1.2,4,4,-6,0,0,0,0,0',
  'Mackie High (Boost),3,1,40,0,18000,0,0,0,1,0,0,80,2500,12000,15000,17000,0.16,0.5,1.2,4,4,0,0,6,0,0,0',
  'Mackie High (Cut),3,1,40,0,18000,0,0,0,1,0,0,80,2500,12000,15000,17000,0.16,0.5,1.2,4,4,0,0,-6,0,0,0',
  'Loudness,3,0,121.3,6,8768.8,6,1,1,1,0,0,0,0,0,1760,3520,1000,1000,1000,440,880,0,0,0,0,0,0',
  'Remove 60Hz plus odd Harmonics,3,1,2.522,0,7000,0,1,1,1,1,0,60,300,420,540,7040,200,200,200,200,4,-10,-10,-10,-10,0,0',
  "Resonating A's,3,0,10.095,0,7000,0,1,1,1,1,1,110,220,440,880,1760,0.5,0.5,0.5,0.5,0.5,65,65,65,65,65,-65",
  'R&BGroove,3,1,40,0,12510,6,1,1,0,1,0,56.032,300,800,3779.8,12800,2,1,2,0.5,2,2.6,-5.8,0,2.2,0,0',
  'Absolute Zero,3,1,40,0,18000,0,0,0,0,0,0,50,200,800,3200,12800,2,2,2,2,2,0,0,0,0,0,0',
]

const FIELDS = 26

/** Reads a Cool Edit Parametric Equalizer preset string. */
export function parseParametricEqualizerPreset(text: string): { name: string; params: ParametricEqualizerSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 2 + FIELDS) {
    throw new Error('Bad Parametric Equalizer preset: not a Cool Edit preset string.')
  }
  const v = tokens.slice(1).map((t, k) => {
    const s = t.trim()
    const n = Number(s)
    if (s === '' || !Number.isFinite(n)) {
      throw new Error(`Bad Parametric Equalizer preset: field ${k + 1} must be a number.`)
    }
    return n
  })
  const f = v.slice(1)
  return {
    name,
    params: {
      constantQ: f[0] !== 0,
      lowShelfHz: f[1],
      lowShelfDb: f[2],
      highShelfHz: f[3],
      highShelfDb: f[4],
      bands: Array.from({ length: 5 }, (_, k) => ({
        enabled: f[5 + k] !== 0,
        frequencyHz: f[10 + k],
        width: f[15 + k],
        gainDb: f[20 + k],
      })),
      masterGainDb: f[25],
    },
  }
}
