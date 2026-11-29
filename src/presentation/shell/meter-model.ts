// The level meter's pure rules: dB range mapping, scale ticks, colored segments, peak hold, clip latch, and saved options.

import { meterFraction } from '../waveform.ts'

export const METER_RANGES = [120, 90, 75, 60, 45, 30] as const
export type MeterRange = (typeof METER_RANGES)[number]
export type PeakMode = 'dynamic' | 'static'

export interface MeterOptions {
  rangeDb: MeterRange
  peakMode: PeakMode
  showValleys: boolean
  /** Whether the meters move during playback and recording. Monitoring always shows them. */
  showOnPlayRecord: boolean
}

export const DEFAULT_METER_OPTIONS: MeterOptions = {
  rangeDb: 60,
  peakMode: 'dynamic',
  showValleys: false,
  showOnPlayRecord: true,
}

/** How long a peak or valley marker sticks before it follows the level again, in milliseconds. */
export const PEAK_HOLD_MS = 1500

/** The level where the bar turns yellow, then red, in dBFS. */
const YELLOW_DB = -6
const RED_DB = -2

/** Tick spacing on the dB scale, by range, in dB. */
const TICK_STEP_DB: Record<MeterRange, number> = { 120: 10, 90: 6, 75: 5, 60: 3, 45: 3, 30: 2 }

export interface ScaleTick {
  db: number
  label: string
  fraction: number
}

export interface MeterSegment {
  color: 'green' | 'yellow' | 'red'
  /** Bar positions, 0 at the floor and 1 at 0 dB. */
  from: number
  to: number
}

/** Linear amplitude (1 is full scale) to dBFS. Silence is -Infinity. */
export function ampToDb(amp: number): number {
  return amp > 0 ? 20 * Math.log10(amp) : -Infinity
}

/** Where a linear amplitude sits on the bar for a range in dB, from 0 to 1. */
export function meterPosition(amp: number, rangeDb: number): number {
  return meterFraction(ampToDb(amp), rangeDb)
}

/** The dB scale under the bar. The first label is the unit, as in Cool Edit. */
export function scaleTicks(rangeDb: MeterRange): ScaleTick[] {
  const step = TICK_STEP_DB[rangeDb]
  const ticks: ScaleTick[] = []
  for (let db = -rangeDb; db <= 0; db += step) {
    ticks.push({ db, label: db === -rangeDb ? 'dB' : String(db), fraction: meterFraction(db, rangeDb) })
  }
  return ticks
}

/** The green, yellow, and red parts of the bar, in order. Parts that fall off a short range are dropped. */
export function meterSegments(rangeDb: MeterRange): MeterSegment[] {
  const yellow = meterFraction(YELLOW_DB, rangeDb)
  const red = meterFraction(RED_DB, rangeDb)
  return (
    [
      { color: 'green', from: 0, to: yellow },
      { color: 'yellow', from: yellow, to: red },
      { color: 'red', from: red, to: 1 },
    ] as const
  ).filter((s) => s.to > s.from)
}

/** One meter channel. Levels are linear amplitudes. */
export interface ChannelState {
  level: number
  peak: number
  peakAtMs: number
  /** The quietest level since the last reset, or null before the first reading. */
  valley: number | null
  valleyAtMs: number
  clipped: boolean
}

export function newChannel(): ChannelState {
  return { level: 0, peak: 0, peakAtMs: 0, valley: null, valleyAtMs: 0, clipped: false }
}

/** Feeds one reading, a linear peak amplitude, at a time in ms. Returns a new state. */
export function stepChannel(state: ChannelState, amp: number, nowMs: number, mode: PeakMode): ChannelState {
  let { peak, peakAtMs, valley, valleyAtMs } = state
  const expired = (at: number) => mode === 'dynamic' && nowMs - at >= PEAK_HOLD_MS
  if (amp >= peak || expired(peakAtMs)) {
    peak = amp
    peakAtMs = nowMs
  }
  if (valley === null || amp <= valley || expired(valleyAtMs)) {
    valley = amp
    valleyAtMs = nowMs
  }
  return { level: amp, peak, peakAtMs, valley, valleyAtMs, clipped: state.clipped || amp >= 1 }
}

/** Resets the markers and the clip light. */
export function clearChannel(state: ChannelState): ChannelState {
  return { ...newChannel(), level: state.level }
}

export function serializeMeterOptions(options: MeterOptions): string {
  return JSON.stringify(options)
}

/** Reads saved options. Any field that is missing or invalid keeps its default. */
export function parseMeterOptions(json: string | null): MeterOptions {
  if (!json) return DEFAULT_METER_OPTIONS
  try {
    const data: unknown = JSON.parse(json)
    if (typeof data !== 'object' || data === null) return DEFAULT_METER_OPTIONS
    const d = data as Record<string, unknown>
    const range = METER_RANGES.find((r) => r === d.rangeDb)
    return {
      rangeDb: range ?? DEFAULT_METER_OPTIONS.rangeDb,
      peakMode: d.peakMode === 'static' || d.peakMode === 'dynamic' ? d.peakMode : DEFAULT_METER_OPTIONS.peakMode,
      showValleys: typeof d.showValleys === 'boolean' ? d.showValleys : DEFAULT_METER_OPTIONS.showValleys,
      showOnPlayRecord:
        typeof d.showOnPlayRecord === 'boolean' ? d.showOnPlayRecord : DEFAULT_METER_OPTIONS.showOnPlayRecord,
    }
  } catch {
    return DEFAULT_METER_OPTIONS
  }
}
