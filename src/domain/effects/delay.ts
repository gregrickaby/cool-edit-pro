import type { Channels } from '../audio.ts'

/**
 * Cool Edit's Delay. Each mix is the delayed share in %, as the Mixing box shows it (100 = delayed only). The
 * preset strings store the other share, 100 minus this. Delays may be negative, down to -5000 ms.
 */
export interface DelaySettings {
  leftDelayMs: number
  leftMixPercent: number
  leftInvert: boolean
  rightDelayMs: number
  rightMixPercent: number
  rightInvert: boolean
}

export const delayDefaults: DelaySettings = {
  leftDelayMs: 120,
  leftMixPercent: 75,
  leftInvert: false,
  rightDelayMs: 180,
  rightMixPercent: 65,
  rightInvert: false,
}

/**
 * Mixes each channel with a delayed copy of itself, in place, and returns `data`. A mono file uses the left
 * settings. A negative delay moves both channels earlier by the more negative delay. Reads outside the audio are
 * silence. Audio with no frames or more than two channels is left alone.
 */
export function applyDelay(data: Channels, p: DelaySettings, sampleRate: number): Channels {
  const n = data[0]?.length ?? 0
  if (n === 0 || data.length > 2) return data
  let left = p.leftDelayMs
  let right = p.rightDelayMs
  let shift = 0
  if (left < 0 || right < 0) {
    const least = left < right ? left : right
    shift = Math.trunc(sampleRate * least * -0.001)
    left = Math.max(left - least, 0)
    right = Math.max(right - least, 0)
  }
  const sides = [
    { ms: left, mix: p.leftMixPercent, invert: p.leftInvert },
    { ms: right, mix: p.rightMixPercent, invert: p.rightInvert },
  ]
  data.forEach((ch, c) => {
    const { ms, mix, invert } = sides[c]
    const delay = Math.trunc(sampleRate * ms * 0.001)
    const dry = Math.fround(1 - mix * 0.01)
    const wet = Math.fround(1 - dry)
    const sign = invert ? -1 : 1
    const src = ch.slice()
    const at = (i: number) => (i >= 0 && i < n ? src[i] : 0)
    for (let i = 0; i < n; i++) ch[i] = dry * at(i + shift) + wet * (sign * at(i + shift - delay))
  })
  return data
}

/** Cool Edit's factory Delay presets: name, a version, then per side the delay in ms, the dry %, and Invert. */
export const DELAY_FACTORY_PRESETS: readonly string[] = [
  'Tunnel,3,26,60,0,23,60,0',
  'Spatial Left,2,0,0,0,1,0,0',
  'Spatial Right,2,1,0,0,0,0,0',
  'Spatial Echo,2,122,55,0,120,55,0',
  'Vocal Presence,3,50,10,0,53,15,0',
  'Vocal Presence 2,3,50,10,0,53,20,1',
  'Spatial Left 2,3,0,100,0,10,0,1',
  'Spatial Right 2,3,10,0,1,0,100,0',
  'Bounce,3,500,75,0,250,40,0',
  'Slap Back 1,3,100,75,0,360,30,0',
  'Slap Back 2,3,500,50,1,0,85,0',
  'Mono - Light Echo,3,180,80,0,0,0,0',
  'Mono - Repeater,3,120,35,0,0,0,0',
  'mono - Elvis,3,120,50,0,0,0,0',
  'Rich Double,3,83.3,49,0,66.7,47,1',
  'The Exorcist!,3,203.3,23,0,173.3,17,1',
  'Rich Room,3,110,76,0,126.7,77,1',
  'Stereo - Repeater,3,120,35,0,136.7,34,0',
  'stereo-Elvis,3,120,50,0,60,50,0',
  'Groovy SlapBack,3,120,75,0,180,65,0',
  'TapeSlap,3,50,80,0,100,60,1',
]

/** Reads a Cool Edit Delay preset string. */
export function parseDelayPreset(text: string): { name: string; params: DelaySettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== 8) throw new Error('Bad Delay preset: not a Cool Edit preset string.')
  const v = tokens.slice(1).map((t) => {
    const s = t.trim()
    const x = Number(s)
    if (s === '' || !Number.isFinite(x)) throw new Error('Bad Delay preset: every field must be a number.')
    return x
  })
  return {
    name,
    params: {
      leftDelayMs: v[1],
      leftMixPercent: 100 - v[2],
      leftInvert: v[3] !== 0,
      rightDelayMs: v[4],
      rightMixPercent: 100 - v[5],
      rightInvert: v[6] !== 0,
    },
  }
}
