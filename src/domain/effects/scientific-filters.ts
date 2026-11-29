import type { Channels } from '../audio.ts'

export const SCIENTIFIC_FILTERS_TYPES = ['bessel', 'butterworth', 'chebyshev1', 'chebyshev2'] as const
export type ScientificFiltersType = (typeof SCIENTIFIC_FILTERS_TYPES)[number]

export const SCIENTIFIC_FILTERS_MODES = ['lowPass', 'highPass', 'bandPass', 'bandStop'] as const
export type ScientificFiltersMode = (typeof SCIENTIFIC_FILTERS_MODES)[number]

/**
 * Settings of the Scientific Filters: an IIR filter designed from a prototype by the bilinear transform. The four
 * edges are fractions of the sample rate (Hz / rate), as Cool Edit stores them. Which edges count depends on the mode:
 * low pass e1 (pass) and e2 (stop); high pass e1 (stop) and e2 (pass); band pass e2 and e3 (pass) inside e1 and e4
 * (stop); band stop e1 and e4 (pass) outside e2 and e3 (stop).
 */
export interface ScientificFiltersSettings {
  type: ScientificFiltersType
  mode: ScientificFiltersMode
  /** Filter order, in Order mode. The design caps it and works it out in Transition Bandwidth mode. */
  order: number
  /** Order mode. Off is Transition Bandwidth: the order comes from the edges and the stop attenuation. */
  fixedOrder: boolean
  stopAttenuationDb: number
  edgeFractions: [number, number, number, number]
  /** Chebyshev pass band ripple. */
  passRippleDb: number
  /** Linear gains applied before the filter. Mono files use the left one. */
  gainLeft: number
  gainRight: number
  /** The graph's floor. Doesn't change the sound. */
  graphFloorDb: number
  /** The graph shows delay rather than phase. Doesn't change the sound. */
  showDelay: boolean
}

/** Cool Edit's dialog defaults: a 10th-order Butterworth low pass at 1440 Hz for 48 kHz. */
export const scientificFiltersDefaults: ScientificFiltersSettings = {
  type: 'butterworth',
  mode: 'lowPass',
  order: 10,
  fixedOrder: true,
  stopAttenuationDb: 10,
  edgeFractions: [0.03, 0.04, 0.05, 0.06],
  passRippleDb: 3,
  gainLeft: 1,
  gainRight: 1,
  graphFloorDb: -48,
  showDelay: true,
}

/** A designed filter: one direct-form filter (Bessel) or a cascade of sections, each `b` with N + 1 taps, `a` with N. */
export interface ScientificFilterDesign {
  cascade: boolean
  /** Taps per section after the first, N. */
  n: number
  sections: { b: Float64Array; a: Float64Array }[]
  /** The order the design used, which the dialog shows. */
  order: number
  /** Chebyshev's ripple, in dB; 0 for the others. */
  actualRippleDb: number
}

const fail = (why: string) => new Error(`Scientific Filters: ${why}`)
const finite = (v: Float64Array) => v.every(Number.isFinite)

/** n! / (n - k)!, Cool Edit's falling factorial. */
function falling(n: number, k: number): number {
  if (n < 0 || k < 0 || n < k) return 0
  let r = 1
  for (let i = n; i >= n - k + 1; i--) r *= i
  return r
}

/** x^n by repeated squaring, as Cool Edit does it. */
function ipow(x: number, n: number): number {
  let r = 1
  let b = x
  let e = n
  if (e === 0) return 1
  if (e < 0) {
    if (b === 0) return 1
    b = 1 / b
    e = -e
  }
  for (;;) {
    if (e & 1) r = b * r
    e >>= 1
    if (e === 0) break
    b = b * b
  }
  return r
}

const degree = (num: Float64Array, den: Float64Array) => {
  for (let i = num.length - 1; i >= 0; i--) if (num[i] !== 0 || den[i] !== 0) return i
  return -1
}

/** Analog to digital: maps s onto the mode's band edges t1 = tan(π f1) (and t2), then the bilinear transform. */
function toDigital(
  num: Float64Array,
  den: Float64Array,
  mode: number,
  f1: number,
  f2: number,
  out: { b: Float64Array; a: Float64Array },
) {
  const size = num.length - 1
  if (f1 <= 0 || f1 > 0.5 || (mode > 2 && (f2 <= f1 || f2 > 0.5))) {
    throw fail('the cutoff must be above 0 Hz and below half the sample rate.')
  }
  const d = degree(num, den)
  if (d < 0) throw fail('the filter has no coefficients.')
  const t1 = Math.tan(f1 * Math.PI)
  let deg = d
  const reverse = () => {
    for (let i = 0; i <= d >> 1; i++) {
      const j = d - i
      ;[num[i], num[j]] = [num[j], num[i]]
      ;[den[i], den[j]] = [den[j], den[i]]
    }
  }
  if (mode === 2 || mode === 4) reverse()
  if (mode <= 2) {
    for (let i = 0; i <= d; i++) {
      num[i] = num[i] / ipow(t1, i)
      den[i] = den[i] / ipow(t1, i)
    }
  } else {
    deg = d * 2
    if (size < deg) throw fail('the filter order is too high for the band.')
    const t2 = Math.tan(f2 * Math.PI)
    const bw = t2 - t1
    const w0 = t2 * t1
    const sn = new Float64Array(deg + 1)
    const sd = new Float64Array(deg + 1)
    for (let i = 0; i <= d; i++) {
      const nb = ipow(bw, d - i) * num[i]
      const db = ipow(bw, d - i) * den[i]
      for (let j = 0; j <= i; j++) {
        const k = i - 2 * j + d
        const binom = falling(i, i) / (falling(i - j, i - j) * falling(j, j))
        sn[k] = ipow(w0, j) * nb * binom + sn[k]
        sd[k] = ipow(w0, j) * db * binom + sd[k]
      }
    }
    num.fill(0)
    den.fill(0)
    num.set(sn)
    den.set(sd)
  }
  bilinear(num, den, deg, out)
}

/** s = (1 - z⁻¹) / (1 + z⁻¹): each s^i becomes (1 - z⁻¹)^i (1 + z⁻¹)^(deg - i), then all is divided by a0. */
function bilinear(num: Float64Array, den: Float64Array, deg: number, out: { b: Float64Array; a: Float64Array }) {
  const d = degree(num, den)
  if (d < 0) throw fail('the filter has no coefficients.')
  void deg
  const m: Float64Array[] = Array.from({ length: d + 1 }, () => new Float64Array(d + 1))
  for (let r = 0; r <= d; r++) m[r][0] = 1
  let c = 1
  for (let j = 1, left = d; j <= d; j++, left--) {
    c = (c * left) / j
    m[0][j] = c
  }
  for (let col = 1; col <= d; col++) {
    for (let r = 1; r <= d; r++) m[r][col] = m[r - 1][col] - m[r][col - 1] - m[r - 1][col - 1]
  }
  let a0 = 0
  for (let j = d; j >= 0; j--) {
    let bs = 0
    let as = 0
    for (let i = 0; i <= d; i++) {
      bs = num[i] * m[i][j] + bs
      as = den[i] * m[i][j] + as
    }
    out.b[j] = bs
    if (j !== 0) out.a[j - 1] = as
    else a0 = as
  }
  if (a0 === 0) throw fail('the filter has no coefficients.')
  out.b[0] /= a0
  for (let i = 1; i <= d; i++) {
    out.b[i] /= a0
    out.a[i - 1] /= a0
  }
}

/** Bessel prototype of order n, with s scaled by w. */
function bessel(n: number, w: number, size: number) {
  const num = new Float64Array(size + 1)
  const den = new Float64Array(size + 1)
  for (let k = 0; k <= n; k++) {
    const top = falling(2 * n - k, 2 * n - k) * ipow(w, k)
    const bottom = falling(n - k, n - k) * 2 ** (n - k)
    den[k] = top / (falling(k, k) * bottom)
  }
  num[0] = den[0]
  return { num, den }
}

/** Butterworth section k of n: s² + 2 sin(...) s + 1, or s + 1 for the odd one out. */
function butterworth(n: number, k: number) {
  const num = new Float64Array(5)
  const den = new Float64Array(5)
  num[0] = 1
  den[0] = 1
  if (k - (n + 1) * 0.5 === 0) {
    den[1] = 1
  } else {
    den[2] = 1
    den[1] = Math.cos(((n - 1 + k * 2) * Math.PI) / (n * 2)) * -2
  }
  return { num, den }
}

/** Chebyshev type 1 section k of n, for ripple factor eps. */
function chebyshev1(n: number, k: number, eps: number) {
  const g = Math.pow((Math.sqrt(eps * eps + 1) + 1) / eps, 1 / n)
  const th = ((k * 2 - 1) * Math.PI) / (n * 2)
  const s = (1 / g - g) * Math.sin(th) * 0.5
  const c = (1 / g + g) * Math.cos(th) * 0.5
  const num = new Float64Array(5)
  const den = new Float64Array(5)
  const half = (n + 1) >> 1
  if (n >> 1 !== half && k === half) {
    num[0] = -s
    den[0] = -s
    den[1] = 1
    return { num, den }
  }
  const m = s * s + c * c
  den[2] = 1
  den[0] = m
  den[1] = s * -2
  num[0] = m
  if (n >> 1 === half && k === 1) num[0] = m / Math.sqrt(eps * eps + 1)
  return { num, den }
}

/** Chebyshev type 2 section k of n, for stop edge ratio x and stop gain sg = 10^(A / 20). */
function chebyshev2(n: number, k: number, x: number, sg: number) {
  if (x <= 1) throw fail('the stop band edge must lie beyond the pass band edge.')
  if (sg <= 0) throw fail('the stop attenuation must be above 0 dB.')
  const g = Math.pow(Math.sqrt(sg * sg - 1) + sg, 1 / n)
  const th = ((k * 2 - 1) * Math.PI) / (n * 2)
  const s0 = (1 / g - g) * Math.sin(th) * 0.5
  const c0 = (1 / g + g) * Math.cos(th) * 0.5
  const m0 = s0 * s0 + c0 * c0
  const s = (s0 * x) / m0
  const c = (c0 * x * -1) / m0
  const num = new Float64Array(5)
  const den = new Float64Array(5)
  const half = (n + 1) >> 1
  if (n >> 1 === half || k !== half) {
    const m = s * s + c * c
    const w = (x / Math.cos(th)) ** 2
    num[0] = w * m
    num[2] = m
    den[0] = w * m
    den[1] = w * s * -2
    den[2] = w
    return { num, den }
  }
  num[0] = s * -1
  den[0] = s * -1
  den[1] = 1
  return { num, den }
}

const tan = (f: number) => Math.tan(f * Math.PI)
const sectionsOf = (o: number) => Math.max(1, (o + 1) >> 1)

/** Chebyshev's edge ratio: pass over stop for low and high pass, the nearer stop edge mapped to low pass otherwise. */
function edgeRatio(mode: number, e: readonly number[], f1: number, f2: number): number {
  if (mode < 3) return tan(e[1]) / tan(e[0])
  const t2 = tan(f2)
  const t1 = tan(f1)
  const w0 = t1 * t2
  const bw = t2 - t1
  const map = (t: number) => (t * t - w0) / (bw * t)
  let a: number
  let b: number
  if (mode === 3) {
    a = map(tan(e[0]))
    b = map(tan(e[3]))
  } else {
    a = 1 / map(tan(e[1]))
    b = 1 / map(tan(e[2]))
  }
  return Math.abs(a) < Math.abs(b) ? Math.abs(a) : Math.abs(b)
}

/** The ripple a Chebyshev filter of `sections` sections reaches, and its ripple factor. */
function chebyshevRipple(x: number, sg: number, sections: number) {
  const v = sections * 2 * Math.log(Math.sqrt(x * x - 1) + x)
  const eps = sg / ((Math.exp(v) + Math.exp(-v)) * 0.5)
  return { eps, rippleDb: Math.log10(eps * eps + 1) * 10 }
}

/**
 * Designs the filter as Cool Edit does, with its order caps and its Transition Bandwidth search. Throws when the
 * settings give no finite filter, so NaN never reaches the audio.
 */
export function designScientificFilter(p: ScientificFiltersSettings): ScientificFilterDesign {
  const d = designUnchecked(p)
  if (!Number.isFinite(d.order) || !d.sections.every((f) => finite(f.b) && finite(f.a)))
    throw fail('these settings give no usable filter. Widen the transition band or lower the ripple or attenuation.')
  return d
}

function designUnchecked(p: ScientificFiltersSettings): ScientificFilterDesign {
  const mode = SCIENTIFIC_FILTERS_MODES.indexOf(p.mode) + 1 || 1
  const e = p.edgeFractions
  const k = mode > 2 ? 4 : 2
  const f1 = mode === 1 || mode === 4 ? e[0] : e[1]
  const f2 = mode < 4 ? e[2] : e[3]
  let order = Math.trunc(p.order)
  const capped = () => Math.trunc(200 / (k + 1))

  const cascade = (n: number, build: (s: number) => { num: Float64Array; den: Float64Array }) => {
    const sections = []
    for (let s = 1; s <= sectionsOf(n); s++) {
      const { num, den } = build(s)
      const out = { b: new Float64Array(k + 1), a: new Float64Array(k) }
      toDigital(num.subarray(0, k + 1), den.subarray(0, k + 1), mode, f1, f2, out)
      sections.push(out)
    }
    return sections
  }

  if (p.type === 'bessel') {
    order = Math.min(order, 6)
    if (mode > 2 && order < 2) order = 2
    const proto = mode > 2 ? order >> 1 : order
    if (proto < 1) throw fail('the order must be at least 1.')
    let w = Math.sqrt(proto)
    if (proto > 2) w = 1 - Math.pow(proto - 2, 1 / 6) + w
    const size = order + 1
    const { num, den } = bessel(proto, w, size)
    const out = { b: new Float64Array(size + 1), a: new Float64Array(size) }
    toDigital(num, den, mode, f1, f2, out)
    return { cascade: false, n: order, sections: [out], order, actualRippleDb: 0 }
  }

  if (p.type === 'butterworth') {
    if (!p.fixedOrder) {
      const a = p.stopAttenuationDb * 0.1
      const need = (pass: number, stop: number) =>
        Math.ceil(a / Math.log10(Math.tan(pass * Math.PI) / Math.tan(stop * Math.PI)))
      order = need(e[1], e[0])
      if (mode > 2) order = Math.max(order, need(e[3], e[2]))
      if (order < 1) order = 1
      if ((order >> 1) * (k + 1) + 1 > 99) order = capped()
    } else {
      if ((order >> 1) * (k + 1) + 1 > 99) order = capped()
      if (order < 1) order = 1
    }
    const n = order
    return { cascade: true, n: k, sections: cascade(n, (s) => butterworth(n, s)), order, actualRippleDb: 0 }
  }

  const sg = Math.pow(10, p.stopAttenuationDb * 0.05)
  const ratio = () => edgeRatio(mode, e, f1, f2)
  if (!p.fixedOrder) {
    const ripple = Math.max(p.passRippleDb, 0.01)
    const x = ratio()
    let stop = false
    let got = { eps: 0, rippleDb: 0 }
    order = mode > 2 ? 3 : 1
    do {
      order++
      if (p.type === 'chebyshev1' && order > 18) {
        stop = true
        order = 18
      }
      if (p.type === 'chebyshev2' && (order >> 1) * (k + 1) + 1 > 99) {
        stop = true
        order = capped()
      }
      got = chebyshevRipple(x, sg, (order + 1) >> 1)
    } while (ripple < got.rippleDb && !stop)
    const n = order
    const sections =
      p.type === 'chebyshev1'
        ? cascade(n, (s) => chebyshev1(n, s, got.eps))
        : cascade(n, (s) => chebyshev2(n, s, x, sg))
    return { cascade: true, n: k, sections, order, actualRippleDb: got.rippleDb }
  }

  if (p.type === 'chebyshev1') {
    const ripple = Math.max(Math.max(p.passRippleDb, 0), 0.01)
    const eps = Math.sqrt(Math.pow(10, ripple * 0.1) - 1)
    order = Math.max(1, Math.min(order, 18))
    const n = order
    return { cascade: true, n: k, sections: cascade(n, (s) => chebyshev1(n, s, eps)), order, actualRippleDb: ripple }
  }

  if ((order >> 1) * (k + 1) + 1 > 99) order = capped()
  if (order < 1) order = 1
  const n = order
  const x = ratio()
  const { rippleDb } = chebyshevRipple(x, sg, sectionsOf(n))
  return { cascade: true, n: k, sections: cascade(n, (s) => chebyshev2(n, s, x, sg)), order, actualRippleDb: rippleDb }
}

const OVERFLOW = 1e10
const overflow = () => fail('Filter section overflow. The filter is unstable at these settings.')

/** One direct-form filter over a block in place: the feed-forward sum, then the feedback subtracted, in order. */
function runDirect(x: Float64Array, f: { b: Float64Array; a: Float64Array }, n: number) {
  const xs = new Float64Array(n + 1)
  const ys = new Float64Array(Math.max(n, 1))
  const { b, a } = f
  for (let i = 0; i < x.length; i++) {
    xs[0] = x[i]
    let acc = 0
    for (let j = 0; j <= n; j++) acc = b[j] * xs[j] + acc
    for (let j = 0; j < n; j++) acc = acc - a[j] * ys[j]
    if (Math.abs(acc) > OVERFLOW) throw overflow()
    for (let j = n; j > 0; j--) xs[j] = xs[j - 1]
    for (let j = n - 1; j > 0; j--) ys[j] = ys[j - 1]
    ys[0] = acc
    x[i] = acc
  }
}

/** A cascade over a block in place, one section at a time over the whole block. */
function runCascade(x: Float64Array, sections: ScientificFilterDesign['sections'], n: number) {
  for (const { b, a } of sections) {
    const xs = new Float64Array(n + 1)
    const ys = new Float64Array(n)
    for (let i = 0; i < x.length; i++) {
      xs[0] = x[i]
      let acc = x[i] * b[0]
      for (let j = 1; j <= n; j++) acc = xs[j] * b[j] + acc - a[j - 1] * ys[j - 1]
      if (Math.abs(acc) > OVERFLOW) throw overflow()
      for (let j = n; j > 1; j--) xs[j] = xs[j - 1]
      for (let j = n - 1; j > 0; j--) ys[j] = ys[j - 1]
      xs[1] = xs[0]
      ys[0] = acc
      x[i] = acc
    }
  }
}

/**
 * The Scientific Filters on a selection, in place. Each channel is scaled by its gain in double precision, filtered
 * in double precision and stored back as float. Throws if the settings can't be designed, or "Filter section overflow" if a sample passes 1e10.
 */
export function applyScientificFilters(data: Channels, p: ScientificFiltersSettings, sampleRate: number): Channels {
  void sampleRate
  if (data.every((ch) => ch.length === 0)) return data
  const design = designScientificFilter(p)
  data.forEach((ch, c) => {
    const g = c === 0 ? p.gainLeft : p.gainRight
    const x = new Float64Array(ch.length)
    for (let i = 0; i < ch.length; i++) x[i] = g * ch[i]
    if (design.cascade) runCascade(x, design.sections, design.n)
    else runDirect(x, design.sections[0], design.n)
    for (let i = 0; i < ch.length; i++) ch[i] = x[i]
  })
  return data
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Scientific Filters presets: name, a version, the order, Order mode, the stop attenuation, the
 * four edges as fractions of the sample rate, the pass ripple, the left and right gains, the type (0 to 3), the mode
 * (1 to 4), the graph floor and Show Delay.
 */
export const SCIENTIFIC_FILTERS_FACTORY_PRESETS: readonly string[] = [
  'Hiss Cut (above 10kHz),3,6,1,10,0.226757,0.255102,0.0525,0.06,0,1,1,2,1,-120,1',
  '60Hz Hum Notch Filter,3,2,1,10,0.00133787,0.0015051,0.00121032,0.00138322,0,1,1,0,4,-50,1',
  'Drop Off Below 250Hz,3,6,1,10,0.00496032,0.00566893,0.362812,0.408163,0,1,1,1,2,-50,1',
  'Leave the Bass (10Hz to 400 Hz),3,2,1,10,0.000198413,0.000226757,0.00907029,0.0102041,1,1,1,2,3,-50,1',
  'Notch around 1kHz by 6dB,3,7,0,6,0.021542,0.0217687,0.0219955,0.0238095,0.01,1,1,2,4,-50,1',
  'Strictly 1kHz,3,40,0,15,0.0111111,0.0113379,0.0340136,0.0344671,0,1.41254,1.41254,1,3,-50,1',
  'Remove Subsonic Rumble,3,18,1,10,0.000555556,0.000634921,0.113379,0.127551,0,1,1,1,2,-50,1',
]

const FIELDS = 14
const bad = (why: string) => new Error(`Bad Scientific Filters preset: ${why}`)

/** Reads a Cool Edit Scientific Filters preset string. */
export function parseScientificFiltersPreset(text: string): { name: string; params: ScientificFiltersSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 2 + FIELDS) throw bad('not a Cool Edit preset string.')
  const v = tokens.slice(1).map((t, k) => {
    const s = t.trim()
    const n = Number(s)
    if (s === '' || !Number.isFinite(n)) throw bad(`field ${k + 1} must be a number.`)
    return n
  })
  const f = v.slice(1)
  const type = SCIENTIFIC_FILTERS_TYPES[f[10]]
  if (type === undefined) throw bad('the type must be 0 to 3.')
  const mode = SCIENTIFIC_FILTERS_MODES[f[11] - 1]
  if (mode === undefined) throw bad('the mode must be 1 to 4.')
  return {
    name,
    params: {
      type,
      mode,
      order: f[0],
      fixedOrder: f[1] !== 0,
      stopAttenuationDb: f[2],
      edgeFractions: [f[3], f[4], f[5], f[6]],
      passRippleDb: f[7],
      gainLeft: f[8],
      gainRight: f[9],
      graphFloorDb: f[12],
      showDelay: f[13] !== 0,
    },
  }
}

/** A designed filter's response at one frequency: magnitude in dB, phase in degrees (-180..180) and group delay. */
export interface ScientificFilterResponse {
  db: number
  phaseDeg: number
  /** Group delay in milliseconds. */
  delayMs: number
}

/**
 * The response of `design` at `fraction` of `sampleRate`. Each section is B(z) / A(z), with A's leading 1 left out
 * of `a`; a cascade multiplies its sections. The group delay is Re(Σ k c_k z^-k / Σ c_k z^-k) of B less that of A.
 */
export function scientificFilterResponse(
  design: ScientificFilterDesign,
  fraction: number,
  sampleRate: number,
): ScientificFilterResponse {
  const w = 2 * Math.PI * fraction
  let logMag = 0
  let phase = 0
  let delay = 0
  const poly = (c: (k: number) => number, len: number) => {
    let re = 0
    let im = 0
    let dre = 0
    let dim = 0
    for (let k = 0; k < len; k++) {
      const v = c(k)
      const cr = Math.cos(w * k) * v
      const ci = -Math.sin(w * k) * v
      re += cr
      im += ci
      dre += k * cr
      dim += k * ci
    }
    const m2 = re * re + im * im
    return { m2, arg: Math.atan2(im, re), tau: m2 > 0 ? (dre * re + dim * im) / m2 : 0 }
  }
  for (const { b, a } of design.sections) {
    const num = poly((k) => b[k], b.length)
    const den = poly((k) => (k === 0 ? 1 : a[k - 1]), a.length + 1)
    logMag += Math.log10(Math.max(num.m2, 1e-300)) - Math.log10(Math.max(den.m2, 1e-300))
    phase += num.arg - den.arg
    delay += num.tau - den.tau
  }
  const wrapped = phase - 2 * Math.PI * Math.round(phase / (2 * Math.PI))
  return { db: 10 * logMag, phaseDeg: (wrapped * 180) / Math.PI, delayMs: (delay / sampleRate) * 1000 }
}
