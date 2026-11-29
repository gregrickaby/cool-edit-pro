// Waveform Statistics (stats/100): the figures of the selection, or the whole file, on the General page, the RMS
// histogram on the Histogram page, and the RMS settings. Measuring is in `domain/effects/statistics.ts`.

import type { Statistics } from '../../domain/effects/statistics.ts'
import {
  STATISTICS_HISTOGRAM_BINS,
  measureStatistics,
  rezeroStatistics,
  statisticsHistogramRangeDb,
  statisticsZeroDbShift,
} from '../../domain/effects/statistics.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, onRadio, selectRadio, setLabel } from './bind.ts'
import type { ValueSpec } from './common.ts'
import { GraphCanvas } from './graph.ts'
import type { Axis } from './graph-math.ts'
import { linearTicks } from './graph-math.ts'
import type { EffectDialogOpener } from './types.ts'
import { measuring } from './measure.ts'

/** Each figure's edit box, left then right. */
const FIELDS = {
  min: [1035, 1047],
  max: [1036, 1048],
  peak: [1037, 1049],
  clipped: [1042, 1043],
  dc: [1050, 1052],
  minRms: [1038, 1039],
  maxRms: [1040, 1041],
  averageRms: [1066, 1067],
  totalRms: [1045, 1046],
} as const

/** The "->" buttons, left then right. */
const ARROWS = {
  min: [1051, 1053],
  max: [1054, 1055],
  peak: [1064, 1065],
  clipped: [1062, 1063],
  minRms: [1056, 1057],
  maxRms: [1058, 1059],
} as const

const ID = {
  tabs: 1070,
  histogram: 1068,
  /** The histogram's Left and Right radios. */
  channels: [1026, 1025],
  swatches: [1081, 1080],
  sine: 1083,
  square: 1084,
  accountForDc: 1085,
  windowWidth: 1034,
  recalculate: 1044,
  bitDepth: 1069,
  leftHeader: 1060,
  rightHeader: 1061,
  copy: 10,
  help: 400,
}

const ARROW_IDS: number[] = Object.values(ARROWS).flat()
const RIGHT_IDS: number[] = [...Object.values(FIELDS).map((f) => f[1]), ...Object.values(ARROWS).map((a) => a[1])]

/** Every control that belongs to the General page. */
const GENERAL_IDS = [
  1071,
  1072,
  1073,
  1074,
  1075,
  1076,
  1077,
  1078,
  1079,
  1086,
  ID.leftHeader,
  ID.rightHeader,
  ...Object.values(FIELDS).flat(),
  ID.bitDepth,
  ID.copy,
  ...ARROW_IDS,
]
const HISTOGRAM_IDS = [ID.histogram, ...ID.channels, ...ID.swatches]

export const RMS_WINDOW_SPEC: ValueSpec = { min: 1, max: 10000, decimals: 0 }
/** The axes before the first measure. Measuring sets the dB axis to the RMS range. */
export const HISTOGRAM_X: Axis = { min: -120, max: 10, scale: 'linear' }
export const HISTOGRAM_Y: Axis = { min: 0, max: 100, scale: 'linear' }

export interface StatsState {
  /** 0 dB is a full-scale square wave (true) or a full-scale sine wave (false). */
  square: boolean
  accountForDc: boolean
  windowMs: number
  /** The channel the histogram shows in front: 0 is left, 1 is right. */
  channel: number
}

export const defaultStats = (): StatsState => ({ square: true, accountForDc: true, windowMs: 50, channel: 0 })

/** At or under this, a level shows as -inf. */
const INF_DB = -294

/** A number as Cool Edit writes it: "0" for zero, else up to 9 truncated decimals with trailing zeros dropped. */
export function formatStatNumber(v: number): string {
  if (v === 0) return '0'
  let x = Math.abs(v) + 4.656683928435187e-10
  const whole = Math.floor(x)
  let out = (v < 0 ? '-' : '') + String(whole)
  x -= whole
  if (x === 0) return out
  let frac = ''
  for (let i = 0; i < 9 && x !== 0; i++) {
    x *= 10
    const d = Math.trunc(x)
    frac += String(d)
    x -= d
  }
  frac = frac.replace(/0+$/, '')
  if (frac) out += `.${frac}`
  return out
}

/** A level in the dialog's boxes: hundredths, from trunc(x * 100 + 0.5), or -inf. */
export function formatStatLevel(db: number): string {
  return db > INF_DB ? `${formatStatNumber(Math.trunc(db * 100 + 0.5) * 0.01)} dB` : '-inf dB'
}

/** The DC offset in the dialog's boxes: thousandths of a percent. */
export function formatStatDc(percent: number): string {
  return `${formatStatNumber(Math.trunc(percent * 1000 + 0.5) * 0.001)} %`
}

/** Actual Bit Depth: blank before measuring, "float" for 32. */
export function bitDepthText(bits: number): string {
  if (bits === 0) return ''
  return bits === 32 ? 'float' : String(bits)
}

/** The text of every figure's box, by control id. Mono files fill the left column only. */
export function statsReadings(st: Statistics, channels: number): Map<number, string> {
  const out = new Map<number, string>()
  const count = channels === 2 ? 2 : 1
  for (let c = 0; c < count; c++) {
    const s = st.channels[c]
    out.set(FIELDS.min[c], formatStatNumber(s.minSample))
    out.set(FIELDS.max[c], formatStatNumber(s.maxSample))
    out.set(FIELDS.peak[c], formatStatLevel(s.peakDb))
    out.set(FIELDS.clipped[c], String(s.clipped))
    out.set(FIELDS.dc[c], formatStatDc(s.dcPercent))
    out.set(FIELDS.minRms[c], s.minRmsDb === 1000 ? '-' : formatStatLevel(s.minRmsDb))
    out.set(FIELDS.maxRms[c], s.maxRmsDb === -1000 ? '-' : formatStatLevel(s.maxRmsDb))
    out.set(FIELDS.totalRms[c], formatStatLevel(s.totalRmsDb))
    // Cool Edit tests the left average for -inf in both columns.
    const left = st.channels[0].averageRmsDb
    out.set(FIELDS.averageRms[c], left > INF_DB ? formatStatLevel(s.averageRmsDb) : '-inf dB')
  }
  // With no RMS reading in any channel, both totals show a dash too.
  const unread = st.channels.slice(0, count).some((s) => s.minRmsDb === 1000 || s.maxRmsDb === -1000)
  if (unread) for (let c = 0; c < count; c++) out.set(FIELDS.totalRms[c], '-')
  out.set(ID.bitDepth, bitDepthText(st.bitDepth))
  return out
}

/** The frame, counted from the start of the measured audio, that each "->" goes to. Null turns it off. */
export function arrowTargets(st: Statistics, channels: number): Map<number, number | null> {
  const out = new Map<number, number | null>()
  const noRms = st.channels[0].minRmsAt === -1
  for (let c = 0; c < (channels === 2 ? 2 : 1); c++) {
    const s = st.channels[c]
    out.set(ARROWS.min[c], s.minSampleAt)
    out.set(ARROWS.max[c], s.maxSampleAt)
    out.set(ARROWS.peak[c], -s.minSample <= s.maxSample ? s.maxSampleAt : s.minSampleAt)
    out.set(ARROWS.clipped[c], s.firstClipAt === -1 ? null : s.firstClipAt)
    out.set(ARROWS.minRms[c], noRms ? null : s.minRmsAt)
    out.set(ARROWS.maxRms[c], noRms ? null : s.maxRmsAt)
  }
  return out
}

/** Rounds half away from zero to 1/scale, as Copy Data to Clipboard does. */
const roundTo = (v: number, scale: number) => Math.trunc(v * scale + (v <= 0 ? -0.5 : 0.5)) / scale

const copyLevel = (db: number) => (db <= INF_DB ? '-inf' : formatStatNumber(db))

/** Copy Data to Clipboard's plain text: a tab-separated row per figure, then the RMS window. */
export function statsClipboardText(st: Statistics, channels: number, windowMs: number): string {
  const count = channels === 2 ? 2 : 1
  const row = (label: string, values: (c: number) => number, scale: number, level: boolean, unit: string) => {
    let line = `${label}\t`
    for (let c = 0; c < count; c++) {
      const v = scale > 1 ? roundTo(values(c), scale) : values(c)
      line += (c ? '\t' : '') + (level ? copyLevel(v) : formatStatNumber(v)) + unit
    }
    return `${line}\r\n`
  }
  const ch = (c: number) => st.channels[c]
  return [
    count === 2 ? '\tLeft\tRight\r\n' : '\tMono\r\n',
    row('Min Sample Value:', (c) => ch(c).minSample, 100, false, ''),
    row('Max Sample Value:', (c) => ch(c).maxSample, 100, false, ''),
    row('Peak Amplitude:', (c) => ch(c).peakDb, 100, true, ' dB'),
    row('Possibly Clipped:', (c) => ch(c).clipped, 1, false, ''),
    row('DC Offset:', (c) => ch(c).dcPercent, 1000, false, ' %'),
    row('Minimum RMS Power:', (c) => ch(c).minRmsDb, 100, true, ' dB'),
    row('Maximum RMS Power:', (c) => ch(c).maxRmsDb, 100, true, ' dB'),
    row('Average RMS Power:', (c) => ch(c).averageRmsDb, 100, true, ' dB'),
    row('Total RMS Power:', (c) => ch(c).totalRmsDb, 100, true, ' dB'),
    row('Actual Bit Depth:', () => st.bitDepth, 1, true, ' Bits'),
    '\r\n',
    `Using RMS Window of ${formatStatNumber(windowMs)} ms\r\n`,
  ].join('')
}

/**
 * The height of each histogram column, in percent of `max`: the busiest bin under it. The columns split `loDb..hiDb`
 * evenly. `shiftDb` is the 0 dB reference's shift, which the bins don't hold.
 */
export function histogramColumnPercents(
  hist: Uint32Array,
  max: number,
  loDb: number,
  hiDb: number,
  shiftDb: number,
  columns: number,
): Float64Array {
  const out = new Float64Array(columns)
  if (max <= 0) return out
  const bin = (db: number) => Math.min(STATISTICS_HISTOGRAM_BINS, Math.max(0, Math.trunc((db + shiftDb + 120) * 20)))
  const step = (hiDb - loDb) / columns
  for (let k = 0; k < columns; k++) {
    const a = bin(loDb + k * step)
    const b = bin(loDb + (k + 1) * step)
    let top = hist[Math.min(a, STATISTICS_HISTOGRAM_BINS - 1)]
    for (let i = a + 1; i < b; i++) top = Math.max(top, hist[i])
    out[k] = (top * 100) / max
  }
  return out
}

/** Left and right, in front and behind. */
const SERIES_COLORS = [
  ['#61a0ff', '#0050c8'],
  ['#ff6868', '#c04e4e'],
]

// The settings stay for the session, as Cool Edit's do.
const saved = defaultStats()

export const openStats: EffectDialogOpener = (ctx) => {
  const s = saved
  const stereo = ctx.channels === 2
  const h = openDialog(ctx.key, {
    tabs: [
      { label: 'General', ids: GENERAL_IDS },
      { label: 'Histogram', ids: HISTOGRAM_IDS },
    ],
    disabled: [ID.help, ...(stereo ? [] : ID.channels)],
  })
  for (const id of GENERAL_IDS) {
    const el = h.control(id)
    if (el instanceof HTMLInputElement) el.readOnly = true
  }
  if (!stereo) {
    for (const id of RIGHT_IDS) h.setVisible(id, false)
    setLabel(h, ID.leftHeader, 'Mono')
    setLabel(h, ID.rightHeader, '')
  }

  let stats: Statistics | null = null
  let zeroDb: 'sine' | 'square' = s.square ? 'square' : 'sine'
  let targets = new Map<number, number | null>()

  const show = () => {
    const readings = stats ? statsReadings(stats, ctx.channels) : new Map<number, string>()
    for (const id of [...Object.values(FIELDS).flat(), ID.bitDepth]) h.setValue(id, readings.get(id) ?? '')
    targets = stats ? arrowTargets(stats, ctx.channels) : new Map()
    for (const id of ARROW_IDS) h.setEnabled(id, (targets.get(id) ?? null) !== null)
    h.setEnabled(ID.copy, stats !== null)
    drawHistogram()
  }

  const measure = () =>
    void measuring(() => {
      zeroDb = s.square ? 'square' : 'sine'
      stats = measureStatistics(
        ctx.targetAudio(),
        { rmsWindowMs: s.windowMs, zeroDb, accountForDc: s.accountForDc },
        ctx.sampleRate,
        ctx.bits,
      )
      show()
    }, ctx.status)

  selectRadio(h, [ID.sine, ID.square], s.square ? 1 : 0)
  onRadio(h, [ID.sine, ID.square], (i) => {
    s.square = i === 1
    const to = s.square ? 'square' : 'sine'
    if (stats) stats = rezeroStatistics(stats, zeroDb, to)
    zeroDb = to
    show()
  })
  bindCheck(
    h,
    ID.accountForDc,
    () => s.accountForDc,
    (v) => {
      s.accountForDc = v
    },
  )
  bindNumber(
    h,
    ID.windowWidth,
    RMS_WINDOW_SPEC,
    () => s.windowMs,
    (v) => {
      s.windowMs = v
    },
  )
  h.onCommand(ID.recalculate, measure)

  for (const id of ARROW_IDS) {
    h.onCommand(id, () => {
      const at = targets.get(id)
      if (at === undefined || at === null) return
      h.close()
      ctx.goTo(ctx.targetStart + at)
    })
  }

  h.onCommand(ID.copy, () => {
    if (!stats) return
    navigator.clipboard
      .writeText(statsClipboardText(stats, ctx.channels, s.windowMs))
      .then(() => ctx.status('Copied the statistics.'))
      .catch(() => ctx.status('The browser didn’t allow copying to the clipboard.'))
  })

  selectRadio(h, ID.channels, stereo ? s.channel : 0)
  onRadio(h, ID.channels, (i) => {
    s.channel = i
    drawHistogram()
  })

  const canvas = h.control(ID.histogram)
  const graph: GraphCanvas | null =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: HISTOGRAM_X,
          y: HISTOGRAM_Y,
          xTicks: (): number[] => linearTicks(graph?.axes.x.min ?? -120, graph?.axes.x.max ?? 10, 10),
          yTicks: () => linearTicks(0, 100, 10),
          xLabel: (v) => String(v),
          yLabel: (v) => String(v),
          gutter: { right: 26, bottom: 16 },
        })
      : null

  function drawHistogram() {
    const front = stereo ? s.channel : 0
    ID.swatches.forEach((id, c) => {
      const el = h.control(id)
      if (el) el.style.background = SERIES_COLORS[c][c === front ? 0 : 1]
    })
    if (!graph || !(canvas instanceof HTMLCanvasElement)) return
    const [lo, hi] = stats ? statisticsHistogramRangeDb(stats.channels) : [HISTOGRAM_X.min, HISTOGRAM_X.max]
    graph.configure({ x: { min: lo, max: hi, scale: 'linear' } })
    graph.draw({})
    if (!stats) return
    const g = canvas.getContext('2d')
    if (!g) return
    const r = graph.plot
    const cols = Math.max(1, Math.round(r.w))
    const order = stats.channels.length === 2 ? [1 - front, front] : [0]
    for (const c of order) {
      const heights = histogramColumnPercents(
        stats.channels[c].histogram,
        stats.histogramMax,
        lo,
        hi,
        statisticsZeroDbShift(zeroDb),
        cols,
      )
      g.fillStyle = SERIES_COLORS[c][c === front ? 0 : 1]
      heights.forEach((pct, k) => {
        const px = (pct / 100) * r.h
        if (px > 0) g.fillRect(r.x + (k * r.w) / cols, r.y + r.h - px, r.w / cols, px)
      })
    }
  }

  h.onTabChange(() => drawHistogram())
  // Cool Edit measures as the dialog opens.
  measure()
  return h
}
