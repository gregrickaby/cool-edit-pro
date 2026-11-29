// The view logic of the multitrack Wave Block Properties dialog (Cool Edit's dialog 209): the control ids and the
// scroll bar scales Cool Edit sets.

export const WAVE_BLOCK_ID = {
  close: 1,
  filename: 3535,
  path: 3525,
  timeOffset: 3524,
  hue: 3526,
  hueBar: 3296,
  mute: 3036,
  lockInTime: 3101,
  lockForPlayOnly: 3037,
  volume: 3325,
  volumeBar: 3297,
  pan: 3326,
  panBar: 3323,
  resampleNote: 3098,
} as const

/** The volume bar in hundredths of a dB: -48 dB at the bottom to +20 dB at the top, as Cool Edit sets it. */
export const VOLUME_RANGE = { min: -4800, max: 2000 } as const
/** The pan bar in tenths, left 100 to right 100. */
export const PAN_RANGE = { min: -1000, max: 1000 } as const
export const HUE_RANGE = { min: 0, max: 255 } as const

const clamp = (x: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, x))

export const volumeScroll = (db: number) => clamp(Math.round(db * 100), VOLUME_RANGE)
export const volumeFromScroll = (pos: number) => pos / 100
export const panScroll = (pan: number) => clamp(Math.round(pan * 10), PAN_RANGE)
export const panFromScroll = (pos: number) => pos / 10

/** A typed decimal number, or null when the text isn't one. */
export function readNumber(text: string): number | null {
  const t = text.trim()
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null
  const x = Number(t)
  return Number.isFinite(x) ? x : null
}

/** A typed hue: a whole number from 0 to 255, or null. */
export function readHue(text: string): number | null {
  const x = readNumber(text)
  return x !== null && Number.isInteger(x) && x >= HUE_RANGE.min && x <= HUE_RANGE.max ? x : null
}
