import type { Channels } from '../audio.ts'

/**
 * Cool Edit's Sweeping Phaser, in the units its settings block holds. A filter's frequency sweeps between
 * `centerHz / (depth + 1)` and `centerHz * (depth + 1)` (capped at Nyquist), `rateHz` times a second, on a sine or a
 * triangle. With `lowPass` off it's a peaking filter of `sweepGainDb` and Q `resonanceQ`; with it on, a two-pole
 * low-pass whose damping comes from the Q. `sweep` maps the shape onto that range linearly, on a log scale, or on a
 * log scale in third-octave steps. The right channel runs `stereoPhaseDegrees` ahead. `stepping` and `steppingHz` are
 * kept for the dialog; they don't change the sound.
 */
export interface SweepingPhaserSettings {
  sweepGainDb: number
  resonanceQ: number
  centerHz: number
  depth: number
  rateHz: number
  masterGainDb: number
  sinusoidal: boolean
  sweep: 'log' | 'linear' | 'steppedLog'
  lowPass: boolean
  stepping: boolean
  steppingHz: number
  stereoPhaseDegrees: number
}

export const sweepingPhaserDefaults: SweepingPhaserSettings = {
  sweepGainDb: 12,
  resonanceQ: 1.5,
  centerHz: 1000,
  depth: 9,
  rateHz: 0.15,
  masterGainDb: -4,
  sinusoidal: true,
  sweep: 'log',
  lowPass: false,
  stepping: false,
  steppingHz: 12,
  stereoPhaseDegrees: 10,
}

type Coeffs = [number, number, number, number, number]

interface Lane {
  data: Float32Array
  offset: number
  cur: Coeffs
  inc: Coeffs
  end: number
  // Filter memory: a peaking filter keeps v1, v2; the low-pass keeps x1, x2, y1, y2.
  m1: number
  m2: number
  m3: number
  m4: number
}

/** Applies the effect in place. Mono and stereo only; other layouts and empty audio are left alone. */
export function applySweepingPhaser(data: Channels, p: SweepingPhaserSettings, sampleRate: number): void {
  const frames = data[0]?.length ?? 0
  if (frames === 0 || data.length > 2) return
  const sr = Math.trunc(sampleRate)
  const twoPi = Math.PI * 2
  const step = p.sinusoidal ? (p.rateHz * twoPi) / sr : (p.rateHz + p.rateHz) / sr
  const offset = p.sinusoidal ? p.stereoPhaseDegrees * (Math.PI / 180) : p.stereoPhaseDegrees * (1 / 180)
  const span = p.rateHz === 0 ? 500 : Math.max(1, Math.trunc((sr * 0.001) / p.rateHz))
  const low = p.centerHz / (p.depth + 1)
  const high = Math.min((p.depth + 1) * p.centerHz, sr * 0.5)
  let master = Math.pow(10, p.masterGainDb * 0.05)
  if (p.lowPass) master *= Math.pow(10, p.sweepGainDb * 0.05)
  const logRatio = Math.log(low / high)
  const steps = (3 * Math.log(high / low)) / Math.LN2
  const order = Math.min(10, Math.max(2, Math.trunc(p.resonanceQ * 0.68)))
  const g = p.sweepGainDb
  const gb = g > 6 ? g - 3 : g > -6 ? g * 0.5 : g + 3
  const q = p.resonanceQ < 1e-4 ? 1e-4 : p.resonanceQ
  const k = Math.pow(10, g * 0.05)
  const b = Math.pow(10, gb * 0.05)
  // A peaking filter of 0 dB leaves the audio as it is, master gain and all.
  if (!p.lowPass && g === 0) return

  const shape = (x: number) => {
    if (p.sinusoidal) return (Math.sin(x) + 1) * 0.5
    const m = x % 2
    return m > 1 ? 2 - m : m
  }
  const freq = (x: number) => {
    const s = shape(x)
    if (p.sweep === 'linear') return (high - low) * s + low
    if (p.sweep === 'log') return low * Math.exp(-s * logRatio)
    return low * Math.exp(-(Math.trunc(s * steps) / steps) * logRatio)
  }
  const peaking = (f: number): Coeffs => {
    let bw = f / q
    if (bw + f > sr / 2) bw = sr / 2 - f
    const beta = Math.tan(((bw * twoPi) / sr) * 0.5) * Math.sqrt((b * b - 1) / (k * k - b * b))
    const d = 1 + beta
    const c = (-2 * Math.cos((f * twoPi) / sr)) / d
    return [(1 + beta * k) / d, c, (1 - beta * k) / d, c, (1 - beta) / d]
  }
  const damping = -2 * Math.cos(((order + 1) * Math.PI) / (2 * order))
  const lowPassCoeffs = (f: number): Coeffs => {
    let fc = f / sr
    if (fc > 0.49) fc = 0.49
    const t = Math.tan(Math.PI * fc)
    const ct = damping / t
    const tt = 1 / (t * t)
    const a0 = 1 + ct + tt
    return [1 / a0, 2 / a0, 1 / a0, (2 - 2 * tt) / a0, (1 - ct + tt) / a0]
  }
  const coeffs = p.lowPass ? lowPassCoeffs : peaking

  const lanes: Lane[] = data.map((ch, i) => ({
    data: ch,
    offset: i === 0 ? 0 : offset,
    cur: [0, 0, 0, 0, 0],
    inc: [0, 0, 0, 0, 0],
    end: 0,
    m1: 0,
    m2: 0,
    m3: 0,
    m4: 0,
  }))
  let x = 0
  let counter = 0
  for (let i = 0; i < frames; i++) {
    x += step
    counter--
    const first = counter === -1
    const retarget = counter <= 0
    if (retarget) counter = span
    for (const lane of lanes) {
      if (first) lane.cur = coeffs(freq(x + lane.offset))
      if (retarget) {
        lane.end = freq(x + span * step + lane.offset)
        const target = coeffs(lane.end)
        for (let j = 0; j < 5; j++) lane.inc[j] = (target[j] - lane.cur[j]) / span
      }
    }
    // When both channels of a peaking filter head for the same frequency, the right one takes the left one's ramp.
    if (!p.lowPass && lanes.length === 2 && lanes[0].end === lanes[1].end) {
      lanes[1].cur = lanes[0].cur.slice() as Coeffs
      lanes[1].inc = lanes[0].inc.slice() as Coeffs
    }
    // A peaking filter steps its coefficients before the sample, the low-pass after it.
    if (!p.lowPass) for (const lane of lanes) advance(lane)
    for (const lane of lanes) {
      const c = lane.cur
      const input = lane.data[i] * master
      if (p.lowPass) {
        const y = c[0] * input + c[1] * lane.m1 + c[2] * lane.m2 - c[3] * lane.m3 - c[4] * lane.m4
        lane.m2 = lane.m1
        lane.m1 = input
        lane.m4 = lane.m3
        lane.m3 = y
        lane.data[i] = y
      } else {
        const v = input - c[3] * lane.m1 - c[4] * lane.m2
        lane.data[i] = c[2] * lane.m2 + c[1] * lane.m1 + c[0] * v
        lane.m2 = lane.m1
        lane.m1 = v
      }
    }
    if (p.lowPass) for (const lane of lanes) advance(lane)
  }
}

function advance(lane: Lane): void {
  for (let j = 0; j < 5; j++) lane.cur[j] += lane.inc[j]
}

/** Cool Edit's factory presets, as its preset strings: name, version, then the nine settings fields in block order. */
export const SWEEPING_PHASER_FACTORY_PRESETS: readonly string[] = [
  'Wah-wah-wahs,3,13.7,1.71,748.59,1.28,4.36,-8,17,12,100',
  'Awash in Bass,3,15.9,1.97,144.31,1.67,0.51,-4,17,12,40',
  'Synth Phasing,3,-17.5,4.02,818.82,1.67,0.5,0,9,12,0',
  'Light Tremolo,3,-17.5,8.8,951.25,1.09,6.67,0,9,12,20',
  'Wishy-washy,3,36.1,3.76,1536,3.97,0.83,-20,9,12,170',
  'Heavy Phasing,3,31.7,2.31,704.82,2.88,3,-20,9,12,10',
  'Spacey,3,-18.1,12.05,3245.8,4.23,0.16,0,17,12,-45',
  'Crunchy,3,15.3,2.39,1893.9,0.45,2.44,-6,10,12,30',
  'Vocal Phasing,3,9.3,3.42,726.38,0.83,5.38,-2,17,12,15',
  'Slo Heavy Phasing,3,31.7,2.31,704.82,2.88,0.3,-20,9,12,10',
  'Leslie - Slo,3,-17.5,4.02,1000,1.5,2.5,0,9,12,0',
  'Leslie - Fast,3,-17.5,4.02,1000,1.5,8.718,0,9,12,0',
  'GoodVocals,3,-17.5,4.02,1000.3,1.5,1.409,0,9,12,0',
  'sweep everything,3,12,1.5,1000,9,0.15,-4,9,12,10',
  'fingers in your ears,3,20,0.5,600,3,4,-15,9,12,5',
  'tremolo: in and out,3,0,0,1000,10,0.5,0,73,12,0',
  'tremolo: swirling around,3,0,0,1000,10,0.5,0,73,12,75',
  'tremolo: side to side,3,0,0,1000,10,0.5,0,73,12,180',
  'deep mono flutter,3,0,0,1000,10,20,0,73,12,0',
  'deep stereo flutter,3,0,0,1000,10,15,0,73,12,180',
  'bright stereo flutter,3,0,10,8000,7.5,25,0,74,12,180',
  'bright mono flutter,3,0,10,8000,7.5,30,0,74,12,0',
  'sweep low-mids,3,12,6,500,6,0.25,-3,9,12,135',
  'sweep lows,3,12,3,62.5,8,0.2,-3,9,12,45',
  'sweep high-mids,3,12,9,2000,4,0.3,-3,9,12,225',
  'sweep highs,3,12,12,8000,2,0.35,-3,9,12,315',
  'only warbly lows remain,3,0,15,80,1,2,-4,82,12,135',
  'laser sweep,3,30,15,500,10,3,-30,9,12,90',
  'jackhammer,3,30,15,1000,10,25,-30,9,12,0',
  'bubbles,3,30,15,60,10,14.285,-30,18,12,135',
  'wah-wah sweep,3,15,1,1500,0.75,4,-6,10,12,20',
]

/** Reads a Cool Edit Sweeping Phaser preset string. With no sweep bit set, it's Log, as the dialog shows it. */
export function parseSweepingPhaserPreset(text: string): { name: string; params: SweepingPhaserSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 11) throw new Error('Bad Sweeping Phaser preset: not a Cool Edit preset string.')
  const v = tokens.slice(2).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Sweeping Phaser preset: every field must be a number.')
    return x
  })
  const flags = Math.trunc(v[6])
  return {
    name,
    params: {
      sweepGainDb: v[0],
      resonanceQ: v[1],
      centerHz: v[2],
      depth: v[3],
      rateHz: v[4],
      masterGainDb: v[5],
      sinusoidal: (flags & 8) !== 0 || (flags & 16) === 0,
      sweep: flags & 2 ? 'linear' : flags & 1 || !(flags & 4) ? 'log' : 'steppedLog',
      lowPass: (flags & 64) !== 0,
      stepping: (flags & 32) !== 0,
      steppingHz: v[7],
      stereoPhaseDegrees: v[8],
    },
  }
}
