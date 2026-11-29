import type { Channels } from '../audio.ts'

/** Settings of Chorus: several delayed copies of the sound, each with a slowly wandering delay and level. */
export interface ChorusSettings {
  /** 1 to 12 copies. */
  voices: number
  /** The longest delay the wandering can reach, in ms. */
  maxDelayMs: number
  /** How fast the delay wanders, in Hz. */
  delayRateHz: number
  /** Share of the chorus sum fed back (negated) into the delay line. 1 is 100 %. */
  feedback: number
  /** Mixes left and right before chorusing. */
  averageChannels: boolean
  /** Delays one ear's copy so the voices sit in space. */
  binauralCues: boolean
  /** Level of the untouched sound. 1 is 100 %. */
  dry: number
  /** Level of the chorus sum. 1 is 100 %. */
  wet: number
  /** How far apart the voices' base delays are spread, in ms. */
  spreadMs: number
  /** 0 is a narrow stereo field and 1 a wide one. */
  fieldWidth: number
  /** How fast the level wanders, in Hz. */
  vibratoRateHz: number
  /** How far the level wanders, in dB. */
  vibratoDepthDb: number
  /** Reads the delay line with a long sinc filter. */
  highQuality: boolean
}

/** Cool Edit's defaults (they equal its AcousticDuet preset). */
export const chorusDefaults: ChorusSettings = {
  voices: 2,
  maxDelayMs: 31.4,
  delayRateHz: 0.1,
  feedback: 0,
  averageChannels: false,
  binauralCues: false,
  dry: 0.7,
  wet: 0.3,
  spreadMs: 30,
  fieldWidth: 1,
  vibratoRateHz: 0.1,
  vibratoDepthDb: 0,
  highQuality: false,
}

// ---------- extended-precision helpers ----------

const LN2 = 0.6931471805599453

function roundEven(v: number): number {
  const f = Math.floor(v)
  const d = v - f
  if (d < 0.5) return f
  if (d > 0.5) return f + 1
  return f % 2 === 0 ? f : f + 1
}

/**
 * x ** y the way Cool Edit does it in extended precision: split y * log2(x) into a whole part and a fraction, take 2 ** fraction
 * minus 1 and add 1 back, then scale. This keeps the rounding of the original, which a long low-pass filter shows.
 */
export function extendedPow(x: number, y: number): number {
  if (x === 0) return 0
  const t = y * (Math.log(x) / Math.log(2))
  const r = roundEven(t)
  return (Math.pow(2, t - r) - 1 + 1) * Math.pow(2, r)
}

/** ln(x), as extended precision forms it: LN2 times log2(x). */
function extendedLn(x: number): number {
  return LN2 * (Math.log(x) / Math.log(2))
}

// ---------- Random numbers ----------

const TABLE_SIZE = 55
const TABLE_MOD = 10000

/** The two random sources Cool Edit uses, started from one seed. */
class Random {
  private lcg: number
  private readonly table = new Int32Array(TABLE_SIZE)
  private index = 0

  constructor(seed: number) {
    this.lcg = (seed >>> 0) % 0x649db
    for (let k = 0; k < TABLE_SIZE; k++) this.table[k] = this.draw(TABLE_MOD)
  }

  /** An integer from 0 to n, rounded to nearest. */
  draw(n: number): number {
    this.lcg = (Math.imul(this.lcg, 524309) + 1) & 0x1fffff
    return Math.round((this.lcg * n) / 0x200000)
  }

  /** The next value of the lagged table, 0 to 9999. */
  step(): number {
    this.index = (this.index + 1) % TABLE_SIZE
    const v = (this.table[(this.index + 54) % TABLE_SIZE] + this.table[(this.index + 23) % TABLE_SIZE]) % TABLE_MOD
    this.table[this.index] = v
    return v
  }
}

// ---------- Wandering values: filtered noise ----------

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** One Chebyshev low-pass section of the given order (even), as an analog section, then made digital. */
function chebyshevSection(order: number, k: number, eps: number, cutoff: number): Biquad {
  const s1 = Math.sqrt(eps * eps + 1)
  const v = extendedPow((s1 + 1) / eps, 1 / order)
  const th = ((2 * k - 1) * Math.PI) / (2 * order)
  const sg = (1 / v - v) * Math.sin(th) * 0.5
  const om = (1 / v + v) * Math.cos(th) * 0.5
  const d = sg * sg + om * om
  const num = [k === 1 ? d / s1 : d, 0, 0]
  const den = [d, sg * -2, 1]
  const warp = Math.tan(cutoff * Math.PI)
  const scaled = (a: number[]) => a.map((c, i) => c / warp ** i)
  const a = scaled(num)
  const b = scaled(den)
  const rows = [
    [1, 2, 1],
    [1, 0, -1],
    [1, -2, 1],
  ]
  const n: number[] = []
  const m: number[] = []
  for (let c = 0; c < 3; c++) {
    let sa = 0
    let sb = 0
    for (let r = 0; r < 3; r++) {
      sa = a[r] * rows[r][c] + sa
      sb = b[r] * rows[r][c] + sb
    }
    n.push(sa)
    m.push(sb)
  }
  return { b0: n[0] / m[0], b1: n[1] / m[0], b2: n[2] / m[0], a1: m[1] / m[0], a2: m[2] / m[0] }
}

const NOISE_BLOCK = 128

/** White noise through a biquad cascade, made 128 values at a time. */
class NoiseGenerator {
  private readonly buf = new Float64Array(NOISE_BLOCK)
  private readonly states: number[][]
  private count = NOISE_BLOCK
  private readonly stages: Biquad[]
  private readonly gain: number
  private readonly random: Random

  constructor(stages: Biquad[], gain: number, random: Random) {
    this.stages = stages
    this.gain = gain
    this.random = random
    this.states = stages.map(() => [0, 0, 0, 0])
  }

  private fill(): void {
    const buf = this.buf
    for (let i = 0; i < NOISE_BLOCK; i++) buf[i] = (this.random.step() - 5000) * 0.0002 * this.gain
    this.stages.forEach((q, k) => {
      let [x1, x2, y1, y2] = this.states[k]
      for (let i = 0; i < NOISE_BLOCK; i++) {
        const x = buf[i]
        let y = x * q.b0
        y = q.b1 * x1 - q.a1 * y1 + y
        y = q.b2 * x2 - q.a2 * y2 + y
        buf[i] = y
        x2 = x1
        x1 = x
        y2 = y1
        y1 = y
      }
      this.states[k] = [x1, x2, y1, y2]
    })
  }

  /** Runs the filter ahead so its start-up has settled, then rewinds to the last block made. */
  warmUp(samples: number): void {
    for (let n = Math.trunc(samples / NOISE_BLOCK); n > 0; n--) this.fill()
    this.count = 0
  }

  next(): number {
    if (this.count >= NOISE_BLOCK) {
      this.fill()
      this.count = 0
    }
    return this.buf[this.count++]
  }
}

// ---------- Interpolation ----------

const SINC_PHASES = 4000
const SINC_TAPS = 32
let sincTable: Float32Array | undefined

function sincKernels(): Float32Array {
  if (sincTable) return sincTable
  const t = new Float32Array(SINC_PHASES * SINC_TAPS)
  for (let i = 0; i < SINC_PHASES; i++) {
    const f = i / SINC_PHASES
    for (let j = 0; j < SINC_TAPS; j++) {
      const x1 = j - f
      const q = 30 - x1
      const x = ((x1 - 15) / 15) * 31 * 1.4544410433286077
      const sinc = x === 0 ? 1 : Math.sin(x) / x
      const w = 0.5001 - 0.4999 * Math.cos((q / 15) * Math.PI)
      t[i * SINC_TAPS + j] = w * sinc * 0.9259259259259258
    }
  }
  sincTable = t
  return t
}

// ---------- The effect ----------

const BLOCK_FRAMES = 0x2000
const VOICES_MAX = 12
const TABLE_CENTER = 9621
const STEPS_PER_DB = 140
const GAIN_STEP = 0.00035714285714285714

/**
 * Chorus, in place, on mono or stereo audio. `seed` starts the random wandering (Cool Edit used the clock), so the same
 * seed gives the same sound.
 */
export function applyChorus(data: Channels, p: ChorusSettings, sampleRate: number, seed: number): Channels {
  const ch = data.length
  const frames = ch > 0 ? data[0].length : 0
  if ((ch !== 1 && ch !== 2) || frames === 0) return data
  const fs = sampleRate
  const n = Math.max(1, Math.min(VOICES_MAX, Math.trunc(p.voices)))
  const random = new Random(seed)

  // Base delays of the voices, in samples, kept apart from each other.
  const spreadRaw = Math.trunc(fs * p.spreadMs * 0.001)
  const gap = Math.trunc((spreadRaw / n) * 0.65)
  const spread = Math.max(1, spreadRaw)
  const offsets: number[] = []
  let budget = n * 10
  let placed = true
  for (let v = 0; v < n && placed; v++) {
    for (;;) {
      if (budget === 0) {
        placed = false
        break
      }
      budget--
      const cand = random.draw(spread - gap) + gap
      if (offsets.every((o) => Math.abs(cand - o) >= gap)) {
        offsets.push(cand)
        break
      }
    }
  }
  if (!placed) {
    offsets.length = 0
    for (let v = 0; v < 2 * VOICES_MAX; v++) offsets.push(random.draw(spread))
  }

  // Twelve noise generators for the delays, twelve for the levels.
  const delayRate = p.delayRateHz
  const epsDelay = Math.sqrt(extendedPow(10, 0.001) - 1)
  const delayStages = [1, 2].map((k) => chebyshevSection(4, k, epsDelay, delayRate / fs))
  const delayGain = extendedPow(10, (extendedLn((fs * 0.5) / delayRate) / extendedLn(2) - 2.94 + 1) * 3 * 0.05)
  const delayGens = Array.from({ length: VOICES_MAX }, () => new NoiseGenerator(delayStages, delayGain, random))
  for (const g of delayGens) g.warmUp(Math.trunc((1 / (delayRate / fs)) * 0.6666666666666666))
  const vibRate = p.vibratoRateHz
  const epsVib = Math.sqrt(extendedPow(10, 1.6) - 1)
  const vibStages = [chebyshevSection(2, 1, epsVib, vibRate / fs)]
  const vibGain = extendedPow(10, ((extendedLn((fs * 0.5) / vibRate) / extendedLn(2) - 2.94) * 4.2 + 3) * 0.05)
  const vibGens = Array.from({ length: VOICES_MAX }, () => new NoiseGenerator(vibStages, vibGain, random))
  for (const g of vibGens) g.warmUp(Math.trunc((1 / (vibRate / fs)) * 0.6666666666666666))

  // Stereo placement of each voice.
  const gainL: number[] = []
  const gainR: number[] = []
  const itd: number[] = []
  if (ch === 2) {
    const bin = p.binauralCues ? 0.17 : 0
    const scale = 1.4142135624 - bin
    for (let i = 0; i < n; i++) {
      const a = n > 1 ? Math.abs(((i * 200) / (n - 1) - 100) * 0.006666666666666667) : 0
      let th = 0.7853981633974483
      let ph = 1.5707963267948966
      if (a !== 0) {
        const w = extendedPow(p.fieldWidth, extendedLn(a) / (LN2 * -1))
        th = 0.7853981633974483 - w * 0.7853981633974483
        ph = 1.5707963267948966 - w * 1.5707963267948966
      }
      const g1 = Math.cos(th) * scale + bin
      const g2 = Math.sin(th) * scale + bin
      const c1 = 5 * Math.cos(ph) - 0.5
      const c2 = 0.5 + 5 * Math.cos(ph)
      const s5 = 5 * Math.sin(ph)
      itd.push(Math.trunc((Math.sqrt(c1 * c1 + s5 * s5) - Math.sqrt(c2 * c2 + s5 * s5)) * fs * 0.001))
      if (i < Math.trunc(n / 2)) {
        gainL.push(g1)
        gainR.push(g2)
      } else {
        gainL.push(g2)
        gainR.push(g1)
      }
    }
  }
  const delayL = itd.map((t) => (p.binauralCues && t >= 0 ? t : 0))
  const delayR = itd.map((t) => (p.binauralCues && t < 0 ? -t : 0))

  const levelTable = new Map<number, number>()
  const levelAt = (db: number): number => {
    const idx = db < -30 ? 5421 : db > 30 ? 13821 : 5421 + Math.floor((db + 30) * STEPS_PER_DB)
    let v = levelTable.get(idx)
    if (v === undefined) {
      const k = idx - TABLE_CENTER
      v = k >= 0 ? extendedPow(10, k * GAIN_STEP) : extendedPow(10, -k * -GAIN_STEP)
      levelTable.set(idx, v)
    }
    return v
  }

  const ringLen = Math.trunc(fs * 0.3 + 32)
  const ring = new Float32Array(ringLen * ch)
  const limit = ringLen - 3
  const kernels = p.highQuality ? sincKernels() : undefined
  const stride = ch

  /** Reads the ring one channel at `pos`, `t` being the position between the sample and the next. */
  const read = (t: number, pos: number, offset: number): number => {
    const at = (q: number) => ring[(((q % ringLen) + ringLen) % ringLen) * stride + offset]
    if (!kernels) {
      const a = at(pos - 1)
      const b = at(pos)
      const c = at(pos + 1)
      const d = at(pos + 2)
      const m1 = (c - a) * 0.5
      const m2 = (d - b) * 0.5
      const A = b - c + (b - c) + m2 + m1
      const B = (c - b) * 3 - (m1 + m1) - m2
      const t2 = t * t
      const t3 = t2 * t
      return b + (A * t3 + B * t2 + m1 * t)
    }
    const ft = t * SINC_PHASES
    let idx = Math.trunc(ft)
    const r = ft - idx
    let pos2 = pos
    if (idx >= SINC_PHASES) idx -= SINC_PHASES
    if ((idx + 1) % SINC_PHASES === 0) pos2 = pos + 1
    const rowA = idx * SINC_TAPS
    const rowB = ((idx + 1) % SINC_PHASES) * SINC_TAPS
    let a1 = 0
    let a2 = 0
    let a3 = 0
    let a4 = 0
    for (let k = 0; k < 16; k++) {
      a4 += at(pos - 16 + 2 * k) * kernels[rowA + 2 * k]
      a2 += at(pos - 15 + 2 * k) * kernels[rowA + 2 * k + 1]
      a3 += at(pos2 - 16 + 2 * k) * kernels[rowB + 2 * k]
      a1 += at(pos2 - 15 + 2 * k) * kernels[rowB + 2 * k + 1]
    }
    return (a4 + a2) * (1 - r) + (a1 + a3) * r
  }

  const maxDelaySamples = fs * p.maxDelayMs * 0.001
  const glideLength = fs * 0.07
  let glide = glideLength
  let w = 0
  const fade = Math.trunc(fs * 0.012)

  for (let start = 0; start < frames; start += BLOCK_FRAMES) {
    const end = Math.min(start + BLOCK_FRAMES, frames)
    if (start === 0) {
      const len = Math.min(end, fade)
      for (const c of data) for (let i = 0; i < len; i++) c[i] = (i * c[i]) / len
    }
    let dry = p.dry
    for (let i = start; i < end; i++) {
      if (glide > 0) {
        dry = ((1 - p.dry) * glide) / glideLength + p.dry
        glide -= 1
      }
      // One voice's delayed, level-scaled sample position data.
      const voice = (v: number) => {
        const dm = (delayGens[v].next() + 1) * maxDelaySamples * 0.5
        const g = levelAt(vibGens[v].next() * p.vibratoDepthDb)
        let dly = offsets[v] + dm
        if (dly < 1) dly = 1
        if (dly > limit) dly = limit
        const whole = Math.trunc(dly)
        return { g, whole, t: Math.fround(1 - (dly - whole)) }
      }
      if (ch === 1) {
        const x = data[0][i]
        ring[w] = x
        let sum = 0
        for (let v = 0; v < n; v++) {
          const { g, whole, t } = voice(v)
          sum = read(t, (ringLen - whole + w) % ringLen, 0) * g + sum
        }
        data[0][i] = sum * p.wet + x * dry
        ring[w] = x - sum * p.feedback
      } else {
        const xl = data[0][i]
        const xr = data[1][i]
        const inL = p.averageChannels ? (xr + xl) * 0.5 : xl
        const inR = p.averageChannels ? inL : xr
        ring[2 * w] = inL
        ring[2 * w + 1] = inR
        let wl = 0
        let wr = 0
        for (let v = n - 1; v >= 0; v--) {
          const { g, whole, t } = voice(v)
          const sl = read(t, (2 * ringLen - delayL[v] - whole + w) % ringLen, 0) * g
          const sr = delayL[v] === delayR[v] ? sl : read(t, (2 * ringLen - delayR[v] - whole + w) % ringLen, 1) * g
          wl = sl * gainL[v] + wl
          wr = sr * gainR[v] + wr
        }
        data[0][i] = wl * p.wet + inL * dry
        ring[2 * w] = inL - wl * p.feedback
        data[1][i] = wr * p.wet + inR * dry
        ring[2 * w + 1] = inR - wr * p.feedback
      }
      w = (w + 1) % ringLen
    }
  }
  return data
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Chorus presets: name, a version, then voices, Max Delay, Delay Rate, Feedback, the mode flags
 * (2 averages left and right, 16 adds binaural cues), Dry, Wet, Spread, Narrow/Wide, Vibrato Rate, Vibrato Depth, and
 * Highest Quality. Some strings stop early; the rest take the defaults.
 */
export const CHORUS_FACTORY_PRESETS: readonly string[] = [
  'Amateur Chorus,3,10,21.1,0.45,0.04,2,0.6,0.3,180,0.372,9.83,3.6,0',
  'Another Dimension,3,5,39,4.97,0.267,1,0,0.365,21,0.5,19.02,9.7',
  'Duo,3,2,14.4,0.1,0.05,1,0.5,0.5,125,0.5,0.65,0.5,0',
  'Electro-Voice,3,3,16.4,1.5,0.327,1,0,0.467,3.4,0.5,5.24,2.3',
  'Flying Saucers,3,4,1.8,14,0.27,1,0,0.376,189.3,0.596,1.25,9.8',
  'More Sopranos,3,6,80,0.15,0.057,1,0.141,0.435,36,0.376,5.04,4',
  'Quartet,3,4,6.8,1.38,0.053,2,0.3,0.6,80,0.583,4.24,0,0',
  'Soprano Chorus,3,9,30,0.3,0.053,1,0.106,0.353,109,0.5,3.05,5.2',
  'Rich Chorus In Unison,3,10,25.4,0.45,0.033,9,0.187,0.387,40',
  'Thick Chorus,3,12,10,0.55,0.023,17,0.13,0.37,141.3,1,0.25,2.5,0',
  '5 Voices Sing,3,5,27,0.29,0.1,1,0.7,0.3,66.7,0.495,0.65,0,0',
  '5 Voices (Pro),3,5,14.4,0.45,0.013,1,0.8,0.2,40,0.807,9.44,0.7,0',
  'Quadra Chorus,3,4,12.7,0.45,0.04,1,0.7,0.25,180,0.372,15,5.5,0',
  'Rich Chorus,3,5,36,0.45,0.033,1,0.187,0.387,40,0.5,0.25,0',
  'AcousticDuet,3,2,31.4,0.1,0,1,0.7,0.3,30,1,0.1,0,0',
  'TrippyVox,3,5,31.4,0.1,0,2,0,0.6,30,0.8,0.1,0,0',
  'For Harmony Vocals,3,5,21,0.43,0.015,1,0.26,0.45,64,0.75,2.8,0.5,0',
  'Wide & Thick,3,10,21.1,0.45,0.04,1,0.706,0.306,28,1,0.45,5.8,0',
  '60sPsychedelic,3,5,31.4,0.1,0,2,0.17,0.73,30,0.8,0.1,0,0',
]

const FIELD_COUNT = 12

function presetNumber(token: string, what: string): number {
  const text = token.trim()
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Chorus preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Chorus preset string. Fields after the end of the string keep their defaults. */
export function parseChorusPreset(text: string): { name: string; params: ChorusSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3 || tokens.length > 2 + FIELD_COUNT) {
    throw new Error('Bad Chorus preset: not a Cool Edit preset string.')
  }
  presetNumber(tokens[1], 'the version')
  const f = tokens.slice(2).map((t, k) => presetNumber(t, `field ${k + 1}`))
  const params: ChorusSettings = { ...chorusDefaults }
  const voices = f[0]
  if (!Number.isInteger(voices) || voices < 1 || voices > VOICES_MAX) {
    throw new Error('Bad Chorus preset: voices must be a whole number from 1 to 12.')
  }
  params.voices = voices
  if (f.length > 1) params.maxDelayMs = f[1]
  if (f.length > 2) params.delayRateHz = f[2]
  if (f.length > 3) params.feedback = f[3]
  if (f.length > 4) {
    if (!Number.isInteger(f[4])) throw new Error('Bad Chorus preset: the flags must be a whole number.')
    params.averageChannels = (f[4] & 2) !== 0
    params.binauralCues = (f[4] & 0x10) !== 0
  }
  if (f.length > 5) params.dry = f[5]
  if (f.length > 6) params.wet = f[6]
  if (f.length > 7) params.spreadMs = f[7]
  if (f.length > 8) params.fieldWidth = f[8]
  if (f.length > 9) params.vibratoRateHz = f[9]
  if (f.length > 10) params.vibratoDepthDb = f[10]
  if (f.length > 11) params.highQuality = f[11] !== 0
  return { name, params }
}
