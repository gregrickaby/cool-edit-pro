// The view logic of the multitrack Track Info dialog (Cool Edit's dialog 196): the control ids and the read of its
// fields. The volume and pan bars use the scales of Wave Block Properties.

import type { TrackProps } from '../../application/multitrack.ts'
import { readNumber } from './wave-block-props-model.ts'

export const TRACK_INFO_ID = {
  ok: 1,
  title: 3525,
  playbackDevice: 3089,
  recordingDevice: 2021,
  mute: 3036,
  solo: 3037,
  record: 3101,
  volume: 3325,
  volumeBar: 3297,
  pan: 3326,
  panBar: 3323,
} as const

/** The track properties the dialog shows. A volume or pan that isn't a number is left out. */
export function readTrackInfo(value: (id: number) => unknown): TrackProps {
  const p: TrackProps = {
    name: String(value(TRACK_INFO_ID.title)),
    mute: value(TRACK_INFO_ID.mute) === true,
    solo: value(TRACK_INFO_ID.solo) === true,
    armed: value(TRACK_INFO_ID.record) === true,
  }
  const volumeDb = readNumber(String(value(TRACK_INFO_ID.volume)))
  if (volumeDb !== null) p.volumeDb = volumeDb
  const pan = readNumber(String(value(TRACK_INFO_ID.pan)))
  if (pan !== null) p.pan = pan
  return p
}
