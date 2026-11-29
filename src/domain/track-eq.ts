/**
 * The Multitrack View's Track EQ: a low band, a mid band and a high band on each track, as Cool Edit runs it.
 * The low and high bands are first-order shelves, or peaking bands like the mid band. Coefficients are float32 and
 * the bands run low, high, then mid.
 */

/** One track's EQ settings. A band with a gain of 0 dB is off. */
export interface TrackEq {
  lowHz: number
  lowGainDb: number
  /** Read only when `lowBand` is on. */
  lowQ: number
  /** The low band is a peaking band, else a shelf. */
  lowBand: boolean
  midHz: number
  midGainDb: number
  midQ: number
  highHz: number
  highGainDb: number
  /** Read only when `highBand` is on. */
  highQ: number
  /** The high band is a peaking band, else a shelf. */
  highBand: boolean
}

/** One band's filter: y = (b0 + b1 z^-1 + b2 z^-2) / (1 + a1 z^-1 + a2 z^-2), float32 coefficients. */
export interface TrackEqSection {
  /** The band runs; off when its gain is 0 dB. */
  on: boolean
  /** A biquad; a first-order shelf reads only a1, b0 and b1. */
  secondOrder: boolean
  a1: number
  a2: number
  b0: number
  b1: number
  b2: number
}

export interface TrackEqDesign {
  low: TrackEqSection
  mid: TrackEqSection
  high: TrackEqSection
}

/** Each band's filter memory per channel, stored as float32 between calls. */
export interface TrackEqState {
  /** Per band (low, high, mid) and channel (left, right): the last two internal values. */
  w1: Float32Array
  w2: Float32Array
}

/** Cool Edit's defaults: every band at 0 dB, the low and high bands shelves. */
export function defaultTrackEq(): TrackEq {
  return {
    lowHz: 160,
    lowGainDb: 0,
    lowQ: 1,
    lowBand: false,
    midHz: 2500,
    midGainDb: 0,
    midQ: 0.33,
    highHz: 7000,
    highGainDb: 0,
    highQ: 1,
    highBand: false,
  }
}

const held = (v: number, fallback: number, min: number, max: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback

/**
 * The settings held to what the Track EQ window allows: gains to ±32 dB, frequencies to 20 Hz..0.49 × `sampleRate`,
 * and Q to 0.01..100. A value that isn't a finite number reads as the default.
 */
export function holdTrackEq(eq: TrackEq, sampleRate: number): TrackEq {
  const d = defaultTrackEq()
  const gain = (k: 'lowGainDb' | 'midGainDb' | 'highGainDb') => held(eq[k], d[k], -32, 32)
  const hz = (k: 'lowHz' | 'midHz' | 'highHz') => held(eq[k], d[k], 20, sampleRate * 0.49)
  const q = (k: 'lowQ' | 'midQ' | 'highQ') => held(eq[k], d[k], 0.01, 100)
  return {
    lowHz: hz('lowHz'),
    lowGainDb: gain('lowGainDb'),
    lowQ: q('lowQ'),
    lowBand: eq.lowBand,
    midHz: hz('midHz'),
    midGainDb: gain('midGainDb'),
    midQ: q('midQ'),
    highHz: hz('highHz'),
    highGainDb: gain('highGainDb'),
    highQ: q('highQ'),
    highBand: eq.highBand,
  }
}

/** Gains smaller than this, either way, count as 0 dB. */
const MIN_GAIN_DB = 1e-6
/** A smaller Q is raised to this. */
const MIN_Q = 0.0001
/** Band frequencies are held under this fraction of the sample rate. */
const MAX_FREQ = 0.49
/** Added to each input sample and taken off the output, with its sign flipped every frame. */
const OFFSET = Math.fround(1e-15)

const gainOf = (gainDb: number) => (Math.abs(gainDb) < MIN_GAIN_DB ? 0 : gainDb)

/** True when every band is at 0 dB, so the mixer can skip the EQ. */
export function isFlatTrackEq(eq: TrackEq): boolean {
  return gainOf(eq.lowGainDb) === 0 && gainOf(eq.midGainDb) === 0 && gainOf(eq.highGainDb) === 0
}

const flat = (secondOrder: boolean): TrackEqSection => ({ on: false, secondOrder, a1: 0, a2: 0, b0: 1, b1: 0, b2: 0 })

/** The gain at the band edge (half the dB gain) sets how far the edge sits from the center. */
function edgeFactor(gainDb: number): { g: number; k: number } {
  const g = 10 ** (gainDb * 0.05)
  const h = 10 ** (gainDb * 0.5 * 0.05)
  return { g, k: Math.sqrt((h * h - 1) / (g * g - h * h)) }
}

function peaking(freqHz: number, q: number, gainDb: number, rate: number): TrackEqSection {
  const width = Math.min(freqHz / Math.max(q, MIN_Q), rate * 0.5)
  const { g, k } = edgeFactor(gainDb)
  const t = Math.tan(((width * 2 * Math.PI) / rate) * 0.5) * k
  const tg = t * g
  const d = t + 1
  const c = Math.cos((freqHz * 2 * Math.PI) / rate)
  return {
    on: true,
    secondOrder: true,
    b0: Math.fround((tg + 1) / d),
    b1: Math.fround(((c * 1) / d) * -2),
    b2: Math.fround((1 - tg) / d),
    a1: Math.fround((c / d) * -2),
    a2: Math.fround((1 - t) / d),
  }
}

function shelf(freqHz: number, gainDb: number, rate: number, high: boolean): TrackEqSection {
  const { g, k } = edgeFactor(gainDb)
  const tn = Math.tan(((freqHz * 2 * Math.PI) / rate) * 0.5)
  const t = high ? k / tn : tn * k
  const tg = t * g
  const d = t + 1
  const sign = high ? 1 : -1
  return {
    on: true,
    secondOrder: false,
    b0: Math.fround((tg + 1) / d),
    b1: Math.fround(sign * ((1 - tg) / d)),
    b2: 0,
    a1: Math.fround(sign * ((1 - t) / d)),
    a2: 0,
  }
}

/** The float32 coefficients of each band, with frequencies held under 0.49 times the rate. */
export function designTrackEq(eq: TrackEq, sampleRate: number): TrackEqDesign {
  const cap = (hz: number) => (sampleRate !== 0 ? Math.min(hz, sampleRate * MAX_FREQ) : hz)
  const lowGain = gainOf(eq.lowGainDb)
  const midGain = gainOf(eq.midGainDb)
  const highGain = gainOf(eq.highGainDb)
  const band = (hz: number, q: number, gainDb: number, peak: boolean, high: boolean) => {
    if (gainDb === 0) return flat(peak)
    return peak ? peaking(cap(hz), q, gainDb, sampleRate) : shelf(cap(hz), gainDb, sampleRate, high)
  }
  return {
    low: band(eq.lowHz, eq.lowQ, lowGain, eq.lowBand, false),
    mid: midGain === 0 ? flat(true) : peaking(cap(eq.midHz), eq.midQ, midGain, sampleRate),
    high: band(eq.highHz, eq.highQ, highGain, eq.highBand, true),
  }
}

/** Fresh filter memory, as after a seek. */
export function createTrackEqState(): TrackEqState {
  return { w1: new Float32Array(6), w2: new Float32Array(6) }
}

/**
 * Filters frames `from` to `to` of a stereo pair in place, carrying `state` to the next call. The left channel
 * keeps each band's last internal value in double precision through a call, the right channel in float32 for the
 * mid band, and both are stored as float32 at the end, as Cool Edit does. The offset's sign starts over each call.
 * @param left changed in place
 * @param right changed in place
 */
export function processTrackEq(
  design: TrackEqDesign,
  state: TrackEqState,
  left: Float32Array,
  right: Float32Array,
  from = 0,
  to = left.length,
): void {
  const f = Math.fround
  const { low, mid, high } = design
  const { w1, w2 } = state
  // Index: band * 2 + channel, bands low 0, high 1, mid 2.
  let lowL = w1[0]
  let lowR = w1[1]
  let highL = w1[2]
  let highR = w1[3]
  let midL = w1[4]
  let offset = OFFSET
  for (let i = from; i < to; i++) {
    offset = -offset
    let x = offset + left[i]
    let y = f(offset + right[i])
    if (low.on) {
      const { a1, a2, b0, b1, b2 } = low
      if (low.secondOrder) {
        const wl = x - lowL * a1 - w2[0] * a2
        x = w2[0] * b2 + f(lowL) * b1 + wl * b0
        w2[0] = lowL
        lowL = wl
        const wr = y - lowR * a1 - w2[1] * a2
        y = f(w2[1] * b2 + f(lowR) * b1 + wr * b0)
        w2[1] = lowR
        lowR = wr
      } else {
        const wl = x - lowL * a1
        x = f(lowL) * b1 + wl * b0
        w2[0] = lowL
        lowL = wl
        const wr = y - lowR * a1
        y = f(f(lowR) * b1 + wr * b0)
        w2[1] = lowR
        lowR = wr
      }
    }
    if (high.on) {
      const { a1, a2, b0, b1, b2 } = high
      if (high.secondOrder) {
        const wl = x - highL * a1 - w2[2] * a2
        x = w2[2] * b2 + f(highL) * b1 + wl * b0
        w2[2] = highL
        highL = wl
        const wr = y - highR * a1 - w2[3] * a2
        y = f(w2[3] * b2 + f(highR) * b1 + wr * b0)
        w2[3] = highR
        highR = wr
      } else {
        const wl = x - highL * a1
        x = f(highL) * b1 + wl * b0
        w2[2] = highL
        highL = wl
        const wr = y - highR * a1
        y = f(f(highR) * b1 + wr * b0)
        w2[3] = highR
        highR = wr
      }
    }
    if (mid.on) {
      const { a1, a2, b0, b1, b2 } = mid
      const wl = x - midL * a1 - w2[4] * a2
      x = w2[4] * b2 + f(midL) * b1 + wl * b0
      w2[4] = midL
      midL = wl
      const wr = f(y - w1[5] * a1 - w2[5] * a2)
      y = f(w2[5] * b2 + w1[5] * b1 + wr * b0)
      w2[5] = w1[5]
      w1[5] = wr
    }
    left[i] = x - offset
    right[i] = y - offset
  }
  w1[0] = lowL
  w1[1] = lowR
  w1[2] = highL
  w1[3] = highR
  w1[4] = midL
}

function sectionResponse(s: TrackEqSection, cos1: number, sin1: number, cos2: number, sin2: number): number {
  if (!s.on) return 1
  const b2 = s.secondOrder ? s.b2 : 0
  const a2 = s.secondOrder ? s.a2 : 0
  const nr = s.b0 + s.b1 * cos1 + b2 * cos2
  const ni = -(s.b1 * sin1 + b2 * sin2)
  const dr = 1 + s.a1 * cos1 + a2 * cos2
  const di = -(s.a1 * sin1 + a2 * sin2)
  return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
}

/** The EQ's gain in dB at `hz`, for the dialog's graph. */
export function trackEqResponseDb(eq: TrackEq, sampleRate: number, hz: number): number {
  const d = designTrackEq(eq, sampleRate)
  const w = (2 * Math.PI * hz) / sampleRate
  const c1 = Math.cos(w)
  const s1 = Math.sin(w)
  const c2 = Math.cos(2 * w)
  const s2 = Math.sin(2 * w)
  const mag = [d.low, d.mid, d.high].reduce((m, s) => m * sectionResponse(s, c1, s1, c2, s2), 1)
  return 20 * Math.log10(mag)
}
