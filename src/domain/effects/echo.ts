import type { Channels } from '../audio.ts'

/**
 * Cool Edit's Echo. Decay is the share of each echo that comes back in the next one, and the initial volume is the
 * level of the first echo, both in %. `eqDb` is the Successive Echo Equalization, from the top band (0) down to the
 * lowest (7), applied again on every repeat. Lock makes the right delay follow the left one.
 * `continueBeyondSelection` is read by the session, which passes the audio up to the view end.
 */
export interface EchoSettings {
  leftDecayPercent: number
  leftDelayMs: number
  leftInitialPercent: number
  rightDecayPercent: number
  rightDelayMs: number
  rightInitialPercent: number
  echoBounce: boolean
  lockLeftRight: boolean
  continueBeyondSelection: boolean
  eqDb: number[]
}

export const echoDefaults: EchoSettings = {
  leftDecayPercent: 64,
  leftDelayMs: 283.016,
  leftInitialPercent: 25,
  rightDecayPercent: 64,
  rightDelayMs: 141.519,
  rightInitialPercent: 25,
  echoBounce: false,
  lockLeftRight: false,
  continueBeyondSelection: false,
  eqDb: [-4.3, -2.8, -1.8, -1, -0.4, -0.6, -0.6, -0.6],
}

const LEVELS = 7

/** Seven running means in cascade (2, 4, ..., 128 samples) with a gain on each band between them. */
class BandEq {
  private readonly rings = Array.from({ length: LEVELS }, (_, k) => new Float64Array(2 << k))
  private readonly sums = new Float64Array(LEVELS)
  private readonly at = new Int32Array(LEVELS)
  private readonly gains: readonly number[]

  constructor(gains: readonly number[]) {
    this.gains = gains
  }

  run(x: number): number {
    let prev = x
    let acc = 0
    for (let k = 0; k < LEVELS; k++) {
      const ring = this.rings[k]
      const j = this.at[k]
      this.sums[k] = this.sums[k] - ring[j] + prev
      ring[j] = prev
      this.at[k] = (j + 1) & (ring.length - 1)
      const mean = this.sums[k] * 2 ** -(k + 1)
      const band = (prev - mean) * this.gains[k]
      acc = k === 0 ? band : band + acc
      prev = mean
    }
    return prev * this.gains[LEVELS] + acc
  }
}

/**
 * Adds recursive echoes to each channel, in place, and returns `data`. Frames from `selectionFrames` on are the
 * audio after the selection: they get echoes but don't feed new ones. A mono file uses the left settings. Audio
 * with no frames and more than two channels are left alone. A run shorter than the longest delay throws
 * `ECHO_TOO_SHORT`, as Cool Edit refuses it; the right delay counts for mono too, unless Lock is on.
 */
/** Cool Edit's refusal when the run is shorter than the longest delay. */
export const ECHO_TOO_SHORT = 'Echo: select more audio than the longest delay.'

export function applyEcho(
  data: Channels,
  p: EchoSettings,
  sampleRate: number,
  selectionFrames = data[0]?.length ?? 0,
): Channels {
  const n = data[0]?.length ?? 0
  if (n === 0 || data.length > 2) return data
  const leftSamples = sampleRate * (p.leftDelayMs * 0.001)
  const left = leftSamples <= 1.01 ? 1 : Math.trunc(leftSamples)
  const right = p.lockLeftRight ? left : Math.trunc(sampleRate * (p.rightDelayMs * 0.001))
  if (n < Math.max(left, right)) throw new Error(ECHO_TOO_SHORT)
  const gains = p.eqDb.map((db) => Math.pow(10, db * 0.05))
  const eqOn = gains.some((g) => g !== 1)
  const decay = [p.leftDecayPercent * 0.01, p.rightDecayPercent * 0.01]
  const initial = [p.leftInitialPercent * 0.01, p.rightInitialPercent * 0.01]

  if (data.length === 1) {
    const ch = data[0]
    const ring = new Float64Array(left)
    const eq = new BandEq(gains)
    let j = 0
    for (let i = 0; i < n; i++) {
      const x = ch[i]
      let e = ring[j] * decay[0]
      if (eqOn) e = eq.run(e)
      ring[j] = i < selectionFrames ? e + x : e
      j = j + 1 === left ? 0 : j + 1
      ch[i] = e * initial[0] + x
    }
    return data
  }

  const lengths = [left, Math.max(right, 1)]
  const rings = lengths.map((len) => new Float64Array(len))
  const eqs = [new BandEq(gains), new BandEq(gains)]
  const at = [0, 0]
  const next = [0, 0]
  for (let i = 0; i < n; i++) {
    const feed = i < selectionFrames
    for (let c = 0; c < 2; c++) {
      const x = data[c][i]
      let e = rings[c][at[c]] * decay[c]
      if (eqOn) e = eqs[c].run(e)
      next[c] = feed ? x * initial[c] + e : e
      data[c][i] = e + x
    }
    const [a, b] = p.echoBounce ? [next[1], next[0]] : next
    rings[0][at[0]] = a
    rings[1][at[1]] = b
    for (let c = 0; c < 2; c++) at[c] = at[c] + 1 === lengths[c] ? 0 : at[c] + 1
  }
  return data
}

/**
 * Cool Edit's factory Echo presets: name, a version, left decay, left delay, both initial volumes, Echo Bounce, the
 * 8 EQ values, then optionally right decay, right delay, and Lock.
 */
export const ECHO_FACTORY_PRESETS: readonly string[] = [
  'Auditorium,3,41,98,100,100,0,-0.2,0,-1.4,-2.8,-5.3,-1.2,-7.2,-1.6',
  'Drain Pipe,3,69,122,100,100,0,-2.3,-0.9,0,0,0,-1.2,-3,-1.8',
  'Shower,3,60,28,100,68,0,-8.8,-7.4,-4.6,-3.5,-1.8,0,-3.7,-7.6',
  'Canyon,3,36,806,100,68,0,-8.8,0,-3.2,-8.8,-11.5,-13.4,-14.3,-15',
  'Old Time Radio,3,97,1,100,77,0,-7.4,0,-1.7,-2.8,-4.6,-7.6,-10.2,-12.7',
  'Robotic,3,96,2.4,100,100,0,0,0,0,0,0,0,0,0',
  'Small Room,3,50,10,100,100,0,0,0,0,0,0,0,0,0',
  'Light Echo Hall,3,90,205,25,25,0,0,0,0,0,0,0,0,0',
  "1950's Style Echo,3,57,137,79,100,0,-6.5,-2.5,-1.2,0,0,0,0,-2.8",
  'Stereo Vocals 1,3,73,10,100,100,0,-3.2,0,-0.9,-0.3,-2.2,-5.9,-11.5,-15,36,168',
  'Stereo Whispers,3,97,380,50,40,1,0,-9.9,-12.5,-15,-15,-15,-15,-15,97,180',
  'Stereo Vocals 2,3,60,205,50,50,0,0,0,0,0,0,0,0,0,45,205',
  'Pink,3,32,108,53,46,0,0,0,0,0,0,0,0,0,58,216',
  'Mono Vocals 1,3,45,180,60,50,0,0,0,0,0,0,0,0,0,45,205',
  'Mono Vocals 2,3,31,383,45,50,0,0,0,0,0,0,0,0,0,45,205',
  'Midtones Following,3,50,800,60,60,0,-15,-15,-15,0,-15,-15,-15,-15,50,800',
  'Cheap Springs!,3,90,85,25,25,0,0,0,0,0,0,0,0,0,90,96',
  'Taj Mahal,3,32,261,68,60,0,0,0,0,0,0,0,0,0,58,306',
  "'50s Sheen!,3,44,170,40,43,1,0,0,0,0,0,0,0,0,48,187",
  'RhythmicTapeSlap,3,64,283.016,25,25,0,-4.3,-2.8,-1.8,-1,-0.4,-0.6,-0.6,-0.6,64,141.519,0',
]

/** Reads a Cool Edit Echo preset string. Without right decay and delay, the right side copies the left. */
export function parseEchoPreset(text: string): { name: string; params: EchoSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || ![15, 17, 18].includes(tokens.length)) {
    throw new Error('Bad Echo preset: not a Cool Edit preset string.')
  }
  const v = tokens.slice(2).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Echo preset: every field must be a number.')
    return x
  })
  return {
    name,
    params: {
      leftDecayPercent: v[0],
      leftDelayMs: v[1],
      leftInitialPercent: v[2],
      rightDecayPercent: v[13] ?? v[0],
      rightDelayMs: v[14] ?? v[1],
      rightInitialPercent: v[3],
      echoBounce: v[4] !== 0,
      lockLeftRight: (v[15] ?? 0) !== 0,
      continueBeyondSelection: false,
      eqDb: v.slice(5, 13),
    },
  }
}
