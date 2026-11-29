// Noise Reduction (nonoise/500). The top plot shows the profile of the channel viewed: each bin's rms (dotted) and the
// threshold the reduction works up to (solid), in dB. The graph below it is in Cool Edit's units: x 0..16384 from
// 0 Hz to Nyquist, on a log axis with Log Scale, and y 0..2000, where 1000 leaves the Noise Reduction Level as set.
// Get Profile from Selection measures the selection. The last profile and settings stay for the session, and the
// selection it came from is kept so a new FFT size measures it again, as Cool Edit does. Save Profile writes the
// profile as JSON, and Load Profile reads one back and switches the FFT size to the profile's.

import { errorText } from '../../domain/error-text.ts'
import type { Channels } from '../../domain/audio.ts'
import {
  captureNoiseProfile,
  NOISE_REDUCTION_FFT_SIZES,
  noiseProfileFromData,
  noiseProfileToData,
  noiseReductionDefaults,
  noiseReductionGraphAt,
  type NoiseProfile,
  type NoiseReductionSettings,
} from '../../domain/effects/noise-reduction.ts'
import {
  NOISE_PROFILE_MAX_BYTES,
  noiseProfileFileToJson,
  readNoiseProfileFile,
  type NoiseProfileFile,
} from '../../domain/presets.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, bindSlider, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, movePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'
import { measuring } from './measure.ts'

const ID = {
  ok: 1,
  help: 300,
  profileTitle: 1055,
  profileGraph: 308,
  reductionGraph: 1028,
  readout: 1029,
  logScale: 1031,
  liveUpdate: 1034,
  flat: 1030,
  levelSlider: 119,
  levelEdit: 120,
  fftSize: 1024,
  remove: 1025,
  keepOnly: 1026,
  reduce: 114,
  precision: 111,
  smoothing: 113,
  transition: 112,
  decay: 115,
  loadProfile: 1125,
  saveProfile: 1126,
  getProfile: 1088,
  snapshots: 110,
  bypass: 1036,
  preview: 1035,
  entireView: 1027,
  viewLeft: 1032,
  viewRight: 1033,
}

/** The FFT Size list: the domain's sizes. */
export const FFT_SIZE_OPTIONS: readonly string[] = NOISE_REDUCTION_FFT_SIZES.map(String)

export const NO_PROFILE_TITLE = 'Noise Profile: (must Load or Get profile first)'
export const PROFILE_TITLE = 'Noise Profile: Currently Set Noise Level'
export const PROFILE_TOO_SHORT =
  'Selection is too short to get a noise profile. Select more, or pick a smaller FFT size.'

const X_MAX = 16384
const X_END = 16383
const Y_MAX = 2000
const Y_LEVEL = 1000
const LOG_START = 16
const LOG_OCTAVES = 10
const LOG_LN2 = 0.69314718055995
const DB_MIN = -120
const DB_MAX = 0
// Cool Edit disables Get Profile while (end - start) - N < 128, with `end` inclusive.
const PROFILE_MARGIN = 129

const LEVEL: ValueSpec = { min: 0, max: 100, decimals: 0 }
const REDUCE_DB: ValueSpec = { min: 1, max: 100, decimals: 0 }
const SMOOTHING: ValueSpec = { min: 0, max: 100, decimals: 2 }
const TRANSITION_DB: ValueSpec = { min: 0, max: 200, decimals: 2 }
const DECAY_PCT: ValueSpec = { min: 0, max: 100, decimals: 1 }
const SNAPSHOTS: ValueSpec = { min: 8, max: 65535, decimals: 0 }
// Precision Factor runs from 3 to the FFT size; the setter holds it to the size picked.
const PRECISION: ValueSpec = { min: 3, max: Math.max(...NOISE_REDUCTION_FFT_SIZES), decimals: 0 }

/** Flat: one point at each end, at the level as set. */
export const flatPoints = (): Pt[] => [
  { x: 0, y: Y_LEVEL },
  { x: X_END, y: Y_LEVEL },
]

/** Get Profile from Selection is on when the selection is at least the FFT size plus 129 frames. */
export const canGetProfile = (selectionSamples: number, fftSize: number): boolean =>
  selectionSamples >= fftSize + PROFILE_MARGIN

/** A profile of the whole of `audio`, and whether it has a right channel of its own. Null when it's too short. */
export function captureProfile(
  audio: Channels,
  s: NoiseReductionSettings,
): { profile: NoiseProfile; stereo: boolean } | null {
  const frames = audio[0]?.length ?? 0
  const profile = captureNoiseProfile(audio, 0, frames, s)
  return profile ? { profile, stereo: audio.length === 2 } : null
}

export const PROFILE_FILE_NAME = 'Noise Profile.json'
export const PROFILE_FILE_ACCEPT = '.json,application/json'

/** The file Save Profile writes. */
export const profileFileBytes = (profile: NoiseProfile, stereo: boolean, sampleRate: number): Uint8Array =>
  new TextEncoder().encode(
    noiseProfileFileToJson({ sampleRate, fftSize: profile.fftSize, stereo, profile: noiseProfileToData(profile) }),
  )

/** Reads a picked profile file. Throws an Error a user can read. */
export function readProfileBytes(bytes: Uint8Array): NoiseProfileFile {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('The file isn’t valid JSON.')
  }
  return readNoiseProfileFile(text)
}

/** A loaded profile fits the open file when it has the same rate and no more channels, as Cool Edit checks. */
export const profileFits = (file: NoiseProfileFile, sampleRate: number, channels: number): boolean =>
  file.sampleRate === sampleRate && (!file.stereo || channels >= 2)

export const profileMismatch = (fileName: string): string =>
  `Current wave format is not compatible with that saved in ${fileName}`

/** The settings once a profile is loaded: its FFT size, with Precision held to it. */
export const withLoadedProfile = (s: NoiseReductionSettings, file: NoiseProfileFile): NoiseReductionSettings => ({
  ...s,
  fftSize: file.fftSize,
  precision: Math.min(s.precision, file.fftSize),
})

export const steps = (s: NoiseReductionSettings, profile: NoiseProfile): EffectStep[] => [
  { effect: 'noise-reduction', params: { ...structuredClone(s), profile: noiseProfileToData(profile) } },
]

const logOf = (x: number): number =>
  (X_MAX * ((Math.log2(Math.max(1, x / LOG_START)) * Math.LN2) / LOG_LN2)) / LOG_OCTAVES
const linearOf = (x: number): number => LOG_START * 2 ** ((LOG_OCTAVES * x) / X_MAX)

/** A linear x on the log axis, as Cool Edit moves points when Log Scale is checked. */
export const toLogX = (x: number): number => Math.trunc(logOf(x))

/** A log x on the linear axis, as Cool Edit moves points when Log Scale is cleared. */
export const toLinearX = (x: number): number => Math.trunc(linearOf(x))

/** Log Scale: moves the inner points onto the other axis. The ends stay. */
export function withLogScale(s: NoiseReductionSettings, on: boolean): NoiseReductionSettings {
  if (s.logScale === on) return s
  const map = on ? toLogX : toLinearX
  const points = s.points.map((p, i) =>
    i === 0 || i === s.points.length - 1 ? { ...p } : { x: clamp(map(p.x), 0, X_MAX), y: p.y },
  )
  return { ...s, logScale: on, points }
}

/** The frequency in Hz at a graph x. */
export const hzAtX = (x: number, nyquistHz: number, logScale: boolean): number =>
  ((logScale ? linearOf(x) : x) / X_MAX) * nyquistHz

/** The level at a graph y, in %: the Noise Reduction Level moved by the graph. */
export const levelAtY = (y: number, levelPercent: number): number => (y / Y_LEVEL - 1) * 100 + levelPercent

/** The text under the pointer: its frequency and the level there. */
export const readoutText = (at: Pt, nyquistHz: number, logScale: boolean, levelPercent: number): string =>
  `${formatNumber(hzAtX(at.x, nyquistHz, logScale), 0)} Hz, ${formatNumber(levelAtY(at.y, levelPercent), 0)} %`

/** The threshold of one bin at level `c` (1 = 100 %): a curve through its min at 0 and its max at 1, never below 0. */
export function thresholdAt(c: number, min: number, rms: number, max: number): number {
  const t = (Math.sign(c) * (4 * rms - max - 3 * min) * c + (2 * (max + min) - 4 * rms)) * c + min
  return Math.max(0, t)
}

const dbOf = (v: number): number => clamp(20 * Math.log10(v), DB_MIN, DB_MAX)

/** The profile plot of one channel: each bin's threshold and rms, in dB, at the graph x of its frequency. */
export function profileCurves(
  profile: NoiseProfile,
  channel: 0 | 1,
  s: NoiseReductionSettings,
): { threshold: Pt[]; rms: Pt[] } {
  const ch = profile.channels[channel]
  const half = profile.fftSize / 2
  const level = s.levelPercent * 0.01
  const threshold: Pt[] = []
  const rms: Pt[] = []
  for (let k = 1; k < half; k++) {
    const fraction = k / half
    const lin = X_END * fraction
    const x = s.logScale ? logOf(lin) : lin
    const c = noiseReductionGraphAt(s, fraction) * 0.001 - 1 + level
    threshold.push({ x, y: dbOf(thresholdAt(c, ch.min[k], ch.rms[k], ch.max[k])) })
    rms.push({ x, y: dbOf(ch.rms[k]) })
  }
  return { threshold, rms }
}

const roundGraph = (p: Pt): Pt => ({
  x: clamp(Math.round(p.x), 0, X_MAX),
  y: clamp(Math.round(p.y), 0, Y_MAX),
})

/** Moves a point. The ends keep their x. */
export function moveReductionPoint(points: readonly Pt[], index: number, to: Pt): { points: Pt[]; index: number } {
  return movePoint(points, index, roundGraph(to), { xMin: 0, xMax: X_MAX, yMin: 0, yMax: Y_MAX, lockEnds: true })
}

/** Adds a point between the ends. Index -1 when `at` is on or past an end. */
export function addReductionPoint(points: readonly Pt[], at: Pt): { points: Pt[]; index: number } {
  const q = roundGraph(at)
  if (q.x <= points[0].x || q.x >= points[points.length - 1].x) return { points: [...points], index: -1 }
  return insertPoint(points, q)
}

/** Drops an inner point. The ends stay. */
export function removeReductionPoint(points: readonly Pt[], index: number): Pt[] {
  if (index <= 0 || index >= points.length - 1) return [...points]
  return removePoint(points, index)
}

// A dropdown's command value: its text or its index.
function pick(options: readonly string[], v: unknown): number {
  const i = options.indexOf(String(v))
  return i >= 0 ? i : Number(v) || 0
}

const hzText = (hz: number): string => (hz >= 1000 ? `${formatNumber(hz / 1000, 1)}k` : formatNumber(hz, 0))

interface Remembered {
  settings: NoiseReductionSettings
  profile: NoiseProfile | null
  stereo: boolean
  /** The selection the profile came from. */
  audio: Channels | null
}

// What the dialog had when it last closed, for the rest of the session.
let remembered: Remembered = {
  settings: { ...structuredClone(noiseReductionDefaults), points: flatPoints() },
  profile: null,
  stereo: false,
  audio: null,
}

export const openNoiseReduction: EffectDialogOpener = (ctx) => {
  const nyquist = ctx.sampleRate / 2
  let s: NoiseReductionSettings = structuredClone(remembered.settings)
  let profile = remembered.profile
  let stereo = remembered.stereo
  let source = remembered.audio
  let viewRight = false
  const h = openDialog(ctx.key, { disabled: [ID.help] })
  h.setVisible(ID.entireView, false)

  const xTicks = (): number[] =>
    s.logScale
      ? [100, 1000, 10000].filter((hz) => hz < nyquist).map((hz) => logOf((hz / nyquist) * X_MAX))
      : linearTicks(0, nyquist, 6).map((hz) => (hz / nyquist) * X_MAX)
  const xLabel = (x: number) => hzText(hzAtX(x, nyquist, s.logScale))
  const make = (id: number, y: { min: number; max: number }, yTicks: () => number[], label: boolean) => {
    const c = h.control(id)
    return c instanceof HTMLCanvasElement
      ? new GraphCanvas(c, {
          x: { min: 0, max: X_MAX, scale: 'linear' },
          y: { ...y, scale: 'linear' },
          xTicks,
          yTicks,
          xLabel: label ? xLabel : undefined,
          yLabel: label ? (v) => formatNumber(v, 0) : undefined,
          gutter: label ? { right: 26, bottom: 14 } : {},
        })
      : null
  }
  const plot = make(ID.profileGraph, { min: DB_MIN, max: DB_MAX }, () => linearTicks(DB_MIN, DB_MAX, 6), true)
  const graph = make(ID.reductionGraph, { min: 0, max: Y_MAX }, () => linearTicks(0, Y_MAX, 4), false)

  const drawPlot = () => {
    if (!profile) {
      plot?.draw({})
      return
    }
    const curves = profileCurves(profile, viewRight && stereo ? 1 : 0, s)
    plot?.draw({ curve: curves.threshold, guide: curves.rms })
  }
  const drawGraph = () => graph?.draw({ curve: s.points, points: s.points })
  const redraw = () => {
    drawPlot()
    drawGraph()
  }

  const okReady = () => profile !== null && profile.fftSize === s.fftSize
  const showProfileState = () => {
    const ready = okReady()
    setLabel(h, ID.profileTitle, ready ? PROFILE_TITLE : NO_PROFILE_TITLE)
    h.setEnabled(ID.ok, ready && ctx.canRun)
    h.setEnabled(ID.preview, ready)
    h.setEnabled(ID.levelSlider, ready)
    h.setEnabled(ID.levelEdit, ready)
    h.setEnabled(ID.getProfile, canGetProfile(ctx.selectionSamples, s.fftSize))
    h.setEnabled(ID.viewLeft, ready && stereo)
    h.setEnabled(ID.viewRight, ready && stereo)
    if (!stereo) viewRight = false
    selectRadio(h, [ID.viewLeft, ID.viewRight], viewRight ? 1 : 0)
  }

  const showSaveState = () => h.setEnabled(ID.saveProfile, profile !== null)
  const capture = (audio: Channels): boolean => {
    const got = captureProfile(audio, s)
    if (!got) return false
    profile = got.profile
    stereo = got.stereo
    source = audio
    return true
  }

  onRadio(h, [ID.viewLeft, ID.viewRight], (i) => {
    viewRight = i === 1
    drawPlot()
  })

  h.onCommand(
    ID.getProfile,
    () =>
      void measuring(() => {
        if (!capture(ctx.targetAudio())) {
          ctx.status(PROFILE_TOO_SHORT)
          return
        }
        showProfileState()
        showSaveState()
        drawPlot()
      }, ctx.status),
  )

  h.onCommand(ID.saveProfile, () => {
    if (profile) ctx.saveFile(PROFILE_FILE_NAME, profileFileBytes(profile, stereo, ctx.sampleRate), 'application/json')
  })
  const loadProfile = async () => {
    const picked = await ctx.openFile(PROFILE_FILE_ACCEPT, NOISE_PROFILE_MAX_BYTES)
    if (!picked) return
    const file = readProfileBytes(picked.bytes)
    if (!profileFits(file, ctx.sampleRate, ctx.channels)) {
      ctx.status(profileMismatch(picked.name))
      return
    }
    s = withLoadedProfile(s, file)
    profile = noiseProfileFromData(file.profile)
    stereo = file.stereo
    source = null
    h.setOptions(ID.fftSize, FFT_SIZE_OPTIONS, Math.max(0, FFT_SIZE_OPTIONS.indexOf(String(s.fftSize))))
    precision.refresh()
    showProfileState()
    showSaveState()
    drawPlot()
  }
  h.onCommand(ID.loadProfile, () => {
    loadProfile().catch((e: unknown) => ctx.status(errorText(e)))
  })

  const bound: Bound[] = [
    bindSlider(
      h,
      ID.levelSlider,
      ID.levelEdit,
      LEVEL,
      () => s.levelPercent,
      (v) => {
        s = { ...s, levelPercent: v }
        drawPlot()
      },
    ),
  ]
  const field = (
    id: number,
    k: 'reduceByDb' | 'smoothingAmount' | 'transitionWidthDb' | 'spectralDecayPercent' | 'snapshots',
    spec: ValueSpec,
  ) =>
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => s[k],
        (v) => {
          s = { ...s, [k]: v }
        },
      ),
    )
  field(ID.reduce, 'reduceByDb', REDUCE_DB)
  field(ID.smoothing, 'smoothingAmount', SMOOTHING)
  field(ID.transition, 'transitionWidthDb', TRANSITION_DB)
  field(ID.decay, 'spectralDecayPercent', DECAY_PCT)
  field(ID.snapshots, 'snapshots', SNAPSHOTS)
  const precision = bindNumber(
    h,
    ID.precision,
    PRECISION,
    () => s.precision,
    (v) => {
      s = { ...s, precision: clamp(v, 3, s.fftSize) }
    },
  )
  bound.push(precision)

  h.setOptions(ID.fftSize, FFT_SIZE_OPTIONS, Math.max(0, FFT_SIZE_OPTIONS.indexOf(String(s.fftSize))))
  h.onCommand(ID.fftSize, (v) => {
    const fftSize = NOISE_REDUCTION_FFT_SIZES[pick(FFT_SIZE_OPTIONS, v)] ?? s.fftSize
    if (fftSize === s.fftSize) return
    s = { ...s, fftSize, precision: Math.min(s.precision, fftSize) }
    precision.refresh()
    void measuring(() => {
      if (!source || !capture(source)) profile = null
      showProfileState()
      drawPlot()
    }, ctx.status)
  })

  const radios = [ID.remove, ID.keepOnly]
  selectRadio(h, radios, s.keepOnlyNoise ? 1 : 0)
  onRadio(h, radios, (i) => {
    s = { ...s, keepOnlyNoise: i === 1 }
  })
  bindCheck(
    h,
    ID.logScale,
    () => s.logScale,
    (v) => {
      s = withLogScale(s, v)
      redraw()
    },
  )
  let liveUpdate = true
  bindCheck(
    h,
    ID.liveUpdate,
    () => liveUpdate,
    (v) => (liveUpdate = v),
  )
  h.onCommand(ID.flat, () => {
    s = { ...s, points: flatPoints() }
    redraw()
  })

  const setPoints = (points: Pt[]) => {
    s = { ...s, points }
    drawGraph()
    if (liveUpdate) drawPlot()
  }
  graph?.interact({
    points: () => s.points,
    move(i, to) {
      const r = moveReductionPoint(s.points, i, to)
      setPoints(r.points)
      return r.index
    },
    add(at) {
      const r = addReductionPoint(s.points, at)
      setPoints(r.points)
      return r.index
    },
    remove(i) {
      setPoints(removeReductionPoint(s.points, i))
    },
    hover(at) {
      setLabel(h, ID.readout, at ? readoutText(at, nyquist, s.logScale, s.levelPercent) : '')
    },
  })
  h.control(ID.reductionGraph)?.addEventListener('pointerup', drawPlot)

  h.setValue(ID.bypass, false)
  const run = () => (profile && okReady() ? steps(s, profile) : [])
  mountPreview(h, ctx.preview, ID, run)
  h.onCommand(ID.ok, () => {
    if (!profile || !okReady()) return
    const chain = steps(s, profile)
    h.close('close')
    ctx.run(chain, 'Noise Reduction')
  })
  // Cancel drops the settings, but the profile stays, as in Cool Edit.
  h.onClose((reason) => {
    const settings = reason === 'cancel' ? remembered.settings : structuredClone(s)
    remembered = { settings, profile, stereo, audio: source }
  })

  for (const b of bound) b.refresh()
  setLabel(h, ID.readout, '')
  showProfileState()
  showSaveState()
  redraw()
  return h
}
