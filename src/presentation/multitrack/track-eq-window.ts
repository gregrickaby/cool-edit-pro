// The multitrack Track Equalizers window, opened from View > Show Track EQ Window: a low, a mid and a high band for
// one track, each with a gain, a frequency and a Q, the Band boxes that turn a shelf into a peaking band, Flat, and
// the response graph. Each change applies at once, so it is heard while the session plays.

import type { TrackEq } from '../../domain/track-eq.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import {
  GAIN_BAR,
  HZ_BAR,
  TRACK_EQ_ID as ID,
  TRACK_EQ_TEMPLATE,
  eqText,
  gainBar,
  gainFromBar,
  graphX,
  graphY,
  hzBar,
  hzFromBar,
  responseCurve,
} from './track-eq-model.ts'
import { readNumber } from './wave-block-props-model.ts'

export interface TrackEqWindowOptions {
  sampleRate: number
  /** The shown track's name and equalizer. */
  track: () => { name: string; eq: TrackEq }
  /** Merges fields into the shown track's equalizer and returns nothing; `track()` then gives the result. */
  apply: (p: Partial<TrackEq>) => void
}

export interface TrackEqWindow {
  handle: DialogHandle
  /** Shows the track's values again, after the current track or its equalizer changed. */
  refresh: () => void
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

const BANDS = [
  { ids: ID.low, gain: 'lowGainDb', hz: 'lowHz', q: 'lowQ', band: 'lowBand' },
  { ids: ID.mid, gain: 'midGainDb', hz: 'midHz', q: 'midQ', band: null },
  { ids: ID.high, gain: 'highGainDb', hz: 'highHz', q: 'highQ', band: 'highBand' },
] as const

const GRID_HZ = [100, 1000, 10000]
const GRID_DB = [-24, -12, 0, 12, 24]

/** Opens the Track Equalizers window. */
export function openTrackEqWindow(o: TrackEqWindowOptions): TrackEqWindow {
  const h = openDialog(TRACK_EQ_TEMPLATE, { modeless: true })
  const canvas = h.control(ID.graph) as HTMLCanvasElement
  const ctx = canvas.getContext('2d')

  const draw = (eq: TrackEq) => {
    if (!ctx) return
    const { width, height } = canvas
    ctx.fillStyle = css('--wave-bg')
    ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = css('--wave-grid')
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const hz of GRID_HZ) {
      const x = Math.round(graphX(hz, o.sampleRate, width)) + 0.5
      ctx.moveTo(x, 0)
      ctx.lineTo(x, height)
    }
    for (const db of GRID_DB) {
      const y = Math.round(graphY(db, height)) + 0.5
      ctx.moveTo(0, y)
      ctx.lineTo(width, y)
    }
    ctx.stroke()
    ctx.strokeStyle = css('--wave')
    ctx.beginPath()
    responseCurve(eq, o.sampleRate, width).forEach((db, x) => {
      const y = graphY(db, height)
      if (x === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()
  }

  const show = (skip?: number) => {
    const { name, eq } = o.track()
    const set = (id: number, value: string | number | boolean) => {
      if (id !== skip) h.setValue(id, value)
    }
    for (const b of BANDS) {
      set(b.ids.gainBar, gainBar(eq[b.gain]))
      set(b.ids.gain, eqText(eq[b.gain]))
      set(b.ids.hzBar, hzBar(eq[b.hz], o.sampleRate))
      set(b.ids.hz, eqText(eq[b.hz]))
      set(b.ids.q, eqText(eq[b.q]))
      if (b.band) {
        set(b.ids.band, eq[b.band])
        // A shelf has no Q.
        h.setEnabled(b.ids.q, eq[b.band])
      }
    }
    const label = h.control(ID.track)
    if (label) label.textContent = name
    draw(eq)
  }

  for (const b of BANDS) {
    h.setRange(b.ids.gainBar, GAIN_BAR.min, GAIN_BAR.max)
    h.setRange(b.ids.hzBar, HZ_BAR.min, HZ_BAR.max)
    const change = (id: number, p: Partial<TrackEq>) => {
      o.apply(p)
      show(id)
    }
    const typed = (id: number, key: keyof TrackEq) =>
      h.onCommand(id, (v) => {
        const x = readNumber(String(v))
        if (x !== null) change(id, { [key]: x })
      })
    h.onCommand(b.ids.gainBar, (v) => change(b.ids.gainBar, { [b.gain]: gainFromBar(Number(v)) }))
    h.onCommand(b.ids.hzBar, (v) => change(b.ids.hzBar, { [b.hz]: hzFromBar(Number(v), o.sampleRate) }))
    typed(b.ids.gain, b.gain)
    typed(b.ids.hz, b.hz)
    typed(b.ids.q, b.q)
    if (b.band) {
      const key = b.band
      h.onCommand(b.ids.band, (v) => change(b.ids.band, { [key]: v === true }))
    }
  }
  h.onCommand(ID.flat, () => {
    o.apply({ lowGainDb: 0, midGainDb: 0, highGainDb: 0 })
    show()
  })
  show()
  return { handle: h, refresh: () => show() }
}
