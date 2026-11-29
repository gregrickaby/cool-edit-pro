// The multitrack Track Info dialog (Cool Edit's dialog 196), opened from View > Show Track Properties for the current
// track: its title, volume, pan, Mute, Solo and Record, set on OK. The browser plays to one output and records from
// one input, so the Recording Device list sets the device for every track and the Playback Device list only shows.

import type { TrackProps } from '../../application/multitrack.ts'
import { MAX_TRACK_NAME, type Track } from '../../domain/multitrack.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { formatNumber } from './multitrack-view-model.ts'
import { deviceIndex } from './record-device-model.ts'
import type { DeviceInfo } from '../edit-dialogs/settings-model.ts'
import { TRACK_INFO_ID as ID, readTrackInfo } from './track-info-model.ts'
import {
  PAN_RANGE,
  VOLUME_RANGE,
  panFromScroll,
  panScroll,
  readNumber,
  volumeFromScroll,
  volumeScroll,
} from './wave-block-props-model.ts'

export interface TrackInfoOptions {
  track: Track
  /** The recording devices, and the one in use ('' for the default). */
  devices: readonly DeviceInfo[]
  deviceId: string
  /** False while recording: the Record box and the device list show but can't change. */
  canChange: boolean
  /** Called on OK with the track's properties, and the chosen device id when it changed. */
  apply: (p: TrackProps, deviceId?: string) => void
}

/** Opens Track Info for one track. */
export function openTrackInfo(o: TrackInfoOptions): DialogHandle {
  const h = openDialog('app/196')
  const t = o.track
  h.setRange(ID.volumeBar, VOLUME_RANGE.min, VOLUME_RANGE.max)
  h.setRange(ID.panBar, PAN_RANGE.min, PAN_RANGE.max)
  const title = h.control(ID.title)
  if (title instanceof HTMLInputElement) title.maxLength = MAX_TRACK_NAME
  h.setValue(ID.title, t.name)
  h.setValue(ID.volume, formatNumber(t.volumeDb))
  h.setValue(ID.volumeBar, volumeScroll(t.volumeDb))
  h.setValue(ID.pan, formatNumber(t.pan))
  h.setValue(ID.panBar, panScroll(t.pan))
  h.setValue(ID.mute, t.mute)
  h.setValue(ID.solo, t.solo)
  h.setValue(ID.record, t.armed)
  h.setOptions(ID.playbackDevice, ['Out 1'], 0)
  h.setEnabled(ID.playbackDevice, false)
  const start = deviceIndex(o.devices, o.deviceId)
  h.setOptions(
    ID.recordingDevice,
    o.devices.length ? o.devices.map((d) => d.label) : ['No microphone found'],
    Math.max(0, start),
  )
  if (!o.canChange || o.devices.length === 0) h.setEnabled(ID.recordingDevice, false)
  if (!o.canChange) h.setEnabled(ID.record, false)

  const text = (id: number) => String(h.value(id))
  h.onCommand(ID.volumeBar, (v) => h.setValue(ID.volume, formatNumber(volumeFromScroll(Number(v)))))
  h.onCommand(ID.volume, () => {
    const db = readNumber(text(ID.volume))
    if (db !== null) h.setValue(ID.volumeBar, volumeScroll(db))
  })
  h.onCommand(ID.panBar, (v) => h.setValue(ID.pan, formatNumber(panFromScroll(Number(v)))))
  h.onCommand(ID.pan, () => {
    const pan = readNumber(text(ID.pan))
    if (pan !== null) h.setValue(ID.panBar, panScroll(pan))
  })
  h.onCommand(ID.ok, () => {
    const p = readTrackInfo((id) => h.value(id))
    if (!o.canChange) delete p.armed
    const list = h.control(ID.recordingDevice)
    const picked = o.canChange && list instanceof HTMLSelectElement ? list.selectedIndex : -1
    o.apply(p, picked >= 0 && picked !== start ? o.devices[picked]?.id : undefined)
    h.close()
  })
  return h
}
