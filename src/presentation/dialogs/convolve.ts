// Digital Convolution (convolve/100). The impulse is built here: Add Sel. adds the selection, Add Echo adds a tick
// or a band-passed echo, Mono and Stereo convert it, Clear empties it, and Load and Save read and write `.imp`
// files. The impulse, its file name and the fields stay for the session, whichever way the dialog closes, as in
// Cool Edit. Convolve/555 holds the same controls without the button column, so only 100 is shown.

import { errorText } from '../../domain/error-text.ts'
import type { Channels } from '../../domain/audio.ts'
import {
  addConvolutionEcho,
  addConvolutionSelection,
  CONVOLUTION_MAX_FIR,
  CONVOLUTION_MAX_IMPULSE_FRAMES,
  CONVOLUTION_MIN_SCALE,
  convolutionDefaults,
  convolutionDelayFrames,
  emptyImpulse,
  encodeImpulseFile,
  impulseFrames,
  parseImpulseFile,
  setImpulseChannels,
  type ConvolutionImpulse,
  type ConvolutionSettings,
} from '../../domain/effects/convolution.ts'
import type { ConvolutionImpulseData, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { linearTicks } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  help: 1058,
  preview: 1069,
  bypass: 1054,
  load: 1053,
  save: 1059,
  clear: 1042,
  mono: 1062,
  stereo: 1063,
  scaled: 1045,
  addSel: 1040,
  minHz: 1036,
  maxHz: 1037,
  firSize: 1038,
  addEcho: 1041,
  delay: 1034,
  left: 1035,
  right: 1039,
  minDelay: 1061,
  volume: 1048,
  shift: 1056,
  viewLeft: 1066,
  viewRight: 1067,
  viewBoth: 1068,
  normalized: 1046,
  scale: 1049,
  summary: 1043,
  graph: 1064,
}

const VIEW = [ID.viewLeft, ID.viewRight, ID.viewBoth]
const SCALED_BY: ValueSpec = { min: CONVOLUTION_MIN_SCALE, max: 1e6, decimals: 2 }
const FIR_SIZE: ValueSpec = { min: 1, max: CONVOLUTION_MAX_FIR, decimals: 0 }
const DELAY_MS: ValueSpec = { min: -100_000, max: 100_000, decimals: 3 }
const PERCENT: ValueSpec = { min: -10_000, max: 10_000, decimals: 2 }
const VOLUME: ValueSpec = { min: -100_000, max: 100_000, decimals: 2 }
const SHIFT_MS: ValueSpec = { min: -60_000, max: 60_000, decimals: 3 }

/** Add Sel. and its Scaled by field are off for selections longer than this, as in Cool Edit. */
export const MAX_SELECTION_FRAMES = 220_000

/** The largest file Load reads: a stereo `.imp` of the most frames the convolver takes, plus its header. */
export const IMPULSE_FILE_MAX_BYTES = 16 + CONVOLUTION_MAX_IMPULSE_FRAMES * 2 * 8 + 1024
export const IMPULSE_FILE_ACCEPT = '.imp'
export const IMPULSE_FILE_NAME = 'Impulse.imp'
export const NOT_AN_IMPULSE = 'That file isn’t an impulse file.'

/** The fields under Bandpassed Echoes and Highlighted Selection. Gains are in %. */
export interface ConvolutionFields {
  delayMs: number
  left: number
  right: number
  firSize: number
  minHz: number
  maxHz: number
}

/** The fields as Cool Edit starts them. Maximum 0 opens as half the rate. */
export const defaultFields: ConvolutionFields = { delayMs: 0, left: 100, right: 100, firSize: 128, minHz: 0, maxHz: 0 }

/** Scaled by 1/ opens at the selection's length over 192, plus 1. */
export const defaultScaledBy = (selectionSamples: number): number => Math.trunc(selectionSamples / 192) + 1

export const canAddSelection = (selectionSamples: number): boolean => selectionSamples <= MAX_SELECTION_FRAMES

/** Add Echo >> with the fields. A mono impulse takes no right gain. */
export function addEcho(impulse: ConvolutionImpulse, f: ConvolutionFields, sampleRate: number): ConvolutionImpulse {
  return addConvolutionEcho(
    impulse,
    {
      delayFrames: convolutionDelayFrames(f.delayMs, sampleRate),
      firSize: f.firSize,
      minHz: f.minHz,
      maxHz: f.maxHz,
      left: f.left * 0.01,
      right: impulse.channels === 2 ? f.right * 0.01 : 0,
    },
    sampleRate,
  )
}

/** Add Sel. >> with the fields: the selection at the delay, scaled by its gains over `scaledBy`. */
export function addSelection(
  impulse: ConvolutionImpulse,
  selection: Channels,
  f: ConvolutionFields,
  scaledBy: number,
  sampleRate: number,
): ConvolutionImpulse {
  return addConvolutionSelection(
    impulse,
    selection,
    convolutionDelayFrames(f.delayMs, sampleRate),
    scaledBy,
    f.left * 0.01,
    impulse.channels === 2 ? f.right * 0.01 : 0,
  )
}

/** The line under Create Custom Impulse, from Cool Edit's strings. */
export function impulseSummary(impulse: ConvolutionImpulse, fileName: string): string {
  const n = impulseFrames(impulse)
  const loaded =
    n === 0 ? 'No Impulse Loaded' : `${n}-point ${impulse.channels === 2 ? 'Stereo' : 'Mono'} Impulse Loaded`
  return `${loaded} ${fileName ? `Impulse File: ${fileName}` : '(No Impulse File)'}`
}

/** The largest magnitude of the left side, and of the right too when `both` and the impulse is stereo. */
export function impulsePeak(impulse: ConvolutionImpulse, both: boolean): number {
  const ch = impulse.channels
  const n = impulseFrames(impulse)
  let peak = 0
  for (let i = 0; i < n; i++) {
    peak = Math.max(peak, Math.abs(impulse.samples[i * ch]))
    if (both && ch === 2) peak = Math.max(peak, Math.abs(impulse.samples[i * ch + 1]))
  }
  return peak
}

/** The view's gain and its label: 1 over the peak with Normalized View, written as Cool Edit does. */
export function viewScale(peak: number, normalized: boolean): { gain: number; text: string } {
  if (!normalized || peak === 0) return { gain: 1, text: '1:1' }
  const gain = 1 / peak
  if (gain >= 1) return { gain, text: `${Math.trunc(gain)}:1` }
  const tenths = Math.trunc(peak * 10)
  const whole = Math.trunc(tenths / 10)
  return { gain, text: tenths % 10 !== 0 ? `1:${whole}.${tenths % 10}` : `1:${whole}` }
}

/** The hint under FIR Size: delays shorter than half the FIR drop its first taps. */
export const minDelayText = (firSize: number, sampleRate: number): string =>
  `(use delay > ${Math.trunc((Math.max(1, firSize) * 500) / sampleRate)} ms)`

/** One side of the impulse as columns of min and max, in % times `gain`, against ms. */
export function impulseTrace(
  impulse: ConvolutionImpulse,
  channel: 0 | 1,
  gain: number,
  sampleRate: number,
  columns: number,
): Pt[] {
  const n = impulseFrames(impulse)
  const ch = impulse.channels
  const c = ch === 2 ? channel : 0
  const cols = Math.min(Math.max(1, Math.floor(columns)), n)
  const pts: Pt[] = []
  for (let k = 0; k < cols; k++) {
    const from = Math.floor((k * n) / cols)
    const to = Math.max(from + 1, Math.floor(((k + 1) * n) / cols))
    let min = Infinity
    let max = -Infinity
    for (let i = from; i < to; i++) {
      const v = impulse.samples[i * ch + c]
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
    const x = (((from + to) / 2) * 1000) / sampleRate
    pts.push({ x, y: min * gain * 100 }, { x, y: max * gain * 100 })
  }
  return pts
}

/** The impulse as plain numbers for a step, cut to the frames the convolver takes. Null when it's empty. */
export function impulseToData(impulse: ConvolutionImpulse): ConvolutionImpulseData | null {
  const frames = Math.min(impulseFrames(impulse), CONVOLUTION_MAX_IMPULSE_FRAMES)
  if (frames === 0) return null
  return { channels: impulse.channels, samples: Array.from(impulse.samples.subarray(0, frames * impulse.channels)) }
}

export const steps = (s: ConvolutionSettings, impulse: ConvolutionImpulseData | null): EffectStep[] =>
  impulse ? [{ effect: 'convolution', params: { ...s, impulse } }] : []

interface Remembered {
  settings: ConvolutionSettings
  fields: ConvolutionFields
  impulse: ConvolutionImpulse
  fileName: string
  normalized: boolean
}

// What the dialog had when it last closed, for the rest of the session.
let remembered: Remembered = {
  settings: { ...convolutionDefaults },
  fields: { ...defaultFields },
  impulse: emptyImpulse(1),
  fileName: '',
  normalized: true,
}

export const openConvolution: EffectDialogOpener = (ctx) => {
  const sr = ctx.sampleRate > 0 ? ctx.sampleRate : 44100
  const s: ConvolutionSettings = { ...remembered.settings }
  const f: ConvolutionFields = { ...remembered.fields }
  if (f.maxHz <= 0) f.maxHz = sr * 0.5
  let impulse = remembered.impulse
  let fileName = remembered.fileName
  let normalized = remembered.normalized
  let scaledBy = defaultScaledBy(ctx.selectionSamples)
  let view = 2
  let data: ConvolutionImpulseData | null = null
  let dataFor: ConvolutionImpulse | null = null

  const h = openDialog(ctx.key, { disabled: [ID.help] })
  if (!canAddSelection(ctx.selectionSamples)) {
    h.setEnabled(ID.addSel, false)
    h.setEnabled(ID.scaled, false)
  }

  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: 1, scale: 'linear' },
          y: { min: -100, max: 100, scale: 'linear' },
          xTicks: () => [],
          yTicks: () => [-80, -60, -40, -20, 0, 20, 40, 60, 80],
          yLabel: (v) => String(v),
          gutter: { right: 22 },
        })
      : null

  const stepData = () => {
    if (dataFor !== impulse) {
      data = impulseToData(impulse)
      dataFor = impulse
    }
    return data
  }

  const refresh = () => {
    const stereo = impulse.channels === 2
    const both = view === 2
    const { gain, text } = viewScale(impulsePeak(impulse, both), normalized)
    const ms = ((impulseFrames(impulse) + 1) * 1000) / sr
    const columns = graph ? graph.plot.w : 1
    graph?.configure({
      x: { min: 0, max: ms, scale: 'linear' },
      xTicks: () => linearTicks(0, ms, 6),
      xLabel: (v) => formatNumber(v, 0),
    })
    const l = impulseTrace(impulse, 0, gain, sr, columns)
    graph?.draw({
      curve: view === 1 && stereo ? impulseTrace(impulse, 1, gain, sr, columns) : l,
      guide: both && stereo ? impulseTrace(impulse, 1, gain, sr, columns) : undefined,
    })
    setLabel(h, ID.summary, impulseSummary(impulse, fileName))
    setLabel(h, ID.scale, text)
    const ready = impulseFrames(impulse) > 0
    h.setEnabled(ID.ok, ready && ctx.canRun)
    h.setEnabled(ID.preview, ready)
  }
  const syncChannels = () => {
    const stereo = impulse.channels === 2
    selectRadio(h, [ID.mono, ID.stereo], stereo ? 1 : 0)
    h.setEnabled(ID.right, stereo)
    for (const id of VIEW) h.setEnabled(id, stereo)
    if (!stereo) view = 2
    selectRadio(h, VIEW, view)
  }
  const changed = (next: ConvolutionImpulse) => {
    impulse = next
    syncChannels()
    refresh()
  }

  const bound: Bound[] = []
  const field = (id: number, spec: ValueSpec, get: () => number, set: (v: number) => void) =>
    bound.push(bindNumber(h, id, spec, get, set))
  const hz: ValueSpec = { min: 0, max: sr, decimals: 1 }
  field(
    ID.scaled,
    SCALED_BY,
    () => scaledBy,
    (v) => (scaledBy = v),
  )
  field(
    ID.minHz,
    hz,
    () => f.minHz,
    (v) => (f.minHz = v),
  )
  field(
    ID.maxHz,
    hz,
    () => f.maxHz,
    (v) => (f.maxHz = v),
  )
  field(
    ID.firSize,
    FIR_SIZE,
    () => f.firSize,
    (v) => {
      f.firSize = v
      setLabel(h, ID.minDelay, minDelayText(f.firSize, sr))
    },
  )
  field(
    ID.delay,
    DELAY_MS,
    () => f.delayMs,
    (v) => (f.delayMs = v),
  )
  field(
    ID.left,
    PERCENT,
    () => f.left,
    (v) => (f.left = v),
  )
  field(
    ID.right,
    PERCENT,
    () => f.right,
    (v) => (f.right = v),
  )
  field(
    ID.volume,
    VOLUME,
    () => s.volumePercent,
    (v) => (s.volumePercent = v),
  )
  field(
    ID.shift,
    SHIFT_MS,
    () => s.shiftMs,
    (v) => (s.shiftMs = v),
  )

  onRadio(h, [ID.mono, ID.stereo], (i) => changed(setImpulseChannels(impulse, i === 1 ? 2 : 1)))
  onRadio(h, VIEW, (i) => {
    view = i
    refresh()
  })
  bindCheck(
    h,
    ID.normalized,
    () => normalized,
    (v) => {
      normalized = v
      refresh()
    },
  )

  h.onCommand(ID.addEcho, () => changed(addEcho(impulse, f, sr)))
  h.onCommand(ID.addSel, () => changed(addSelection(impulse, ctx.targetAudio(), f, scaledBy, sr)))
  h.onCommand(ID.clear, () => {
    fileName = ''
    changed(emptyImpulse(impulse.channels))
  })
  h.onCommand(ID.save, () => {
    const name = fileName || IMPULSE_FILE_NAME
    ctx.saveFile(name, encodeImpulseFile(impulse), 'application/octet-stream')
    fileName = name
    refresh()
  })
  const load = async () => {
    const picked = await ctx.openFile(IMPULSE_FILE_ACCEPT, IMPULSE_FILE_MAX_BYTES)
    if (!picked) return
    const next = parseImpulseFile(picked.bytes)
    if (!next) {
      ctx.status(NOT_AN_IMPULSE)
      return
    }
    fileName = picked.name
    changed(next)
  }
  h.onCommand(ID.load, () => {
    load().catch((e: unknown) => ctx.status(errorText(e)))
  })

  mountPreview(h, ctx.preview, ID, () => steps(s, stepData()))
  h.onCommand(ID.ok, () => {
    const chain = steps(s, stepData())
    if (chain.length === 0) return
    h.close('close')
    ctx.run(chain, 'Convolution')
  })
  h.onClose(() => {
    remembered = { settings: { ...s }, fields: { ...f }, impulse, fileName, normalized }
  })

  for (const b of bound) b.refresh()
  setLabel(h, ID.minDelay, minDelayText(f.firSize, sr))
  h.setValue(ID.bypass, false)
  syncChannels()
  refresh()
  return h
}
