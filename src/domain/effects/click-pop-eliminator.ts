/**
 * Click/Pop Eliminator: finds clicks with the detector, rebuilds each run with the filler, and repeats in passes.
 * Samples are full scale 1.0.
 *
 * Cool Edit reads max(391, FFT size + 1) frames past each end of the selection. This code gets only the selection's
 * channels, so it reads 0 there, and runs near a selection that stops inside a file can differ.
 */

import { clickThresholdAt, clickThresholdTables, detectClicks } from './click-pop-detector.ts'
import { fillClick } from './click-pop-filler.ts'

export interface ClickPopEliminatorSettings {
  /** Detect thresholds at the max, average and min signal levels (1..150). */
  maxDetect: number
  avgDetect: number
  minDetect: number
  /** Reject thresholds at the same levels (1..150). */
  maxReject: number
  avgReject: number
  minReject: number
  /** The three signal levels, in dB (-120..10). They must differ. */
  maxThresholdDb: number
  avgThresholdDb: number
  minThresholdDb: number
  /** FFT size of the fill, in samples, when FFT Auto is off. */
  fftSize: number
  fftAuto: boolean
  /** Extra samples filled past each side of a run. */
  popOversamples: number
  /** Quiet samples that end a run. */
  runSize: number
  secondLevel: boolean
  multiplePass: boolean
  passes: number
  bigPops: boolean
  bigPopsLevel: number
  smoothCrackle: boolean
  /** Saved for Smooth Light Crackle's dialog; mode 0 doesn't read them. */
  sensitivity: number
  discrimination: number
  pulseTrain: boolean
  linkChannels: boolean
  /** Saved but has no effect, as in Cool Edit. */
  keepOnlyClicks: boolean
}

export const CLICK_POP_ELIMINATOR_DEFAULTS: ClickPopEliminatorSettings = {
  maxDetect: 30,
  avgDetect: 15,
  minDetect: 12,
  maxReject: 40,
  avgReject: 28,
  minReject: 18,
  maxThresholdDb: -12,
  avgThresholdDb: -24,
  minThresholdDb: -50,
  fftSize: 32,
  fftAuto: true,
  popOversamples: 12,
  runSize: 10,
  secondLevel: true,
  multiplePass: true,
  passes: 8,
  bigPops: true,
  bigPopsLevel: 60,
  smoothCrackle: true,
  sensitivity: 14,
  discrimination: 20,
  pulseTrain: false,
  linkChannels: false,
  keepOnlyClicks: false,
}

/**
 * The next size at or above `x` that is even and has no prime factor above 13, with at most one 3, one 11 and one
 * 13. Sizes up to 3 never pass, so they round to 4.
 */
export function clickFftSize(x: number): number {
  for (let n = Math.trunc(x); ; n++) {
    let rest = n
    let ok = true
    let even = false
    let threes = 0
    let elevens = 0
    let thirteens = 0
    const bound = Math.trunc((n + 1) / 2)
    let done = false
    for (let f = 2; f <= bound; f++) {
      if (rest % f === 0) {
        if (f === 2) even = true
        else if (f !== 3 && f !== 5 && f !== 7 && f !== 11 && f !== 13) {
          ok = false
          done = true
          break
        }
        rest = Math.trunc(rest / f)
        if (f === 3) threes++
        else if (f === 11) elevens++
        else if (f === 13) thirteens++
        f--
      }
      if (rest === 1) {
        done = true
        break
      }
    }
    if (!done && rest !== 1) ok = false
    if (!even || thirteens > 1 || elevens > 1) ok = false
    if (threes < 2 && ok) return n
  }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Holds each setting to the dialog's limits, and rounds the FFT size up as the dialog does. */
export function clampClickPopEliminator(p: ClickPopEliminatorSettings): ClickPopEliminatorSettings {
  return {
    ...p,
    maxDetect: clamp(p.maxDetect, 1, 150),
    avgDetect: clamp(p.avgDetect, 1, 150),
    minDetect: clamp(p.minDetect, 1, 150),
    maxReject: clamp(p.maxReject, 1, 150),
    avgReject: clamp(p.avgReject, 1, 150),
    minReject: clamp(p.minReject, 1, 150),
    maxThresholdDb: clamp(p.maxThresholdDb, -120, 10),
    avgThresholdDb: clamp(p.avgThresholdDb, -120, 10),
    minThresholdDb: clamp(p.minThresholdDb, -120, 10),
    fftSize: clickFftSize(clamp(Math.trunc(p.fftSize), 8, 4096)),
    popOversamples: Math.trunc(clamp(p.popOversamples, 0, 300)),
    runSize: Math.trunc(clamp(p.runSize, 0, 1000)),
    passes: Math.trunc(clamp(p.passes, 1, 32)),
    bigPopsLevel: clamp(p.bigPopsLevel, 30, 200),
    sensitivity: clamp(p.sensitivity, 4, 50),
    discrimination: clamp(p.discrimination, 2, 100),
  }
}

export interface ClickPopEliminatorResult {
  output: Float32Array[]
  corrected: number
  rejected: number
  /** Corrected runs that were big pops. */
  bigCorrected: number
}

const BUFFER = 0x3000
const OVERLAP = 0x600
const STEP = BUFFER - OVERLAP
const MARGIN = 391
const RING = 35
const LIST_MAX = 0x180

interface ListEntry {
  start: number
  end: number
  ch: number
  pass: number
}

/** The runs seen so far in a block: rejected ones are retried on later passes, fixed ones are never retried. */
class ClickList {
  private entries: ListEntry[] = []

  clear(): void {
    this.entries = []
  }

  /** Whether the run was rejected on the previous pass; if so, it is marked as seen on this one. */
  seen(start: number, end: number, ch: number, pass: number): boolean {
    for (const e of this.entries) {
      if (e.start === start && e.end === end && e.ch === ch && e.pass === pass - 1) {
        e.pass = pass
        return true
      }
    }
    return false
  }

  addRejected(start: number, end: number, ch: number, pass: number): void {
    const entry = { start, end, ch, pass }
    if (pass > 1) {
      const k = this.entries.findIndex((e) => e.pass < pass - 1)
      if (k >= 0) {
        this.entries[k] = entry
        return
      }
    }
    if (this.entries.length < LIST_MAX) this.entries.push(entry)
  }

  markFixed(start: number, end: number): void {
    let lo = start - 256
    if (lo < 0 && lo > -10000) lo = 0
    const hi = (end + 256) >>> 0
    const ulo = lo >>> 0
    for (const e of this.entries) {
      if (e.start >>> 0 <= hi && ulo <= e.end >>> 0) {
        e.pass = -2
        e.ch = 2
      }
    }
  }
}

interface ChannelState {
  counter: number
  runStart: number
  runLength: number
  peak: number
  big: boolean
  smoothed: number
}

/** Removes clicks and pops from `channels`, one or two arrays at full scale. */
export function applyClickPopEliminator(
  channels: readonly Float32Array[],
  sampleRate: number,
  settings: ClickPopEliminatorSettings,
): ClickPopEliminatorResult {
  const p = clampClickPopEliminator(settings)
  if (p.maxThresholdDb === p.avgThresholdDb || p.minThresholdDb === p.avgThresholdDb || p.minThresholdDb === -120) {
    throw new Error('Click/Pop Eliminator: the three threshold levels must differ.')
  }
  const tables = clickThresholdTables(p)
  const count = channels.length
  const frames = count ? channels[0].length : 0
  const output = channels.map((c) => Float32Array.from(c))
  const result = { output, corrected: 0, rejected: 0, bigCorrected: 0 }
  if (frames === 0) return result

  const selStart = 0
  const selEnd = frames - 1
  const readWidth = p.fftAuto ? 1024 : p.fftSize
  const readStart = Math.min(selStart - MARGIN, selStart - readWidth - 1)
  const readEnd = Math.max(selEnd + MARGIN, selEnd + 1 + readWidth)
  const stereo = count > 1

  const buf = channels.map(() => new Float32Array(BUFFER))
  const scaled = channels.map(() => new Float32Array(BUFFER))
  const read = (pos: number, into: number, n: number) => {
    for (let ch = 0; ch < count; ch++) {
      const src = channels[ch]
      for (let i = 0; i < n; i++) {
        const f = pos + i
        buf[ch][into + i] = f >= 0 && f < frames ? src[f] : 0
      }
    }
  }
  const write = (bufStart: number, n: number) => {
    for (let ch = 0; ch < count; ch++) {
      for (let i = 0; i < n; i++) {
        const f = bufStart + i
        if (f >= 0 && f < frames) output[ch][f] = buf[ch][i]
      }
    }
  }

  const list = new ClickList()
  const ring = new Float64Array(RING)
  let ringIdx = 0
  const state: ChannelState[] = [0, 1].map(() => ({
    counter: 0,
    runStart: 0,
    runLength: 0,
    peak: 0,
    big: false,
    smoothed: 20,
  }))
  const maxPasses = p.multiplePass ? p.passes : 1

  let remaining = readEnd - readStart + 1
  let bufStart = readStart
  let length = Math.min(remaining, BUFFER)
  read(readStart, 0, length)
  remaining -= length
  let first = true

  for (;;) {
    if (!first) {
      const n = Math.min(remaining, STEP)
      read(bufStart + OVERLAP, OVERLAP, n)
      remaining -= n
      length = n + OVERLAP
    }
    first = false
    list.clear()

    for (let pass = 0; ; pass++) {
      const before = result.corrected
      for (let ch = 0; ch < count; ch++) {
        for (let i = 0; i < BUFFER; i++) scaled[ch][i] = buf[ch][i] * 32768
      }
      const { detect, level } = detectClicks(scaled, 0, length, sampleRate, {
        pulseTrain: p.pulseTrain,
        linkChannels: p.linkChannels,
      })
      ring.fill(100)
      state[0].smoothed = 20
      state[1].smoothed = 20

      const repair = (ch: number, s: ChannelState, abs: number, lev: number) => {
        const runEnd = abs - s.runLength + 1
        const q = Math.trunc(p.popOversamples / 4)
        const fillStart = s.runStart - q - (stereo ? 0 : 2)
        const fillEnd = p.popOversamples - q + runEnd
        s.counter = 0
        if (stereo) {
          if (!(readStart + 10 < s.runStart && runEnd < readEnd - 4)) return
        } else if (s.runStart >>> 0 <= 10) return
        if (fillEnd <= fillStart) return
        let fft = p.fftSize
        if (p.fftAuto || s.big) {
          fft = clickFftSize(Math.trunc((fillEnd - fillStart + 1) * (s.big ? 0.5 : 3.5)))
        }
        fft = clamp(fft, 16, 1024)
        if (
          !(
            s.runStart - fft > readStart &&
            fft + runEnd < readEnd &&
            (fillEnd - fillStart) >>> 0 < 5000 &&
            runEnd - s.runStart > (p.smoothCrackle ? 0 : 1)
          )
        ) {
          return
        }
        let rej = clamp(clickThresholdAt(tables.reject, lev), 2, 150)
        if (stereo && ch === 0) {
          if (s.peak > 1950) rej = 2
          else rej -= Math.min(rej * 0.45, 4 * s.peak ** 0.25)
        } else rej -= s.peak * 0.15
        let lo = s.big ? fillStart : fillStart - MARGIN
        lo = Math.min(lo, fillStart - fft - 1)
        let hi = s.big ? fillEnd : fillEnd + MARGIN
        hi = Math.max(hi, fft + 1 + fillEnd)
        if (
          lo >= bufStart &&
          hi < length + bufStart &&
          s.runStart >= selStart &&
          runEnd <= selEnd &&
          (pass === 0 || !list.seen(s.runStart, runEnd, ch, pass))
        ) {
          const verify =
            p.secondLevel && !s.big
              ? { runStartFrame: s.runStart - bufStart, runEndFrame: runEnd - bufStart, rejectThreshold: rej }
              : undefined
          if (fillClick(buf[ch], fillStart - bufStart, fillEnd - bufStart, fft, verify)) {
            result.corrected++
            list.markFixed(s.runStart, runEnd)
            if (s.big) result.bigCorrected++
          } else {
            list.addRejected(s.runStart, runEnd, ch, pass)
            result.rejected++
          }
        }
        s.big = false
        s.peak = 0
      }

      for (let n = 0; n < length; n++) {
        const abs = bufStart + n
        for (let ch = 0; ch < count; ch++) {
          const s = state[ch]
          const lev = level[ch][n]
          let d = detect[ch][n]
          let oldest = 100
          if (!stereo) {
            ring[ringIdx] = lev
            ringIdx = (ringIdx + 1) % RING
            oldest = ring[ringIdx]
          }
          const thr = clamp(clickThresholdAt(tables.detect, lev), 6, 150)
          if (p.bigPops && 3 * lev - oldest + 64 > p.bigPopsLevel) {
            d = state[0].smoothed + 2000
            if (!s.big) {
              s.big = true
              s.runStart = abs - RING
              s.counter = p.runSize
              s.runLength = p.runSize
            }
          }
          s.smoothed = thr * 0.1 + s.smoothed * 0.9
          if (d > s.smoothed) {
            if (s.counter === 0) {
              s.runStart = abs
              s.runLength = p.runSize
            }
            if (d > s.peak) s.peak = d
            if (!stereo) s.smoothed *= 0.25
            s.counter = p.runSize
          } else if (s.counter > 1) {
            if (abs - s.runStart > 3 * p.runSize) {
              s.runLength = p.runSize - s.counter
              repair(ch, s, abs, lev)
            } else s.counter--
          } else if (s.counter === 1) repair(ch, s, abs, lev)
        }
      }
      if (result.corrected - before < 2 || pass + 1 >= maxPasses) break
    }

    if (length <= OVERLAP) break
    write(bufStart, length - OVERLAP)
    for (let ch = 0; ch < count; ch++) buf[ch].copyWithin(0, length - OVERLAP, length)
    bufStart += length - OVERLAP
    length = OVERLAP
    if (remaining <= 0) break
  }
  write(bufStart, length)
  return result
}

// ---------- Preset strings ----------

/**
 * Cool Edit's factory Click/Pop Eliminator presets: name, version 3, then the fields in `PRESET_KEYS` order. Fields a
 * string leaves off keep their defaults.
 */
export const CLICK_POP_ELIMINATOR_FACTORY_PRESETS: readonly string[] = [
  'Old Record - Quiet Audio,3,35,32,12,14,45,1,0,12,-15,-65,8,1,15,25,30,-40,1,45',
  'Constant Hiss and Crackle,3,10,32,5,8,22,0,1,6,-6,-20,2,1,9,8,25,-15,0,30',
  'Medium Amplitude Audio,3,35,32,12,20,40,1,1,12,-9,-50,2,1,18,28,25,-27,0,45',
  'Hiss + Lots of Clicks,3,30,32,12,10,40,1,1,12,-12,-50,8,1,18,15,28,-24,1,60,0,14,20,0',
]

type NumberKey = {
  [K in keyof ClickPopEliminatorSettings]: ClickPopEliminatorSettings[K] extends number ? K : never
}[keyof ClickPopEliminatorSettings]
type FlagKey = Exclude<keyof ClickPopEliminatorSettings, NumberKey>

/** `noSmooth` is Smooth Light Crackle inverted. */
const PRESET_KEYS: readonly (NumberKey | FlagKey | 'noSmooth')[] = [
  'maxDetect',
  'fftSize',
  'popOversamples',
  'runSize',
  'maxReject',
  'secondLevel',
  'multiplePass',
  'minDetect',
  'maxThresholdDb',
  'minThresholdDb',
  'passes',
  'fftAuto',
  'minReject',
  'avgDetect',
  'avgReject',
  'avgThresholdDb',
  'bigPops',
  'bigPopsLevel',
  'noSmooth',
  'sensitivity',
  'discrimination',
  'pulseTrain',
]

const REJECTS: Partial<Record<NumberKey, NumberKey>> = {
  maxReject: 'maxDetect',
  avgReject: 'avgDetect',
  minReject: 'minDetect',
}

/** Reads a Cool Edit Click/Pop Eliminator preset string. */
export function parseClickPopEliminatorPreset(text: string): { name: string; params: ClickPopEliminatorSettings } {
  const tokens = text.trim().split(',')
  const name = tokens[0].trim()
  if (!name || tokens.length < 3 || tokens.length > 2 + PRESET_KEYS.length || tokens[1].trim() !== '3') {
    throw new Error('Bad Click/Pop Eliminator preset: not a version 3 Cool Edit preset string.')
  }
  const params: ClickPopEliminatorSettings = { ...CLICK_POP_ELIMINATOR_DEFAULTS }
  tokens.slice(2).forEach((t, k) => {
    const s = t.trim()
    const v = Number(s)
    if (s === '' || !Number.isFinite(v)) {
      throw new Error(`Bad Click/Pop Eliminator preset: field ${k + 2} must be a number.`)
    }
    const key = PRESET_KEYS[k]
    if (key === 'noSmooth') params.smoothCrackle = v === 0
    else if (typeof CLICK_POP_ELIMINATOR_DEFAULTS[key] === 'boolean')
      (params as unknown as Record<string, unknown>)[key] = v !== 0
    else (params as unknown as Record<string, unknown>)[key] = v
  })
  for (const [reject, detect] of Object.entries(REJECTS) as [NumberKey, NumberKey][]) {
    if (params[reject] === -1) params[reject] = params[detect]
  }
  return { name, params }
}
