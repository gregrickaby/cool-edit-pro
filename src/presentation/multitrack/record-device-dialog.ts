// The multitrack Recording Device dialog (Cool Edit's dialog 650), opened by a track's Rec button: the device, the
// channel the track records, its bits, and Same for All Tracks. The browser records one input at a time, so the
// device list sets the recording device for every track, as Options > Device Order does.

import type { RecordInput } from '../../domain/multitrack.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { RECORD_DEVICE_ID as ID, deviceIndex, inputFromRadios, radiosForInput } from './record-device-model.ts'
import type { DeviceInfo } from '../edit-dialogs/settings-model.ts'

export interface RecordDeviceOptions {
  /** The track's input. */
  input: RecordInput
  /** The recording devices, and the one in use ('' for the default). */
  devices: readonly DeviceInfo[]
  deviceId: string
  /** False while recording: the settings show but can't change. */
  canChange: boolean
  /** Called on OK with the input, Same for All Tracks, and the chosen device id when it changed. */
  apply: (r: { input: RecordInput; sameForAll: boolean; deviceId?: string }) => void
  /** Properties...: opens Options > Device Order. */
  properties: () => void
}

/** Opens the Recording Device dialog for one track. */
export function openRecordDevice(o: RecordDeviceOptions): DialogHandle {
  const h = openDialog('app/650')
  const start = deviceIndex(o.devices, o.deviceId)
  h.setOptions(
    ID.devices,
    o.devices.length ? o.devices.map((d) => d.label) : ['No microphone found'],
    Math.max(0, start),
  )
  for (const id of radiosForInput(o.input)) h.setValue(id, true)
  if (!o.canChange || o.devices.length === 0) h.setEnabled(ID.devices, false)
  if (!o.canChange) {
    for (const id of [ID.left, ID.right, ID.stereo, ID.bits16, ID.bits32, ID.sameForAll]) h.setEnabled(id, false)
  }

  h.onCommand(ID.properties, () => {
    h.close()
    o.properties()
  })
  h.onCommand(ID.ok, () => {
    if (o.canChange) {
      const list = h.control(ID.devices)
      const picked = list instanceof HTMLSelectElement ? list.selectedIndex : -1
      o.apply({
        input: inputFromRadios((id) => h.value(id) === true),
        sameForAll: h.value(ID.sameForAll) === true,
        deviceId: picked >= 0 && picked !== start ? o.devices[picked]?.id : undefined,
      })
    }
    h.close()
  })
  return h
}
