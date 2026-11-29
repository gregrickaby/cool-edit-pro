// The multitrack Mixers window, opened from View > Show Mixers Window: a strip for each of eight tracks with its EQ
// gains, pan, Mute, Solo and volume, the portion bar that picks which tracks show, and the master volume. Each change
// applies at once, so it is heard while the session plays.

import type { TrackProps } from '../../application/multitrack.ts'
import type { MultitrackSession } from '../../domain/multitrack.ts'
import type { TrackEq } from '../../domain/track-eq.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { MIXER_ID, MIXER_STRIPS, MIXER_TEMPLATE, firstTrack, stripId, type StripPart } from './mixer-model.ts'
import { eqText } from './track-eq-model.ts'
import { VOLUME_RANGE, readNumber, volumeFromScroll, volumeScroll } from './wave-block-props-model.ts'

export interface MixerWindowOptions {
  session: () => MultitrackSession
  /** A track's equalizer, the flat default when it has none. */
  eq: (track: number) => TrackEq
  setTrack: (track: number, p: TrackProps) => void
  setEq: (track: number, p: Partial<TrackEq>) => void
  setMaster: (db: number) => void
}

export interface MixerWindow {
  handle: DialogHandle
  /** Shows the session's values again. */
  refresh: () => void
}

const EQ_PARTS = { high: 'highGainDb', mid: 'midGainDb', low: 'lowGainDb' } as const

/** Opens the Mixers window. */
export function openMixerWindow(o: MixerWindowOptions): MixerWindow {
  const h = openDialog(MIXER_TEMPLATE, { modeless: true })
  let first = 0
  const count = () => o.session().tracks.length

  const show = (skip?: number) => {
    const s = o.session()
    const set = (id: number, value: string | number | boolean) => {
      if (id !== skip) h.setValue(id, value)
    }
    for (let i = 0; i < MIXER_STRIPS; i++) {
      const t = s.tracks[first + i]
      const name = h.control(stripId(i, 'name'))
      if (name) name.textContent = t?.name ?? ''
      if (!t) continue
      const eq = o.eq(first + i)
      set(stripId(i, 'high'), eqText(eq.highGainDb))
      set(stripId(i, 'mid'), eqText(eq.midGainDb))
      set(stripId(i, 'low'), eqText(eq.lowGainDb))
      set(stripId(i, 'pan'), eqText(t.pan))
      set(stripId(i, 'mute'), t.mute)
      set(stripId(i, 'solo'), t.solo)
      set(stripId(i, 'volume'), eqText(t.volumeDb))
      set(stripId(i, 'fader'), volumeScroll(t.volumeDb))
    }
    set(MIXER_ID.master, eqText(s.masterDb ?? 0))
    set(MIXER_ID.masterBar, volumeScroll(s.masterDb ?? 0))
  }

  h.setRange(MIXER_ID.portion, 0, Math.max(0, count() - MIXER_STRIPS))
  h.setRange(MIXER_ID.masterBar, VOLUME_RANGE.min, VOLUME_RANGE.max)
  h.onCommand(MIXER_ID.portion, (v) => {
    first = firstTrack(Number(v), count())
    show()
  })
  h.onCommand(MIXER_ID.masterBar, (v) => {
    o.setMaster(volumeFromScroll(Number(v)))
    show(MIXER_ID.masterBar)
  })
  h.onCommand(MIXER_ID.master, (v) => {
    const db = readNumber(String(v))
    if (db === null) return
    o.setMaster(db)
    show(MIXER_ID.master)
  })
  for (let i = 0; i < MIXER_STRIPS; i++) {
    const id = (part: StripPart) => stripId(i, part)
    const typed = (part: StripPart, apply: (track: number, x: number) => void) =>
      h.onCommand(id(part), (v) => {
        const x = readNumber(String(v))
        if (x === null) return
        apply(first + i, x)
        show(id(part))
      })
    h.setRange(id('fader'), VOLUME_RANGE.min, VOLUME_RANGE.max)
    for (const [part, key] of Object.entries(EQ_PARTS) as [keyof typeof EQ_PARTS, keyof TrackEq][]) {
      typed(part, (track, x) => o.setEq(track, { [key]: x }))
    }
    typed('pan', (track, x) => o.setTrack(track, { pan: x }))
    typed('volume', (track, x) => o.setTrack(track, { volumeDb: x }))
    h.onCommand(id('fader'), (v) => {
      o.setTrack(first + i, { volumeDb: volumeFromScroll(Number(v)) })
      show(id('fader'))
    })
    h.onCommand(id('mute'), (v) => o.setTrack(first + i, { mute: v === true }))
    h.onCommand(id('solo'), (v) => o.setTrack(first + i, { solo: v === true }))
  }
  show()
  return { handle: h, refresh: () => show() }
}
