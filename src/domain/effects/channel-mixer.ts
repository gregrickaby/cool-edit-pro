import type { Channels } from '../audio.ts'

/**
 * Settings of Channel Mixer. Each new channel is an amount of the old left plus an amount of the old right.
 * Amounts are linear factors, so 1 is 100% and -1 subtracts the whole channel. Invert flips the new channel's sign.
 */
export interface ChannelMixerSettings {
  leftFromLeft: number
  leftFromRight: number
  rightFromLeft: number
  rightFromRight: number
  invertLeft: boolean
  invertRight: boolean
}

export const channelMixerDefaults: ChannelMixerSettings = {
  leftFromLeft: 1,
  leftFromRight: 0,
  rightFromLeft: 0,
  rightFromRight: 1,
  invertLeft: false,
  invertRight: false,
}

/** Amounts run from -1000% to 1000%. */
export const CHANNEL_MIXER_MAX_GAIN = 10

const limit = (v: number) => Math.fround(Math.min(Math.max(v, -CHANNEL_MIXER_MAX_GAIN), CHANNEL_MIXER_MAX_GAIN))

/**
 * Mixes the two channels in place. Each amount is clamped to +-10 and rounded to a 32-bit float, and each new
 * sample is rounded once. Nothing is clipped. Mono audio is left alone, since there's nothing to mix.
 */
export function mixChannels(data: Channels, params: ChannelMixerSettings): Channels {
  if (data.length !== 2) return data
  const [l, r] = data
  const ll = limit(params.leftFromLeft)
  const lr = limit(params.leftFromRight)
  const rl = limit(params.rightFromLeft)
  const rr = limit(params.rightFromRight)
  const signL = params.invertLeft ? -1 : 1
  const signR = params.invertRight ? -1 : 1
  for (let i = 0; i < l.length; i++) {
    const a = l[i]
    const b = r[i]
    l[i] = (a * ll + b * lr) * signL
    r[i] = (a * rl + b * rr) * signR
  }
  return data
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Channel Mixer presets: name, version, the new left's amounts of L and R and the new right's
 * amounts of L and R in percent, then Invert for the new left and the new right.
 */
export const CHANNEL_MIXER_FACTORY_PRESETS: readonly string[] = [
  'Swap Channels,3,0,100,100,0,0,0',
  'Average,3,50,50,50,50,0,0',
  'Inverted Average,3,50,50,50,50,0,1',
  'Both = Right,3,0,100,0,100,0,0',
  'Both = Left,3,100,0,100,0,0,0',
  'Vocal Cut,3,100,-100,-100,100,0,1',
  'No Mixing,3,100,0,0,100,0,0',
  'Full Mix,3,100,100,100,100,0,0',
  'Wider Stereo Field,3,100,-60,-60,100,0,0',
  'Wide Stereo Field,3,100,-30,-30,100,0,0',
  'LR to Mid-Side,3,50,50,50,-50,0,0',
  'Mid-Side to L-R,3,100,100,100,-100,0,0',
  'Pan Center Left,3,50,50,-50,50,0,0',
  'Pan Center Right,3,50,-50,50,50,0,0',
]

const PRESET_TOKENS = 8

function presetNumber(token: string, what: string): number {
  const text = token.trim()
  const v = Number(text)
  if (text === '' || !Number.isFinite(v)) throw new Error(`Bad Channel Mixer preset: ${what} must be a number.`)
  return v
}

/** Reads a Cool Edit Channel Mixer preset string: the name, a version, four amounts in percent, then two Invert flags. */
export function parseChannelMixerPreset(text: string): { name: string; params: ChannelMixerSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length !== PRESET_TOKENS)
    throw new Error('Bad Channel Mixer preset: not a Cool Edit preset string.')
  presetNumber(tokens[1], 'the version')
  const [leftFromLeft, leftFromRight, rightFromLeft, rightFromRight] = [
    'left from left',
    'left from right',
    'right from left',
    'right from right',
  ].map((what, i) => presetNumber(tokens[2 + i], what) * 0.01)
  return {
    name,
    params: {
      leftFromLeft,
      leftFromRight,
      rightFromLeft,
      rightFromRight,
      invertLeft: presetNumber(tokens[6], 'Invert left') !== 0,
      invertRight: presetNumber(tokens[7], 'Invert right') !== 0,
    },
  }
}
