import type { Channels } from '../audio.ts'

/** Settings of Hard Limiting: the ceiling, the gain added after limiting, and the two times. */
export interface HardLimitingSettings {
  /** Highest level after limiting, in dB, before the boost. */
  limitDb: number
  /** Gain applied to the whole selection after limiting, in dB. The ceiling drops by the same amount first. */
  boostDb: number
  lookAheadMs: number
  releaseMs: number
  /** Left and right share the louder channel's gain. */
  linkChannels: boolean
}

export const hardLimitingDefaults: HardLimitingSettings = {
  limitDb: -0.1,
  boostDb: 6,
  lookAheadMs: 7,
  releaseMs: 100,
  linkChannels: true,
}

/** The ranges the effect clamps its settings to. Look-ahead is clamped in samples instead. */
export const HARD_LIMITING_RANGES = {
  limitDb: { min: -100, max: 20 },
  boostDb: { min: -100, max: 100 },
  releaseMs: { min: 2, max: 2000 },
} as const

// Cool Edit's effect code reads 16-bit-scale floats, and the ceiling is measured against 32767.
const SCALE = 32768
const FULL_SCALE = 32767
const LOOK_AHEAD_MIN = 20
const LOOK_AHEAD_MAX = 10_000
/** The release falls to this fraction of the level over the release time. */
const RELEASE_TARGET = 0.15
/** After an attack below the ceiling, the mono release falls to this fraction instead. */
const RELEASE_BELOW_CEILING = 0.9
const BLOCK_BYTES = 120_000

const clampTo = (v: number, r: { min: number; max: number }) => Math.min(Math.max(v, r.min), r.max)

/** The per-sample factor that takes a level to `ratio` of itself over the release time. */
const releaseFactor = (ratio: number, rate: number, releaseMs: number) =>
  Math.exp(Math.log(ratio) / (rate * releaseMs * 0.001))

/** A window's running peak: the highest (or lowest) sample in [i, i + look) and where it is. */
interface Peak {
  value: number
  at: number
}

/** Updates the window's highest sample as the window moves on to start at `i`. Ties take the later sample. */
function trackMax(x: Float32Array, p: Peak, i: number, look: number) {
  if (p.at === i - 1) {
    p.value = -100_000
    for (let j = i; j < i + look; j++) {
      const v = j < x.length ? x[j] : 0
      if (p.value <= v) {
        p.value = v
        p.at = j
      }
    }
  } else {
    const j = i + look - 1
    const v = j < x.length ? x[j] : 0
    if (p.value <= v) {
      p.value = v
      p.at = j
    }
  }
}

function trackMin(x: Float32Array, p: Peak, i: number, look: number) {
  if (p.at === i - 1) {
    p.value = 100_000
    for (let j = i; j < i + look; j++) {
      const v = j < x.length ? x[j] : 0
      if (v <= p.value) {
        p.value = v
        p.at = j
      }
    }
  } else {
    const j = i + look - 1
    const v = j < x.length ? x[j] : 0
    if (v <= p.value) {
      p.value = v
      p.at = j
    }
  }
}

/**
 * One side of a channel's level: the positive envelope follows the window's highest sample, the negative one the
 * lowest. It ramps up to a coming peak in a straight line and falls by the release factor otherwise.
 */
interface Side {
  level: number
  slope: number
  /** The last sample was an attack. The mono path picks a new release factor when it ends. */
  attacking: boolean
}

const newSide = (): Side => ({ level: 0, slope: 0, attacking: false })

/** An attack toward the window peak `p` at sample `i`. `sign` is 1 for the positive side and -1 for the negative. */
function attack(s: Side, p: Peak, i: number, sign: number, round: boolean) {
  const steps = Math.max(1, p.at - i + 1)
  const step = (p.value - s.level) / steps
  if (sign * step > sign * s.slope) s.slope = Math.fround(step)
  if (s.level === 0) s.level = p.value
  s.level = round ? Math.fround(s.slope + s.level) : s.slope + s.level
  s.attacking = true
}

/** Does the window peak lie beyond the side's level, so the side attacks? */
const rises = (s: Side, p: Peak, sign: number) => sign * p.value > sign * s.level

/** The level the gain is worked out from: the larger of the two sides. */
const levelOf = (pos: Side, neg: Side) => (-neg.level < pos.level ? pos.level : -neg.level)

/**
 * Hard Limiting in place, as Cool Edit runs it. Each channel's level ramps up to the loudest
 * sample in the look-ahead window and decays over the release time. Samples above the ceiling are scaled down to it,
 * then the whole selection is boosted. A selection of fewer than two samples is left alone, as in Cool Edit.
 */
export function applyHardLimiting(data: Channels, params: HardLimitingSettings, sampleRate: number): Channels {
  const ch = data.length
  const frames = ch ? data[0].length : 0
  if (frames < 2 || ch > 2) return data
  const limitDb = clampTo(params.limitDb, HARD_LIMITING_RANGES.limitDb)
  const boostDb = clampTo(params.boostDb, HARD_LIMITING_RANGES.boostDb)
  const releaseMs = clampTo(params.releaseMs, HARD_LIMITING_RANGES.releaseMs)
  const look = Math.min(Math.max(Math.trunc(sampleRate * params.lookAheadMs * 0.001), LOOK_AHEAD_MIN), LOOK_AHEAD_MAX)
  const boost = Math.fround(10 ** (boostDb * 0.05))
  const ceiling = Math.fround((10 ** (limitDb * 0.05) * FULL_SCALE) / boost)
  let factor = Math.fround(releaseFactor(RELEASE_TARGET, sampleRate, releaseMs))
  const block = Math.max((Math.floor(BLOCK_BYTES / (ch * 4)) & ~15) >>> 0, 0x80)

  const x = data.map((c) => {
    const s = new Float32Array(c.length)
    for (let i = 0; i < c.length; i++) s[i] = c[i] * SCALE
    return s
  })
  const highs: Peak[] = x.map(() => ({ value: 0, at: -1 }))
  const lows: Peak[] = x.map(() => ({ value: 0, at: -1 }))
  const pos = x.map(newSide)
  const neg = x.map(newSide)
  const limit = (c: number, i: number, level: number) => {
    if (ceiling < level) x[c][i] = Math.fround((ceiling / level) * x[c][i])
  }

  for (let start = 0; start < frames; start += block) {
    const end = Math.min(start + block, frames)
    if (ch === 1) {
      // The mono path keeps the release factor at full precision for the block and picks a new one after each attack.
      let m = factor
      const release = (s: Side, level: number) => {
        if (s.attacking) {
          const ratio = ceiling <= level ? ceiling / level : RELEASE_BELOW_CEILING
          m = releaseFactor(ratio, sampleRate, releaseMs)
          s.attacking = false
        }
        s.slope = 0
        s.level = Math.fround(m * s.level)
      }
      for (let i = start; i < end; i++) {
        trackMax(x[0], highs[0], i, look)
        trackMin(x[0], lows[0], i, look)
        if (rises(pos[0], highs[0], 1)) attack(pos[0], highs[0], i, 1, true)
        else release(pos[0], pos[0].level)
        if (rises(neg[0], lows[0], -1)) attack(neg[0], lows[0], i, -1, true)
        else release(neg[0], -neg[0].level)
        limit(0, i, levelOf(pos[0], neg[0]))
      }
      factor = Math.fround(m)
    } else {
      // The right channel's negative side stays at full precision through the block.
      for (let i = start; i < end; i++) {
        for (let c = 0; c < 2; c++) {
          trackMax(x[c], highs[c], i, look)
          trackMin(x[c], lows[c], i, look)
        }
        for (let c = 0; c < 2; c++) {
          const round = c === 0
          if (rises(pos[c], highs[c], 1)) attack(pos[c], highs[c], i, 1, true)
          else {
            pos[c].level = Math.fround(factor * pos[c].level)
            pos[c].slope = 0
          }
          if (rises(neg[c], lows[c], -1)) attack(neg[c], lows[c], i, -1, round)
          else {
            neg[c].level = round ? Math.fround(factor * neg[c].level) : factor * neg[c].level
            neg[c].slope = 0
          }
        }
        let left = levelOf(pos[0], neg[0])
        let right = Math.fround(levelOf(pos[1], neg[1]))
        if (params.linkChannels) left = right = left > right ? left : right
        limit(0, i, left)
        limit(1, i, right)
      }
      neg[1].level = Math.fround(neg[1].level)
    }
    for (const s of x) for (let i = start; i < end; i++) s[i] = Math.fround(boost * s[i])
  }

  for (let c = 0; c < ch; c++) for (let i = 0; i < frames; i++) data[c][i] = x[c][i] / SCALE
  return data
}

// ---------- Preset strings ----------

/** Cool Edit's factory Hard Limiting presets: name, a version, limit, boost, look-ahead, release, then Link L/R. */
export const HARD_LIMITING_FACTORY_PRESETS: readonly string[] = [
  'Default Setting,15,-0.1,6,7,100,1',
  'Standard Master,15,-0.3,7,8,100,1',
  'Loud & Tight,15,-0.3,8,8,40,1',
]

const PRESET_TOKENS = 7

function presetNumber(token: string, what: string): number {
  const text = token.trim()
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Hard Limiting preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Hard Limiting preset string. */
export function parseHardLimitingPreset(text: string): { name: string; params: HardLimitingSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== PRESET_TOKENS)
    throw new Error('Bad Hard Limiting preset: not a Cool Edit preset string.')
  presetNumber(tokens[1], 'the version')
  return {
    name,
    params: {
      limitDb: presetNumber(tokens[2], 'the limit'),
      boostDb: presetNumber(tokens[3], 'the boost'),
      lookAheadMs: presetNumber(tokens[4], 'the look-ahead time'),
      releaseMs: presetNumber(tokens[5], 'the release time'),
      linkChannels: presetNumber(tokens[6], 'Link L/R') !== 0,
    },
  }
}
