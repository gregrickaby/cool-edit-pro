// The view logic of the multitrack Track Equalizers window: its template, the slider scales and the response graph.
// Cool Edit builds the window from dialog 214 with its own slider and drag-edit controls and lays them out at run
// time, so the app lays out standard controls in the same places.

import { trackEqResponseDb, type TrackEq } from '../../domain/track-eq.ts'
import type { DialogTemplate } from '../cool-edit-ui.ts'

export const TRACK_EQ_ID = {
  graph: 2049,
  track: 3612,
  flat: 3611,
  low: { gainBar: 3600, gain: 3613, hzBar: 3599, hz: 3604, q: 3606, band: 3608 },
  mid: { gainBar: 3601, gain: 3614, hzBar: 3559, hz: 3603, q: 3609 },
  high: { gainBar: 3602, gain: 3615, hzBar: 3560, hz: 3605, q: 3607, band: 3610 },
} as const

const TEXT = 1342308352
const EDIT = 1350631552
const BAR = 1342242816
const row = (y: number, name: string, ids: { hzBar: number; hz: number; q: number; band?: number }) =>
  [
    ['STATIC', 65535, 4, y + 1, 14, 8, name, TEXT],
    ['SCROLLBAR', ids.hzBar, 20, y, 148, 10, '', BAR],
    ['EDIT', ids.hz, 172, y - 1, 34, 12, '', EDIT],
    ['STATIC', 65535, 214, y + 1, 8, 8, 'Q', TEXT],
    ['EDIT', ids.q, 223, y - 1, 26, 12, '', EDIT],
    ...(ids.band === undefined ? [] : [['CHECK', ids.band, 256, y, 40, 10, 'Band', 1342242819]]),
  ] as DialogTemplate['controls']
const column = (x: number, name: string, ids: { gainBar: number; gain: number }) =>
  [
    ['STATIC', 65535, x, 4, 28, 8, name, TEXT | 1],
    ['SCROLLBAR', ids.gainBar, x + 9, 14, 10, 78, '', BAR | 1],
    ['EDIT', ids.gain, x, 95, 28, 12, '', EDIT],
  ] as DialogTemplate['controls']

export const TRACK_EQ_TEMPLATE: DialogTemplate = {
  caption: 'Track Equalizers',
  w: 312,
  h: 177,
  style: 2194473024,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['STATIC', TRACK_EQ_ID.graph, 4, 4, 204, 104, '', 1342181383],
    ...column(214, 'Lo', TRACK_EQ_ID.low),
    ...column(246, 'Mid', TRACK_EQ_ID.mid),
    ...column(278, 'Hi', TRACK_EQ_ID.high),
    ...row(115, 'Lo', TRACK_EQ_ID.low),
    ...row(131, 'Mid', TRACK_EQ_ID.mid),
    ...row(147, 'Hi', TRACK_EQ_ID.high),
    ['STATIC', TRACK_EQ_ID.track, 4, 164, 160, 8, '', TEXT],
    ['PUSH', TRACK_EQ_ID.flat, 275, 161, 33, 12, 'Flat', BAR],
  ],
}

/** The gain sliders and boxes run from -32 to 32 dB; the bar counts tenths of a dB. */
export const GAIN_DB_MAX = 32
export const GAIN_BAR = { min: -320, max: 320 } as const
/** The frequency bars run 0..1000 on a log scale from 20 Hz. */
export const HZ_BAR = { min: 0, max: 1000 } as const
export const HZ_MIN = 20
/** The graph shows this many dB either side of 0. */
export const GRAPH_DB = 36

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))

/** The highest frequency a band takes at `sampleRate`: 0.49 times the rate, as Cool Edit holds it. */
export const hzMax = (sampleRate: number) => sampleRate * 0.49

export const gainBar = (db: number) => clamp(Math.round(db * 10), GAIN_BAR.min, GAIN_BAR.max)
export const gainFromBar = (pos: number) => pos / 10

/** The bar position of `hz`, 0 at 20 Hz and 1000 at the top frequency. */
export function hzBar(hz: number, sampleRate: number): number {
  const top = hzMax(sampleRate)
  return Math.round((HZ_BAR.max * Math.log(clamp(hz, HZ_MIN, top) / HZ_MIN)) / Math.log(top / HZ_MIN))
}

/** The frequency at a bar position, to a tenth of a Hz. */
export function hzFromBar(pos: number, sampleRate: number): number {
  const hz = HZ_MIN * (hzMax(sampleRate) / HZ_MIN) ** (clamp(pos, HZ_BAR.min, HZ_BAR.max) / HZ_BAR.max)
  return Math.round(hz * 10) / 10
}

/** A number as the boxes show it: up to two decimals, without trailing zeros. */
export const eqText = (x: number) => String(Math.round(x * 100) / 100)

/** The graph's x for `hz` and y for `db`, in a box `width` by `height` px: 20 Hz to the top frequency, log. */
export function graphX(hz: number, sampleRate: number, width: number): number {
  return ((width - 1) * Math.log(clamp(hz, HZ_MIN, hzMax(sampleRate)) / HZ_MIN)) / Math.log(hzMax(sampleRate) / HZ_MIN)
}

export function graphY(db: number, height: number): number {
  return ((height - 1) * (GRAPH_DB - clamp(db, -GRAPH_DB, GRAPH_DB))) / (2 * GRAPH_DB)
}

/** The response in dB at each of `width` px across the graph. */
export function responseCurve(eq: TrackEq, sampleRate: number, width: number): number[] {
  const ratio = hzMax(sampleRate) / HZ_MIN
  return Array.from({ length: width }, (_, x) =>
    trackEqResponseDb(eq, sampleRate, HZ_MIN * ratio ** (width > 1 ? x / (width - 1) : 0)),
  )
}
