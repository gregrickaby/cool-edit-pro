// The Multitrack View's dialogs and modeless windows: Device Order, Recording Device, the effects rack, Track Info,
// Advanced Session Properties, Wave Block Properties, and the Mixers and Track Equalizers windows.
// main.ts builds it with the session, the transport and the dialog openers.

import type { Multitrack } from '../../application/multitrack.ts'
import type { PresetLibrary } from '../../application/presets.ts'
import { errorText } from '../../domain/error-text.ts'
import type { openDevices } from '../edit-dialogs/devices-dialog.ts'
import type { openEffectsRack } from './effects-rack-dialog.ts'
import { availableFx } from './effects-rack-model.ts'
import type { MixerWindow, openMixerWindow } from './mixer-window.ts'
import type { openRecordDevice } from './record-device-dialog.ts'
import type { openSessionProps } from './session-props-dialog.ts'
import { customSignaturesToJson, parseCustomSignatures, type SessionTab } from './session-props-model.ts'
import type { openTrackEqWindow, TrackEqWindow } from './track-eq-window.ts'
import type { openTrackInfo } from './track-info-dialog.ts'
import type { Transport } from '../edit-view/transport.ts'
import type { openWaveBlockProps } from './wave-block-props-dialog.ts'
import type { TimeFormat } from '../waveform.ts'

/** Where the custom metronome signatures are kept, for every session. */
const SIGNATURES_KEY = 'cool-edit-pro-signatures'

export interface MultitrackDialogsDeps {
  multitrack: Pick<
    Multitrack,
    | 'session'
    | 'currentTrack'
    | 'selected'
    | 'tempo'
    | 'metronome'
    | 'smpteStartMs'
    | 'key'
    | 'notes'
    | 'cursor'
    | 'trackEq'
    | 'sourceName'
    | 'setRecordInput'
    | 'setTrackProps'
    | 'setTrackEq'
    | 'setMasterDb'
    | 'setTrackFx'
    | 'setBlockProps'
    | 'setTempo'
    | 'setMetronome'
    | 'setSmpteStartMs'
    | 'setKey'
    | 'setNotes'
    | 'setPreMixBits'
  >
  transport: Pick<
    Transport,
    'devices' | 'deviceId' | 'recordMode' | 'recording' | 'listDevices' | 'setRecordMode' | 'setDevice'
  >
  library: Pick<PresetLibrary, 'presets'>
  storage: Pick<Storage, 'getItem' | 'setItem'>
  /**
   * True while an effect, a mixdown or a converting insert holds the session; the windows and dialogs then change
   * nothing.
   */
  busy: () => boolean
  timeFormat: () => TimeFormat
  customFps: () => number
  updateTrackControls: () => void
  /** Redraws the Multitrack View. */
  render: () => void
  updateButtons: () => void
  scheduleSave: () => void
  renderTrackFx: () => Promise<void>
  setStatus: (text: string) => void
  openDevices: typeof openDevices
  openRecordDevice: typeof openRecordDevice
  openEffectsRack: typeof openEffectsRack
  openTrackInfo: typeof openTrackInfo
  openSessionProps: typeof openSessionProps
  openWaveBlockProps: typeof openWaveBlockProps
  openMixerWindow: typeof openMixerWindow
  openTrackEqWindow: typeof openTrackEqWindow
}

export interface MultitrackDialogs {
  /** Options > Device Order. */
  openDevices: () => Promise<void>
  /** A track's Recording Device dialog. */
  openRecordDevice: (track: number) => Promise<void>
  /** A track's effects rack. */
  openEffectsRack: (track: number) => Promise<void>
  /** Track Info for the current track. */
  openTrackInfo: () => Promise<void>
  /** View > Advanced Session Properties, on `tab` when given. */
  openSessionProps: (tab?: SessionTab) => void
  /** Wave Block Properties, when exactly one block is selected. */
  openWaveBlockProps: () => void
  /** Shows the Mixers window, or closes it when it shows. */
  toggleMixer: () => void
  /** Shows the Track Equalizers window for the current track, or closes it when it shows. */
  toggleTrackEq: () => void
  /** Shows the Track Equalizers window, or refreshes it when it shows. */
  showTrackEq: () => void
  mixerShown: () => boolean
  trackEqShown: () => boolean
  /** Refreshes the Track Equalizers window after the current track or its EQ changed. */
  refreshTrackEq: () => void
  /** Refreshes both windows after a track changed. */
  refreshWindows: () => void
  closeWindows: () => void
}

export function createMultitrackDialogs(deps: MultitrackDialogsDeps): MultitrackDialogs {
  const { multitrack, transport, setStatus } = deps
  let trackEqWindow: TrackEqWindow | null = null
  let mixerWindow: MixerWindow | null = null

  /**
   * True while the session is busy, when an edit is dropped. `refresh` then shows the real values again, once the
   * control's own handler has run.
   */
  function refused(refresh?: () => void): boolean {
    if (!deps.busy()) return false
    if (refresh) queueMicrotask(refresh)
    return true
  }
  const refreshMixer = () => mixerWindow?.refresh()

  async function openDevices() {
    await transport.listDevices().catch(() => {})
    deps.openDevices({
      devices: transport.devices,
      deviceId: transport.deviceId,
      mode: transport.recordMode,
      canChange: !transport.recording,
      apply: ({ deviceId, mode }) => {
        transport.setRecordMode(mode)
        transport.setDevice(deviceId)
      },
    })
  }

  async function openRecordDevice(track: number) {
    await transport.listDevices().catch(() => {})
    if (deps.busy()) return
    multitrack.currentTrack = track
    deps.updateTrackControls()
    deps.render()
    deps.openRecordDevice({
      input: multitrack.session.tracks[track].input,
      devices: transport.devices,
      deviceId: transport.deviceId,
      canChange: !transport.recording,
      apply: ({ input, sameForAll, deviceId }) => {
        if (refused()) return
        multitrack.setRecordInput(track, input, sameForAll)
        if (deviceId !== undefined) transport.setDevice(deviceId)
        deps.scheduleSave()
      },
      properties: () => void openDevices(),
    })
  }

  /** Redraws the session and its windows after one of them changed a track, and saves it. */
  function sessionMixed() {
    deps.updateTrackControls()
    deps.render()
    deps.scheduleSave()
    deps.updateButtons()
    trackEqWindow?.refresh()
  }

  function toggleMixer() {
    if (mixerWindow) {
      mixerWindow.handle.close()
      return
    }
    const w = deps.openMixerWindow({
      session: () => multitrack.session,
      eq: (track) => multitrack.trackEq(track),
      setTrack: (track, p) => {
        if (refused(refreshMixer)) return
        multitrack.setTrackProps(track, p)
        sessionMixed()
      },
      setEq: (track, p) => {
        if (refused(refreshMixer)) return
        multitrack.setTrackEq(track, p)
        sessionMixed()
      },
      setMaster: (db) => {
        if (refused(refreshMixer)) return
        multitrack.setMasterDb(db)
        deps.scheduleSave()
      },
    })
    mixerWindow = w
    w.handle.onClose(() => {
      mixerWindow = null
    })
  }

  function toggleTrackEq() {
    if (trackEqWindow) {
      trackEqWindow.handle.close()
      return
    }
    const w = deps.openTrackEqWindow({
      sampleRate: multitrack.session.sampleRate,
      track: () => ({
        name: multitrack.session.tracks[multitrack.currentTrack]?.name ?? '',
        eq: multitrack.trackEq(multitrack.currentTrack),
      }),
      apply: (p) => {
        if (refused(() => trackEqWindow?.refresh())) return
        multitrack.setTrackEq(multitrack.currentTrack, p)
        deps.scheduleSave()
        mixerWindow?.refresh()
      },
    })
    trackEqWindow = w
    w.handle.onClose(() => {
      trackEqWindow = null
    })
  }

  async function openEffectsRack(index: number) {
    const track = multitrack.session.tracks[index]
    if (!track) return
    let saved
    try {
      saved = await deps.library.presets()
    } catch (e) {
      return setStatus(`The presets could not be loaded: ${errorText(e)}`)
    }
    if (deps.busy()) return
    multitrack.currentTrack = index
    deps.updateTrackControls()
    deps.render()
    deps.openEffectsRack({
      available: availableFx(saved),
      rack: track.fx ?? [],
      apply: (rack) => {
        if (refused()) return
        multitrack.setTrackFx(index, rack)
        deps.updateTrackControls()
        deps.scheduleSave()
        void deps.renderTrackFx()
      },
    })
  }

  async function openTrackInfo() {
    await transport.listDevices().catch(() => {})
    if (deps.busy()) return
    const index = multitrack.currentTrack
    const track = multitrack.session.tracks[index]
    if (!track) return
    deps.openTrackInfo({
      track,
      devices: transport.devices,
      deviceId: transport.deviceId,
      canChange: !transport.recording,
      apply: (p, deviceId) => {
        if (refused()) return
        multitrack.setTrackProps(index, p)
        if (deviceId !== undefined) transport.setDevice(deviceId)
        deps.updateTrackControls()
        deps.render()
        deps.scheduleSave()
        deps.updateButtons()
        mixerWindow?.refresh()
      },
    })
  }

  function openSessionProps(tab?: SessionTab) {
    const s = multitrack.session
    let stored: string | null = null
    try {
      stored = deps.storage.getItem(SIGNATURES_KEY)
    } catch {
      // Without storage the signatures last only until the page closes.
    }
    deps.openSessionProps({
      state: {
        tempo: multitrack.tempo,
        metronome: multitrack.metronome,
        smpteStartMs: multitrack.smpteStartMs,
        key: multitrack.key,
        notes: multitrack.notes,
        bits: s.bits === 16 ? 16 : 32,
      },
      offset: {
        format: deps.timeFormat(),
        customFps: deps.customFps(),
        sampleRate: s.sampleRate,
        tempo: multitrack.tempo,
      },
      cursor: multitrack.cursor,
      custom: parseCustomSignatures(stored),
      saveCustom: (custom) => {
        try {
          deps.storage.setItem(SIGNATURES_KEY, customSignaturesToJson(custom))
        } catch {
          // The signatures stay in the dialog for this visit only.
        }
      },
      tab,
      apply: (r) => {
        if (refused()) return
        multitrack.setTempo(r.tempo)
        multitrack.setMetronome(r.metronome)
        multitrack.setSmpteStartMs(r.smpteStartMs)
        multitrack.setKey(r.key)
        multitrack.setNotes(r.notes)
        multitrack.setPreMixBits(r.bits)
        deps.render()
        deps.scheduleSave()
      },
    })
  }

  function openWaveBlockProps() {
    if (multitrack.selected.length !== 1) return
    const block = multitrack.selected[0]
    deps.openWaveBlockProps({
      block,
      name: multitrack.sourceName(block.source),
      sampleRate: multitrack.session.sampleRate,
      apply: (p) => {
        if (refused()) return
        multitrack.setBlockProps(block, p)
        deps.render()
        deps.scheduleSave()
      },
    })
  }

  return {
    openDevices,
    openRecordDevice,
    openEffectsRack,
    openTrackInfo,
    openSessionProps,
    openWaveBlockProps,
    toggleMixer,
    toggleTrackEq,
    showTrackEq: () => (trackEqWindow ? trackEqWindow.refresh() : toggleTrackEq()),
    mixerShown: () => mixerWindow !== null,
    trackEqShown: () => trackEqWindow !== null,
    refreshTrackEq: () => trackEqWindow?.refresh(),
    refreshWindows: () => {
      trackEqWindow?.refresh()
      mixerWindow?.refresh()
    },
    closeWindows: () => {
      trackEqWindow?.handle.close()
      mixerWindow?.handle.close()
    },
  }
}
