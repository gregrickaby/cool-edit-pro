// Generate > Tones in Cool Edit's units: phases run in table units of 100000 per cycle, and samples are made on the
// 16-bit scale and divided by 32768 at the end.

import type { Channels } from '../audio.ts'

export type TonesFlavor = 'sine' | 'triangle' | 'square' | 'inverseSine'

/**
 * Generate writes new audio. Modulate multiplies the selection by the tone, Mix adds the tone to it, and Demodulate
 * divides the selection by the tone.
 */
export type TonesMode = 'generate' | 'modulate' | 'mix' | 'demodulate'

/** The settings that sweep from their initial values to their final ones over the duration. */
export interface TonesSweep {
  baseHz: number
  modulateByHz: number
  modulationHz: number
  /** Each component's level as a fraction, 0..1 (the dialog shows %). */
  amplitudes: readonly number[]
  /** Each component's frequency as a multiple of the base. */
  multipliers: readonly number[]
  /** Sine and Inverse Sine: the power; Triangle: the peak position in %; Square: the duty cycle in %. */
  characteristic: number
}

export interface TonesSettings extends TonesSweep {
  flavor: TonesFlavor
  /** With Lock on, the final settings are ignored and the initial ones hold for the whole duration. */
  locked: boolean
  final: TonesSweep
  durationSeconds: number
  volumeLeftDb: number
  volumeRightDb: number
  phaseDifferenceDeg: number
  /** Cycles a second the right channel's phase moves against the left one. */
  phaseChangeRate: number
  startPhaseDeg: number
  dcOffsetPercent: number
  logSweep: boolean
  mode: TonesMode
}

const SWEEP_DEFAULTS: TonesSweep = {
  baseHz: 440,
  modulateByHz: 0,
  modulationHz: 10,
  amplitudes: [1, 0, 0, 0, 0],
  multipliers: [1, 2, 3, 4, 5],
  characteristic: 1,
}

export const tonesDefaults: TonesSettings = {
  ...SWEEP_DEFAULTS,
  flavor: 'sine',
  locked: true,
  final: SWEEP_DEFAULTS,
  durationSeconds: 10,
  volumeLeftDb: -6,
  volumeRightDb: -6,
  phaseDifferenceDeg: 0,
  phaseChangeRate: 0,
  startPhaseDeg: 0,
  dcOffsetPercent: 0,
  logSweep: false,
  mode: 'generate',
}

const COMPONENTS = 5
const TABLE = 100000
const MAX_STEP = 50000
const SCALE = 32767
const OUT_SCALE = 32768
const MIN_BASE_HZ = 1e-8
const MIN_STEP = 0.01
const TWO_PI = 6.283185307179586
const INVERSE_SINE_OFFSET = 0.267949
const DEMODULATE_FLOOR = 1e-4
const VOLUME_MIN_DB = -80
const AMPLITUDE_MAX = 1
const PHASE_MAX_DEG = 360

const FLAVORS: readonly TonesFlavor[] = ['sine', 'triangle', 'square', 'inverseSine']

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function clampSweep(s: TonesSweep): TonesSweep {
  return {
    ...s,
    amplitudes: Array.from({ length: COMPONENTS }, (_, k) => clamp(s.amplitudes[k] ?? 0, 0, AMPLITUDE_MAX)),
    multipliers: Array.from({ length: COMPONENTS }, (_, k) => s.multipliers[k] ?? k + 1),
  }
}

/** Holds each setting to the dialog's limits: the volume and amplitude sliders, the phase slider and a duration of 0 or more. */
export function clampTones(s: TonesSettings): TonesSettings {
  return {
    ...s,
    ...clampSweep(s),
    final: clampSweep(s.final),
    durationSeconds: Math.max(0, s.durationSeconds),
    volumeLeftDb: clamp(s.volumeLeftDb, VOLUME_MIN_DB, 0),
    volumeRightDb: clamp(s.volumeRightDb, VOLUME_MIN_DB, 0),
    phaseDifferenceDeg: clamp(s.phaseDifferenceDeg, 0, PHASE_MAX_DEG),
  }
}

/** The number of frames the tone lasts, as Cool Edit counts it. */
export function tonesFrameCount(s: TonesSettings, sampleRate: number): number {
  return Math.max(0, Math.trunc(sampleRate * s.durationSeconds))
}

function shaped(s: number, c: number): number {
  if (c === 1) return s
  return s >= 0 ? s ** c : -((-s) ** c)
}

function wave(x: number, flavor: number, c: number): number {
  if (flavor === 0) return shaped(Math.sin(x * TWO_PI), c)
  if (flavor === 1) {
    const w = c * 0.005
    if (x < w) return x / w
    if (x >= 1 - w) return (x - (1 - w)) / w - 1
    return 1 - (x - w) / (0.5 - w)
  }
  if (flavor === 2) return x < c * 0.01 ? 1 : -1
  if (flavor === 3) return shaped((3 / (Math.sin(x * TWO_PI) + 2) - 2 + INVERSE_SINE_OFFSET) * 0.75, c)
  return 0
}

const frac = (v: number) => (v / TABLE) % 1

/** Holds Modulate By under the base, as Cool Edit does. */
function modulateBy(base: number, by: number): number {
  const max = Math.max(base * 0.99, base - 1)
  return by > max ? max : by
}

/**
 * Writes the tone into `data` from frame 0, generating, modulating, mixing or demodulating as `s.mode` says, and
 * returns the number of frames written. Modulate, Mix and Demodulate read the frames they replace. Channels shorter
 * than the tone get only what fits.
 */
export function applyTones(data: Channels, settings: TonesSettings, sampleRate: number): number {
  const s = clampTones(settings)
  const n = tonesFrameCount(s, sampleRate)
  if (n === 0 || data.length === 0) return n
  const fin = s.locked ? s : s.final
  const flavor = FLAVORS.indexOf(s.flavor)
  const base = Math.max(s.baseHz, MIN_BASE_HZ)
  const finalBase = s.locked ? base : Math.max(fin.baseHz, MIN_BASE_HZ)

  let character = s.characteristic
  if (flavor === 1 || flavor === 2) character = clamp(character, 0, 100)
  else character = clamp(character, 1e-5, 1e5)
  const characterStep = (fin.characteristic - character) / n

  const amps = Array.from({ length: COMPONENTS }, (_, k) => s.amplitudes[k] ?? 0)
  const ampSteps = amps.map((a, k) => (a - (fin.amplitudes[k] ?? 0)) / Math.max(n, 1))
  const ampsSweep = ampSteps.some((v) => v !== 0)
  const sum = () => {
    let t = 0
    for (const a of amps) t += a
    return t
  }
  let total = sum()
  const mults = Array.from({ length: COMPONENTS }, (_, k) => s.multipliers[k] ?? 0)
  const multSteps = mults.map((m, k) => ((fin.multipliers[k] ?? 0) - m) / n)

  const gains = [10 ** (s.volumeLeftDb * 0.05), 10 ** (s.volumeRightDb * 0.05)]
  const dc = s.dcOffsetPercent * 0.01
  const by = modulateBy(base, s.modulateByHz)
  const finalBy = modulateBy(finalBase, fin.modulateByHz)

  const start = (TABLE * base) / sampleRate
  const lo = Math.max(start, MIN_STEP)
  const hi = Math.max((TABLE * finalBase) / sampleRate, MIN_STEP)
  const logSpan = s.logSweep && lo !== hi ? Math.log10(hi / lo) : 0

  const phases = Array.from({ length: COMPONENTS }, () => (TABLE * s.startPhaseDeg) / 360)
  let offset = (TABLE * s.phaseDifferenceDeg) / 360
  const offsetStep = (TABLE * s.phaseChangeRate) / sampleRate

  let modPhase = 0
  let modStep = (s.modulationHz / sampleRate) * TWO_PI
  const modStepInc = ((fin.modulationHz / sampleRate) * TWO_PI - modStep) / n
  const depthOf = (b: number, m: number) => (((b + m) * TABLE) / sampleRate - ((b - m) * TABLE) / sampleRate) * 0.5
  let depth = depthOf(base, by)
  const depthStep = (depthOf(finalBase, finalBy) - depth) / n

  let cur = start
  let lin = start
  const linStep = (hi - start) / n

  const stereo = data.length > 1
  const frames = Math.min(n, ...data.map((ch) => ch.length))
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < (stereo ? 2 : 1); c++) {
      const ch = data[c]
      let v = 0
      for (let k = 0; k < COMPONENTS; k++) {
        if (amps[k] !== 0) v += wave(frac(c === 0 ? phases[k] : offset + phases[k]), flavor, character) * amps[k]
      }
      const g = gains[c]
      const input = ch[i]
      let out: number
      if (total === 0) out = dc / OUT_SCALE
      else if (s.mode === 'modulate') out = ((g / total) * v + dc) * input
      else if (s.mode === 'mix') out = (((g / total) * v + dc) * SCALE + input * OUT_SCALE) / OUT_SCALE
      else if (s.mode === 'demodulate') out = v === 0 || Math.abs(v) < DEMODULATE_FLOOR ? 0 : ((input / v) * g) / total
      else out = (((g / total) * v + dc) * SCALE) / OUT_SCALE
      ch[i] = out
    }
    if (stereo) offset += offsetStep

    for (let k = 0; k < COMPONENTS; k++) phases[k] += Math.min(cur * mults[k], MAX_STEP)
    character += characterStep
    modPhase += modStep
    modStep += modStepInc
    if (modStep !== 0 || modStepInc !== 0 || linStep !== 0) {
      cur = Math.sin(modPhase) * depth + lin
      if (logSpan !== 0) cur = 10 ** (((cur - lo) / (hi - lo)) * logSpan) * lo
    }
    lin += linStep
    depth += depthStep
    for (let k = 0; k < COMPONENTS; k++) mults[k] += multSteps[k]
    if (ampsSweep) {
      for (let k = 0; k < COMPONENTS; k++) amps[k] -= ampSteps[k]
      total = sum()
    }
  }
  return n
}

/** Cool Edit's four factory presets, as its preset strings: name, version 3, then the saved fields in block order. */
export const TONES_FACTORY_PRESETS: readonly string[] = [
  'A 440 (default),3,0,440,0,1,0.69,0.69,15,1,0,0,0,0,1,0,0,0,0,1,440,1,876544000,0,1,1,2,3,4,5,1,2,3,4,5,0',
  'Bell,3,0,220,2,1.5,0.68,0.68,15,1,0.28,0.14,0.22,0.39,1,0,0,0,0,0,220,1,181338112,2,0,1,1.02,0.98,4,7,1,1.05,1.03,4.02,7,0',
  'Chord,3,0,220,0,1,0.68,0.68,33,1,0.08,0.29,0.52,0.74,1,0.75,0.51,0.27,0.05,0,220,1,917438464,0,1,1,1.259,1.498,2,2.52,1,1.259,1.498,2,2.52,1',
  'Out Of Control,3,0,440,1,1,0.68,0.68,65,1,0,0,0,0,1,0.38,0.38,0.38,0.38,0,440,1,226426880,100,10,1,1,1,1,1,1,1.03,8,10,30,2',
]

const PRESET_FIELDS = 34
const OLD_FLAVORS: readonly TonesFlavor[] = [
  'sine',
  'triangle',
  'square',
  'triangle',
  'sine',
  'inverseSine',
  'inverseSine',
  'sine',
  'inverseSine',
]
const OLD_CHARACTERISTICS: readonly number[] = [1, 50, 50, 100, 2, 1, 2, 3, 3]

/** Presets hold the volume as a gain; the dialog shows it in tenths of a dB, rounded toward 0. */
const presetDb = (gain: number) => Math.trunc(200 * Math.log10(gain)) * 0.1

/**
 * Reads a Tones preset string. The strings don't hold the duration, Demodulate, the start phase, the DC offset or Log
 * Sweep, so those come from `current`. Their flavor index is the old nine-item list, which maps
 * to a flavor and a characteristic. Their mode field never holds a mode, so they generate.
 */
export function parseTonesPreset(
  text: string,
  current: TonesSettings = tonesDefaults,
): { name: string; params: TonesSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  const v = tokens.slice(2).map(Number)
  if (!name || tokens[1] !== '3' || v.length < PRESET_FIELDS || v.some((x) => !Number.isFinite(x))) {
    throw new Error(`Not a Tones preset: ${name}`)
  }
  const old = Math.trunc(v[0])
  const flavor = OLD_FLAVORS[old] ?? 'sine'
  const characteristic = OLD_CHARACTERISTICS[old] ?? 1
  return {
    name,
    params: clampTones({
      ...current,
      flavor,
      characteristic,
      baseHz: v[1],
      modulateByHz: v[2],
      modulationHz: v[3],
      volumeLeftDb: presetDb(v[4]),
      volumeRightDb: presetDb(v[5]),
      phaseDifferenceDeg: v[6],
      amplitudes: v.slice(7, 12),
      locked: v[17] !== 0,
      final: {
        baseHz: v[18],
        modulateByHz: v[21],
        modulationHz: v[22],
        amplitudes: v.slice(12, 17),
        multipliers: v.slice(28, 33),
        characteristic,
      },
      multipliers: v.slice(23, 28),
      phaseChangeRate: v[33],
      mode: 'generate',
    }),
  }
}
