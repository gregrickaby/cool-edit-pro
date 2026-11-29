// The multitrack Wave Block Properties dialog (Cool Edit's dialog 209), opened from Edit with one block selected: the
// block's volume, pan, time offset, hue, mute and Lock in Time. Each change applies at once; Close ends the dialog.

import type { BlockProps } from '../../application/multitrack.ts'
import type { WaveBlock } from '../../domain/multitrack.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { formatNumber } from './multitrack-view-model.ts'
import {
  HUE_RANGE,
  PAN_RANGE,
  VOLUME_RANGE,
  WAVE_BLOCK_ID as ID,
  panFromScroll,
  panScroll,
  readHue,
  readNumber,
  volumeFromScroll,
  volumeScroll,
} from './wave-block-props-model.ts'
import { formatTimeAs, parseTimeAs } from '../waveform.ts'

export interface WaveBlockPropsOptions {
  block: WaveBlock
  /** The source file's name. */
  name: string
  /** The session's rate, for the Time Offset in decimal time, as the deck shows the session. */
  sampleRate: number
  /** Sets the block's properties and redraws the session. */
  apply: (p: BlockProps) => void
}

/** Opens Wave Block Properties for one block. */
export function openWaveBlockProps(o: WaveBlockPropsOptions): DialogHandle {
  const h = openDialog('app/209')
  const b = o.block
  h.setRange(ID.volumeBar, VOLUME_RANGE.min, VOLUME_RANGE.max)
  h.setRange(ID.panBar, PAN_RANGE.min, PAN_RANGE.max)
  h.setRange(ID.hueBar, HUE_RANGE.min, HUE_RANGE.max)
  h.setValue(ID.filename, o.name)
  h.setValue(ID.path, '')
  h.setEnabled(ID.filename, false)
  h.setEnabled(ID.path, false)
  h.setValue(ID.volume, formatNumber(b.volumeDb))
  h.setValue(ID.volumeBar, volumeScroll(b.volumeDb))
  h.setValue(ID.pan, formatNumber(b.pan))
  h.setValue(ID.panBar, panScroll(b.pan))
  h.setValue(ID.hue, String(b.hue))
  h.setValue(ID.hueBar, b.hue)
  h.setValue(ID.timeOffset, formatTimeAs('decimal', b.start, o.sampleRate))
  h.setEnabled(ID.timeOffset, !b.locked)
  h.setValue(ID.mute, b.mute)
  h.setValue(ID.lockInTime, b.locked)
  h.setValue(ID.lockForPlayOnly, b.playOnly)
  h.setVisible(ID.resampleNote, false)

  const text = (id: number) => String(h.value(id))
  h.onCommand(ID.volumeBar, (v) => {
    const db = volumeFromScroll(Number(v))
    h.setValue(ID.volume, formatNumber(db))
    o.apply({ volumeDb: db })
  })
  h.onCommand(ID.volume, () => {
    const db = readNumber(text(ID.volume))
    if (db === null) return
    h.setValue(ID.volumeBar, volumeScroll(db))
    o.apply({ volumeDb: db })
  })
  h.onCommand(ID.panBar, (v) => {
    const pan = panFromScroll(Number(v))
    h.setValue(ID.pan, formatNumber(pan))
    o.apply({ pan })
  })
  h.onCommand(ID.pan, () => {
    const pan = readNumber(text(ID.pan))
    if (pan === null) return
    h.setValue(ID.panBar, panScroll(pan))
    o.apply({ pan })
  })
  h.onCommand(ID.hueBar, (v) => {
    h.setValue(ID.hue, String(v))
    o.apply({ hue: Number(v) })
  })
  h.onCommand(ID.hue, () => {
    const hue = readHue(text(ID.hue))
    if (hue === null) return
    h.setValue(ID.hueBar, hue)
    o.apply({ hue })
  })
  h.onCommand(ID.timeOffset, () => {
    const start = parseTimeAs('decimal', text(ID.timeOffset), o.sampleRate)
    if (start !== null) o.apply({ start })
  })
  h.onCommand(ID.mute, (v) => o.apply({ mute: v === true }))
  h.onCommand(ID.lockInTime, (v) => {
    o.apply({ locked: v === true })
    h.setEnabled(ID.timeOffset, v !== true)
  })
  h.onCommand(ID.lockForPlayOnly, (v) => o.apply({ playOnly: v === true }))
  return h
}
