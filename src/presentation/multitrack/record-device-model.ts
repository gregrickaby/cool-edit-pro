// The view logic of the multitrack Recording Device dialog (Cool Edit's dialog 650).

import type { RecordInput } from '../../domain/multitrack.ts'
import type { DeviceInfo } from '../edit-dialogs/settings-model.ts'

export const RECORD_DEVICE_ID = {
  ok: 1,
  cancel: 2,
  left: 2001,
  right: 2002,
  stereo: 2003,
  bits16: 2004,
  bits32: 2005,
  sameForAll: 3036,
  devices: 3065,
  properties: 3088,
} as const

const CHANNEL_RADIOS = { left: RECORD_DEVICE_ID.left, right: RECORD_DEVICE_ID.right, stereo: RECORD_DEVICE_ID.stereo }

/** The channel radio and the bits radio that show `input`. */
export function radiosForInput(input: RecordInput): [number, number] {
  return [CHANNEL_RADIOS[input.channel], input.bits === 16 ? RECORD_DEVICE_ID.bits16 : RECORD_DEVICE_ID.bits32]
}

/** The input the pressed radios show; stereo and 32 bits where none of a group is on. */
export function inputFromRadios(on: (id: number) => boolean): RecordInput {
  const channel = on(RECORD_DEVICE_ID.left) ? 'left' : on(RECORD_DEVICE_ID.right) ? 'right' : 'stereo'
  return { channel, bits: on(RECORD_DEVICE_ID.bits16) ? 16 : 32 }
}

/** The list row of the device `id`; the first row for the default device or one that is gone, -1 with no devices. */
export function deviceIndex(devices: readonly DeviceInfo[], id: string): number {
  if (devices.length === 0) return -1
  return Math.max(
    0,
    devices.findIndex((d) => d.id === id),
  )
}
