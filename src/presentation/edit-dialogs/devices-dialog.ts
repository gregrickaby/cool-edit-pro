// Options > Device Order: the Playback/Recording Devices dialog. Recording also holds where a recording goes.

import type { RecordMode } from '../../application/session.ts'
import type { Control, DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { RECORD_MODES, type DeviceInfo } from './settings-model.ts'

/** Ids of the controls the app adds to the dialog's two pages. They don't clash with the frame's. */
export const DEVICE_ID = {
  frameOk: 1,
  sameForAll: 3036,
  properties: 3088,
  playbackList: 9101,
  recordingList: 9102,
  modeGroup: 9103,
  modeRadios: [9104, 9105],
} as const

const VISIBLE_CHILD = 0x50000000
const TAB_STOP = 0x00010000
const GROUP = 0x00020000
const LIST_STYLE = VISIBLE_CHILD | TAB_STOP | 0x00800000
const STATIC = VISIBLE_CHILD
const GROUP_BOX = VISIBLE_CHILD
const RADIO = VISIBLE_CHILD | TAB_STOP

const PAGE_W = 161
const PAGE_H = 73

function page(controls: Control[]): DialogTemplate {
  return { caption: '', w: PAGE_W, h: PAGE_H, style: 0, font: { size: 8, face: 'MS Sans Serif' }, controls }
}

const playbackPage = (): DialogTemplate =>
  page([
    ['STATIC', 65535, 0, 0, PAGE_W, 8, 'Playback device', STATIC],
    ['LISTBOX', DEVICE_ID.playbackList, 0, 10, PAGE_W, 40, '', LIST_STYLE],
    ['STATIC', 65535, 0, 54, PAGE_W, 16, 'Playback uses the output the system picks.', STATIC],
  ])

const recordingPage = (): DialogTemplate =>
  page([
    ['STATIC', 65535, 0, 0, PAGE_W, 8, 'Recording device', STATIC],
    ['LISTBOX', DEVICE_ID.recordingList, 0, 10, PAGE_W, 34, '', LIST_STYLE],
    ['GROUP', DEVICE_ID.modeGroup, 0, 46, PAGE_W, 26, 'Record to', GROUP_BOX],
    ['RADIO', DEVICE_ID.modeRadios[0], 8, 57, 60, 10, RECORD_MODES[0].label, RADIO | GROUP],
    ['RADIO', DEVICE_ID.modeRadios[1], 74, 57, 80, 10, RECORD_MODES[1].label, RADIO],
  ])

export interface DevicesOptions {
  devices: readonly DeviceInfo[]
  /** The selected device id, or '' for the browser's default. */
  deviceId: string
  mode: RecordMode
  /** False while recording: the choices can't change then. */
  canChange: boolean
  /** Called with the choices when the user presses OK. */
  apply: (choice: { deviceId: string; mode: RecordMode }) => void
}

/** Opens the dialog on its Recording tab. */
export function openDevices(o: DevicesOptions): DialogHandle {
  const h = openDialog('app/707', {
    tabs: [
      { label: 'Playback Devices', page: playbackPage() },
      { label: 'Recording Devices', page: recordingPage() },
    ],
    disabled: [DEVICE_ID.sameForAll, DEVICE_ID.properties, DEVICE_ID.playbackList],
  })
  h.setOptions(DEVICE_ID.playbackList, ['System default'], 0)
  const labels = o.devices.map((d) => d.label)
  const at = o.devices.findIndex((d) => d.id === o.deviceId)
  h.setOptions(DEVICE_ID.recordingList, labels.length ? labels : ['No microphone found'], at >= 0 ? at : 0)
  const modeIndex = RECORD_MODES.findIndex((m) => m.mode === o.mode)
  DEVICE_ID.modeRadios.forEach((id, i) => h.setValue(id, i === modeIndex))
  if (!o.canChange || o.devices.length === 0) h.setEnabled(DEVICE_ID.recordingList, false)
  if (!o.canChange) for (const id of DEVICE_ID.modeRadios) h.setEnabled(id, false)
  h.selectTab(1)

  h.onCommand(DEVICE_ID.frameOk, () => {
    const list = h.control(DEVICE_ID.recordingList)
    const picked = list instanceof HTMLSelectElement ? list.selectedIndex : -1
    const chosen = DEVICE_ID.modeRadios.findIndex((id) => h.value(id) === true)
    if (o.canChange)
      o.apply({
        deviceId: o.devices[picked]?.id ?? o.deviceId,
        mode: RECORD_MODES[chosen]?.mode ?? o.mode,
      })
    h.close()
  })
  return h
}
