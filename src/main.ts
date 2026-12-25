// The app: builds the adapters and the presentation modules, and wires the actions to the page. `start.ts` loads it.

import { errorText } from './domain/error-text.ts'
import { ACTION_NAMES, canRunEffects, type ActionName } from './application/actions.ts'
import { createPendingWrites } from './application/pending-writes.ts'
import { PresetLibrary } from './application/presets.ts'
import { DiskSaver } from './application/disk-save.ts'
import { SessionDisk } from './application/session-files.ts'
import { actionEntry, effectEntry, toRecorderState, type WaveFrames } from './application/script-host.ts'
import { ScriptRecorder, type RecordedEntry } from './application/script-recorder.ts'
import { ScriptStore } from './application/script-store.ts'
import { Session, type RecordMode, type TakeMode } from './application/session.ts'
import { recoveryStatus, takeErrorMessage, TakeSaver } from './application/take-recovery.ts'
import { autosaver, Store } from './application/store.ts'
import { runningApp, scriptsBusy, Work } from './application/running-app.ts'
import type { Timers } from './application/ports.ts'
import { autosaveBlocked, createAutosaveNotice } from './presentation/shell/autosave-notice.ts'
import type { SampleFormat } from './domain/audio.ts'
import { invertChannels } from './domain/effects/invert.ts'
import { reverseChannels } from './domain/effects/reverse.ts'
import { browserAudioFiles } from './infrastructure/audio-files.ts'
import { browserEncoderHost, createAudioEncoders } from './infrastructure/audio-encode.ts'
import { browserDiskHost, createDiskFiles } from './infrastructure/disk-files.ts'
import { encodeWav } from './infrastructure/wav.ts'
import { createWebMidi } from './infrastructure/web-midi.ts'
import { browserSessionHost, createSessionFiles } from './infrastructure/session-files.ts'
import { browserTextFiles, pickFile, pickFileRefs, pickFiles, saveBytes } from './infrastructure/downloads.ts'
import { workerRunners } from './infrastructure/worker-chain.ts'
import {
  idbBackend,
  idbMultitrackBackend,
  idbPresetBackend,
  idbScriptBackend,
  idbTakeBackend,
} from './infrastructure/store.ts'
import { webTakeLocks } from './infrastructure/take-locks.ts'
import { ScreenWakeLock, browserWakeLockHost } from './infrastructure/wake-lock.ts'
import { FilesPanel } from './presentation/organizer/files-panel.ts'
import { sessionTitle } from './presentation/multitrack/multitrack-view-model.ts'
import { installKeyRouting } from './presentation/shell/key-routing.ts'
import { webEffects } from './presentation/web-omissions.ts'
import { EFFECT_COMMANDS, windowItems } from './presentation/organizer/organizer-model.ts'
import {
  TRANSPORT_ACTIONS,
  actionEnabled,
  stopsPlayback,
  type MultitrackActionState,
} from './presentation/shell/menu-model.ts'
import { sessionFrames } from './domain/multitrack.ts'
import { Multitrack } from './application/multitrack.ts'
import { MultitrackStore } from './application/multitrack-store.ts'
import { SES_MAX_BYTES } from './domain/ses.ts'
import { MultitrackView } from './presentation/multitrack/multitrack-view.ts'
import { createAnalysisWindows } from './presentation/analysis/analysis-windows.ts'
import { createMenuBars } from './presentation/shell/menu-bars.ts'
import { createMultitrackShell } from './presentation/multitrack/multitrack-shell.ts'
import { openCheckMenu } from './presentation/shell/context-menu.ts'
import { createMultitrackMenus } from './presentation/multitrack/multitrack-menus.ts'
import { TrackControls } from './presentation/multitrack/track-controls.ts'
import { EffectsPanel } from './presentation/organizer/effects-panel.ts'
import { openEffect, openers } from './presentation/dialogs/registry.ts'
import { Menus, fillMenuList, initTabs, renderMenuBar } from './presentation/shell/menus.ts'
import { PresetsPanel } from './presentation/organizer/presets-panel.ts'
import { openAdjustRate } from './presentation/edit-dialogs/adjust-rate-dialog.ts'
import { openEditTempo } from './presentation/edit-dialogs/edit-tempo-dialog.ts'
import { openSessionProps } from './presentation/multitrack/session-props-dialog.ts'
import { openConvertType } from './presentation/edit-dialogs/convert-type-dialog.ts'
import { createEffectDialogs } from './presentation/processing/effect-dialogs.ts'
import { openSilence } from './presentation/edit-dialogs/silence-dialog.ts'
import { EDIT_VIEW_HELP, HELP_INDEX, HELP_SEARCH, openHelp, openLink } from './presentation/help-pages.ts'
import {
  frequencyAnalysisPrefs,
  onFrequencyAnalysisPrefsChange,
  openFrequencyAnalysis,
  restoreFrequencyAnalysisPrefs,
} from './presentation/analysis/frequency-analysis-window.ts'
import {
  onPhaseAnalysisPrefsChange,
  openPhaseAnalysis,
  phaseAnalysisPrefs,
  restorePhaseAnalysisPrefs,
} from './presentation/analysis/phase-analysis-window.ts'
import { ORGANIZER_TABS, loadUiPrefs, saveUiPrefs, type EditChannelPref } from './presentation/ui-prefs-model.ts'
import { openDevices } from './presentation/edit-dialogs/devices-dialog.ts'
import { openRecordDevice } from './presentation/multitrack/record-device-dialog.ts'
import { openMixerWindow } from './presentation/multitrack/mixer-window.ts'
import type { ScriptsSession } from './presentation/scripts/scripts-dialog.ts'
import { createScriptsController } from './presentation/scripts/scripts-controller.ts'
import { createTrackFxRenderer } from './presentation/multitrack/track-fx.ts'
import { createMultitrackDialogs } from './presentation/multitrack/multitrack-dialogs.ts'
import { createEditDialogs } from './presentation/edit-dialogs/edit-dialogs.ts'
import { createFileCommands } from './presentation/edit-view/file-commands.ts'
import { LiveTake } from './presentation/edit-view/live-take.ts'
import { linkPeaks } from './presentation/edit-view/peak-pyramid.ts'
import { showRecordedTake } from './presentation/edit-view/recorded-take.ts'
import { createMultitrackActions } from './presentation/multitrack/multitrack-actions.ts'
import { createBatchController } from './presentation/scripts/batch-controller.ts'
import { openLoopDuplicate } from './presentation/multitrack/loop-duplicate-dialog.ts'
import { openEffectsRack } from './presentation/multitrack/effects-rack-dialog.ts'
import { openTrackEqWindow } from './presentation/multitrack/track-eq-window.ts'
import { openTrackInfo } from './presentation/multitrack/track-info-dialog.ts'
import { openWaveBlockProps } from './presentation/multitrack/wave-block-props-dialog.ts'
import { createFavorites } from './presentation/favorites/favorites-controller.ts'
import { openFavorites } from './presentation/favorites/favorites-dialog.ts'
import { openNewWaveform } from './presentation/edit-dialogs/new-waveform-dialog.ts'
import { FORMAT_KEY, parseStoredFormat } from './presentation/edit-dialogs/new-waveform-model.ts'
import { openSettings } from './presentation/edit-dialogs/settings-dialog.ts'
import {
  colorProperties,
  parseDisplayPrefs,
  DISPLAY_KEY,
  serializeDisplayPrefs,
  undoLimit,
  defaultRange,
  type DisplayPrefs,
} from './presentation/edit-dialogs/settings-model.ts'
import { Bars } from './presentation/shell/bars.ts'
import { formatCursorData } from './presentation/shell/status-model.ts'
import { themeAttribute, themeDisplayPrefs, type ThemeId } from './presentation/shell/theme-model.ts'
import { Toolbars, viewSwitchButton } from './presentation/shell/toolbars.ts'
import { Transport } from './presentation/edit-view/transport.ts'
import { createBusy } from './presentation/busy.ts'
import { createProcessing } from './presentation/processing/processing.ts'
import { openProcessing } from './presentation/processing/processing-dialog.ts'
import { shuttleCursor } from './presentation/edit-view/transport-model.ts'
import { WaveView } from './presentation/edit-view/wave-view.ts'
import { askBeforeClose } from './presentation/edit-view/close-prompt.ts'
import { parseRulerFormats, serializeRulerFormats } from './presentation/waveform.ts'

const defaultFormat: SampleFormat = parseStoredFormat(
  (() => {
    try {
      return localStorage.getItem(FORMAT_KEY)
    } catch {
      return null
    }
  })(),
)

// Toggles and selections kept between runs (`cool-edit-pro-ui`). Each change saves them all from the live state.
const uiPrefs = loadUiPrefs()
let theme: ThemeId = uiPrefs.theme
showTheme(theme)
function showTheme(id: ThemeId) {
  const value = themeAttribute(id)
  if (value === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', value)
}
let editChannel: EditChannelPref = uiPrefs.editChannel
let organizerTab = uiPrefs.organizerTab
restoreFrequencyAnalysisPrefs(uiPrefs.frequency)
restorePhaseAnalysisPrefs(uiPrefs.phase)
function saveUi() {
  saveUiPrefs({
    envelopes: mtView.envelopes,
    snapping: { ...multitrack.snapping },
    editChannel,
    organizerTab,
    frequency: frequencyAnalysisPrefs(),
    phase: phaseAnalysisPrefs(),
    theme,
  })
}

/** Switches the theme and gives the waveform its matching colors. */
function setTheme(id: ThemeId) {
  theme = id
  showTheme(id)
  saveUi()
  const prefs = themeDisplayPrefs(displayPrefs, id)
  applyDisplay(prefs)
  try {
    localStorage.setItem(DISPLAY_KEY, serializeDisplayPrefs(prefs))
  } catch {
    // Storage can be blocked. The setting still holds for this visit.
  }
  wave.render()
  mtView.render()
  analysisWindows.refresh()
  mtDialogs.refreshWindows()
}
onFrequencyAnalysisPrefsChange(saveUi)
onPhaseAnalysisPrefsChange(saveUi)

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const acts = (name: string) => document.querySelectorAll<HTMLButtonElement>(`[data-act="${name}"]`)
const statusEl = $('status')

// Whether the Multitrack View shows in place of the Edit View.
let multitrackShown = false
/** Whether the take being recorded goes into the Multitrack View's armed tracks, set when recording starts. */
let takeToMultitrack = false
let liveTake: LiveTake | null = null

// The menus come first: the `[data-act]` binding and the first button update need their items.
const menuBars = createMenuBars({
  renderMenuBar: (barId, model, options) => renderMenuBar($(barId), model, options),
  createToolbars: (r) =>
    new Toolbars($(r.host), r.changed, r.local, { ...r.view, lead: viewSwitchButton(r.switchTo === 'multitrack') }),
  pressed: (commandId) => document.querySelectorAll<HTMLElement>(`[data-cmd="${commandId}"]`),
  menus: () => menus,
  bars: () => bars,
  wave: () => wave,
  transport: () => transport,
  editDialogs: () => editDialogs,
  mtDialogs: () => mtDialogs,
  multitrack: () => multitrack,
  mtView: () => mtView,
  editChannel: () => editChannel,
  theme: () => theme,
  setTheme,
  multitrackShown: () => multitrackShown,
  updateButtons,
  saveUi,
  openFavorites: () => favorites.openDialog(),
  openEditViewHelp: () => openHelp(EDIT_VIEW_HELP),
  openLink: (url) => openLink(url),
})
const { toolbars, toolbarsMt, syncEnvelopeButtons, syncEditChannelButtons, toggleSnap } = menuBars

function setStatus(msg: string) {
  statusEl.textContent = msg
}

/** The commands that read or write files, counted while they run. */
const commands = new Work()
/** Files being created in storage or written to disk. */
const writes = createPendingWrites()

const audioEncoders = createAudioEncoders(browserEncoderHost(globalThis), workerRunners().encode)
const diskFiles = createDiskFiles(
  browserDiskHost(window),
  {
    pick: (maxBytes) => pickFile('audio/*,.wav', maxBytes),
    download: browserAudioFiles.download,
    downloadBytes: (name, bytes) => saveBytes(name, bytes, 'application/octet-stream'),
  },
  audioEncoders,
  writes,
)

const autosaveTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as number) }

/** A dialog about a failed autosave waits while this is true. */
const noticeBlocked = () =>
  autosaveBlocked({
    recording: transport.recording,
    arming: transport.arming,
    busy: session.busy,
    modal: document.querySelector('.dlg-overlay:not(.modeless)') !== null,
  })

const session = new Session({
  store: new Store(idbBackend(), () => crypto.randomUUID(), Date.now, writes),
  files: browserAudioFiles,
  ...workerRunners(),
  timers: autosaveTimers,
  onAutosave: createAutosaveNotice({
    what: 'file',
    blocked: noticeBlocked,
    pending: () => session.savePending,
    setStatus,
    timers: autosaveTimers,
  }),
  clock: () => performance.now(),
  defaultFormat,
})
const editor = session.editor
// Built before the wave view, whose first redraw refreshes the Analyze windows through updateButtons.
const analysisWindows = createAnalysisWindows({
  session,
  editor,
  playhead: () => transport.playhead(),
  setStatus,
  render,
  updateButtons,
  openFrequencyAnalysis,
  openPhaseAnalysis,
})

const library = new PresetLibrary(idbPresetBackend(), browserTextFiles, () => crypto.randomUUID())
const presets = new PresetsPanel({
  library,
  elements: {
    favorites: $('favorites'),
  },
  run: (steps, label) => void processing.run(steps, label),
  status: setStatus,
})

// Built before the wave view, whose first redraw calls updateButtons, which calls setEnabled.
// The later consts are reached through arrows, so they only need to exist once a callback runs.
const favorites = createFavorites({
  library,
  refreshPresets: () => presets.refresh(),
  canRun: () => canRunEffects(session.actionState()),
  run: (steps, name) => void processing.run(steps, name),
  setStatus,
  pickFile,
  closeMenus: () => menus.close(),
  fillMenuList: (name, items, empty, keep) => fillMenuList($('menubar'), name, items, empty, keep),
  openFavorites: (options) =>
    openFavorites({ library, importText: (text) => commands.track(library.importText(text)), ...options }),
})

const takes = idbTakeBackend()
const takeLocks = webTakeLocks(navigator.locks)
// Shown once a take has ended, so the message about the saved file doesn't overwrite it.
let takeWarning = ''
const takeSaver = new TakeSaver({
  takes,
  locks: takeLocks,
  newId: () => crypto.randomUUID(),
  now: Date.now,
  onError: (e, stage) => {
    if (stage === 'remove') takeWarning = takeErrorMessage(e, stage)
    else setStatus(takeErrorMessage(e, stage))
  },
})
const takeMode = (mode: RecordMode): TakeMode => (takeToMultitrack ? 'tracks' : mode)
const wakeLock = new ScreenWakeLock(browserWakeLockHost(document, navigator))
const transport = new Transport({
  busy: (on) => wakeLock.hold(on),
  elements: {
    rec: $<HTMLButtonElement>('rec'),
    play: $<HTMLButtonElement>('play'),
    pause: $<HTMLButtonElement>('pause'),
    playEnd: $<HTMLButtonElement>('play-end'),
    playLoop: $<HTMLButtonElement>('play-loop'),
    time: $('time'),
  },
  editor,
  recordFormat: (mode) => {
    takeToMultitrack = multitrackShown
    return session.recordFormat(takeMode(mode))
  },
  live: {
    arm: (mode) => {
      session.startTake(takeMode(mode))
      updateButtons()
    },
    disarm: () => {
      session.endTake()
      updateButtons()
    },
    start: (channels, mode) => {
      const format = session.takeFormat ?? session.recordFormat(takeMode(mode))
      takeSaver.begin({ ...format, channels })
      if (!displayPrefs.liveUpdate) return
      const take = new LiveTake(channels)
      liveTake = take
      if (takeToMultitrack) {
        mtView.setLive({ take, takeRate: format.sampleRate })
        return
      }
      wave.setLive({
        take,
        layout: () => session.liveLayout(mode),
        sampleRate: format.sampleRate,
      })
    },
    push: (block) => {
      takeSaver.push(block)
      liveTake?.push(block)
    },
    end: () => {
      liveTake = null
      mtView.setLive(null)
      wave.setLive(null)
      session.endTake()
      updateButtons()
      if (takeWarning) setStatus(takeWarning)
      takeWarning = ''
    },
  },
  workletUrl: 'dist/infrastructure/recorder-worklet.js',
  status: setStatus,
  view: () => wave.visible(),
  level: (peaks, source) => bars.pushLevel(peaks, source),
  recorded: async (chunks, mode) => {
    if (takeToMultitrack) {
      await takeSaver.settle(() => session.storeTake(() => multitrackActions.recordedIntoTracks(chunks)))
      return
    }
    const result = await takeSaver.settle(() => session.storeTake(() => session.finishRecording(chunks, mode)))
    showRecordedTake(result, { session, fileOpened, fit: () => wave.fit(), setStatus, render })
  },
  render: () => {
    if (multitrackShown) return renderMultitrack()
    wave.followPlayhead()
    render()
  },
  frame: () => {
    if (multitrackShown) {
      mtView.renderFrame()
      multitrackShell.showDeck()
      return
    }
    wave.renderFrame()
    // The Frequency and Phase Analysis windows read the audio at the playhead.
    analysisWindows.refresh()
  },
})

const RULER_KEY = 'cool-edit-pro-rulers'
// Declared before the wave view, whose first redraw refreshes the Scripts window. Set once the controller exists.
let refreshScriptsWindow: () => void = () => {}

const wave = new WaveView({
  elements: {
    wave: $<HTMLCanvasElement>('wave'),
    playhead: $<HTMLCanvasElement>('wave-playhead'),
    waveWrap: $('wave-wrap'),
    ruler: $<HTMLCanvasElement>('ruler'),
    amp: $<HTMLCanvasElement>('amp'),
    empty: $('empty'),
    overview: $<HTMLCanvasElement>('overview'),
    corner: document.querySelector<HTMLElement>('.wavearea .corner')!,
    time: $('time'),
    len: $('len'),
    selBegin: $<HTMLInputElement>('sel-begin'),
    selEnd: $<HTMLInputElement>('sel-end'),
    selLen: $<HTMLInputElement>('sel-len'),
    viewBegin: $<HTMLInputElement>('view-begin'),
    viewEnd: $<HTMLInputElement>('view-end'),
    viewLen: $<HTMLInputElement>('view-len'),
  },
  editor,
  playhead: () => transport.playhead(),
  recording: () => transport.recording,
  stopPlayback: () => transport.stopPlayback(),
  deckTyped: (kind, field, text) => multitrackShell.typedIntoSession(kind, field, text),
  tempo: () => session.tempo,
  rendered: updateButtons,
  formats: parseRulerFormats(
    (() => {
      try {
        return localStorage.getItem(RULER_KEY)
      } catch {
        return null
      }
    })(),
  ),
  formatsChanged: (formats) => {
    mtView.setTimeFormat(formats.time, displayPrefs.customFps)
    try {
      localStorage.setItem(RULER_KEY, serializeRulerFormats(formats))
    } catch {
      // Storage can be blocked. The format still holds for this visit.
    }
  },
})

const bars = new Bars({
  monitoring: () => transport.monitoring,
  toggleMonitor: () => transport.toggleMonitor(),
})

let displayPrefs: DisplayPrefs = parseDisplayPrefs(
  (() => {
    try {
      return localStorage.getItem(DISPLAY_KEY)
    } catch {
      return null
    }
  })(),
)
applyColors(displayPrefs)
wave.setDisplay(displayPrefs)
editor.onAudio = linkPeaks
editor.setUndoLimit(undoLimit(displayPrefs))
editor.setSmoothDelete(displayPrefs.smoothDelete)
editor.setDefaultRange(defaultRange(displayPrefs, () => wave.visible()))

function applyColors(prefs: DisplayPrefs) {
  for (const [name, value] of colorProperties(prefs.colors)) document.documentElement.style.setProperty(name, value)
}

/** Puts new display prefs from Settings into effect. */
function applyDisplay(prefs: DisplayPrefs) {
  displayPrefs = prefs
  applyColors(prefs)
  wave.setDisplay(prefs)
  mtView.setTimeFormat(wave.timeFormat, prefs.customFps)
  editor.setUndoLimit(undoLimit(prefs))
  editor.setSmoothDelete(prefs.smoothDelete)
  editor.setDefaultRange(defaultRange(prefs, () => wave.visible()))
}

$('fav-edit').addEventListener('click', () => favorites.openDialog())

const waveCanvas = $('wave')
waveCanvas.addEventListener('mousemove', (e) => {
  const s = wave.sampleAtClientX(e.clientX)
  if (s === null) return bars.setCursor(null)
  const lane = wave.channelAtClientY(e.clientY)
  const label = lane === null ? undefined : lane === 0 ? 'L' : 'R'
  bars.setCursor(formatCursorData(Math.abs(editor.data[lane ?? 0][s]), s / editor.format.sampleRate, label))
})
waveCanvas.addEventListener('mouseleave', () => bars.setCursor(null))

async function refreshFree() {
  const est = await navigator.storage?.estimate?.()
  bars.setFree(est?.quota !== undefined && est.usage !== undefined ? est.quota - est.usage : null)
}

// ---------- Multitrack View ----------

const multitrack = new Multitrack()
const fxRunners = workerRunners()
const renderTrackFx = createTrackFxRenderer({
  multitrack,
  runChain: (data, rate, steps) => fxRunners.runChain(data, rate, steps),
  setStatus,
})
const mtDialogs = createMultitrackDialogs({
  multitrack,
  transport,
  busy: () => session.busy,
  library,
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
  timeFormat: () => wave.timeFormat,
  customFps: () => displayPrefs.customFps,
  updateTrackControls: () => trackControls.update(),
  render: renderMultitrack,
  updateButtons,
  scheduleSave: () => multitrackSaver.schedule(undefined),
  renderTrackFx,
  setStatus,
  openDevices,
  openRecordDevice,
  openEffectsRack,
  openTrackInfo,
  openSessionProps,
  openWaveBlockProps,
  openMixerWindow,
  openTrackEqWindow,
})
const editDialogs = createEditDialogs({
  session,
  editor,
  multitrack,
  storage: { setItem: (key, value) => localStorage.setItem(key, value) },
  multitrackShown: () => multitrackShown,
  displayPrefs: () => displayPrefs,
  applyDisplay,
  stopPlayback: () => transport.stopPlayback(),
  fileOpened,
  render,
  renderMultitrack,
  scheduleSave: () => multitrackSaver.schedule(undefined),
  setStatus,
  now: () => performance.now(),
  openNewWaveform,
  openAdjustRate,
  openEditTempo,
  openConvertType,
  openSettings,
})
const WAVE_MAX_BYTES = 1024 * 1024 * 1024
const diskSaver = new DiskSaver(diskFiles, session, WAVE_MAX_BYTES)
const fileCommands = commands.trackAll(
  createFileCommands({
    session,
    diskSaver,
    stopPlayback: () => transport.stopPlayback(),
    fileOpened,
    render,
    setStatus,
    confirm: (text) => window.confirm(text),
    askBeforeClose: (name) => askBeforeClose(name),
  }),
)
const sessionFiles = createSessionFiles(browserSessionHost(window), {
  pickAll: (max) => pickFiles('.ses,.wav,audio/*', max),
  download: (name, bytes) => saveBytes(name, bytes, 'application/octet-stream'),
})
const sessionDisk = new SessionDisk({
  files: sessionFiles,
  multitrack,
  decode: (bytes, rate) => browserAudioFiles.decode(bytes, rate),
  encode: (audio) => new Uint8Array(encodeWav(audio)),
  askName: (defaultName) => window.prompt('Session name:', defaultName),
  confirmReplace: (name) =>
    window.confirm(`${name} is already in this folder. Replace it? Waves with the same names will be replaced too.`),
  newId: () => crypto.randomUUID(),
  addFile: (name, audio) => session.addFile(name, audio),
  sesMaxBytes: SES_MAX_BYTES,
  waveMaxBytes: WAVE_MAX_BYTES,
  writes,
})
const multitrackStore = new MultitrackStore(idbMultitrackBackend())
const multitrackSaver: ReturnType<typeof autosaver> = autosaver(
  () => {
    void renderTrackFx()
    return multitrackStore.save(multitrack)
  },
  800,
  autosaveTimers,
  createAutosaveNotice({
    what: 'session',
    blocked: noticeBlocked,
    pending: () => multitrackSaver.pending,
    setStatus,
    timers: autosaveTimers,
  }),
)
multitrack.setSnapping(uiPrefs.snapping)
const multitrackShell = createMultitrackShell({
  multitrack,
  mtView: () => mtView,
  timeFormat: () => wave.timeFormat,
  customFps: () => displayPrefs.customFps,
  playhead: () => transport.playhead(),
  stopPlayback: () => transport.stopPlayback(),
  renderMultitrack: () => renderMultitrack(),
  text: (id) => $(id),
  input: (id) => $<HTMLInputElement>(id),
  activeElement: () => document.activeElement,
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
  shown: () => multitrackShown,
  setShown: (on) => {
    multitrackShown = on
    files.showTitle()
  },
  closeWindows: () => mtDialogs.closeWindows(),
  closeMenus: () => menus.close(),
  setSource: (source) => transport.setSource(source),
  setChromeShown: (on) => {
    $('menubar').hidden = on
    $('menubar-mt').hidden = !on
    toolbars.setShown(!on)
    toolbarsMt.setShown(on)
    $('wavearea').hidden = on
    $('mtarea').hidden = !on
  },
  updateTrackControls: () => trackControls.update(),
  syncEnvelopeButtons,
  syncEditChannelButtons,
  render,
  updateButtons,
})
const multitrackMenus = createMultitrackMenus({
  busy: () => session.busy,
  multitrack,
  timeFormat: () => wave.timeFormat,
  setTimeFormat: (format) => wave.setTimeFormat(format),
  act: (id) => act(id),
  openEffectsRack: (index) => void mtDialogs.openEffectsRack(index),
  openRecordDevice: (index) => void mtDialogs.openRecordDevice(index),
  showTrackEq: () => mtDialogs.showTrackEq(),
  updateTrackControls: () => trackControls.update(),
  trackControlsChanged: () => trackControlsChanged(),
  openCheckMenu,
})
const mtView = new MultitrackView({
  multitrack,
  recording: () => transport.recording,
  busy: () => session.busy,
  envelopes: uiPrefs.envelopes,
  elements: {
    tracks: $<HTMLCanvasElement>('mt-tracks'),
    ruler: $<HTMLCanvasElement>('mt-ruler'),
    overview: $<HTMLCanvasElement>('mt-overview'),
    numbers: $<HTMLCanvasElement>('mt-numbers'),
    playhead: $<HTMLCanvasElement>('mt-playhead'),
  },
  changed: () => {
    trackControls.setScroll(mtView.scrollPx)
    trackControls.update()
    renderMultitrack()
    updateButtons()
    multitrackSaver.schedule(undefined)
    mtDialogs.refreshTrackEq()
  },
  playhead: () => transport.playhead(),
  rulerMenu: (e) => multitrackMenus.rulerMenu(e),
  blockMenu: (e) => multitrackMenus.blockMenu(e),
  dropFile: (id, track, frame) =>
    void multitrackActions.insertFileAt(id, track, frame).catch((e: unknown) => setStatus(errorText(e))),
  drawn: () => {
    trackControls.setPitch(mtView.pitch)
    trackControls.setScroll(mtView.scrollPx)
    multitrackShell.showDeck()
  },
})
mtView.setTimeFormat(wave.timeFormat, displayPrefs.customFps)

/** Draws the session. The deck updates after the draw. */
function renderMultitrack() {
  mtView.render()
}

function trackControlsChanged() {
  mtView.render()
  multitrackSaver.schedule(undefined)
  updateButtons()
  mtDialogs.refreshWindows()
}
const trackControls = new TrackControls({
  multitrack,
  list: $('mt-controls'),
  busy: () => session.busy,
  changed: () => trackControlsChanged(),
  recordDevice: (index) => void mtDialogs.openRecordDevice(index),
  effectsRack: (index) => void mtDialogs.openEffectsRack(index),
  trackMenu: (e, index) => multitrackMenus.trackMenu(e, index),
})

const multitrackActions = commands.trackAll(
  createMultitrackActions({
    multitrack,
    session,
    sessionDisk,
    editAudio: () => editor.audio,
    transport,
    confirmCloseWaves: (names) =>
      window.confirm(
        `Close the session and remove these files from this browser?\n\n${names.join('\n')}\n\nTo keep one, cancel, then save it from the Edit View.`,
      ),
    removeFile: async (id) => {
      await session.removeFile(id)
      diskSaver.forget(id)
    },
    openFileById: (id) => fileCommands.open(id).catch((e: unknown) => setStatus(errorText(e))),
    volumeEnvelopesShown: () => mtView.envelopes.volume,
    showVolumeEnvelopes: () => {
      mtView.setEnvelopes({ volume: true })
      syncEnvelopeButtons()
      saveUi()
    },
    stopPlayback: () => transport.stopPlayback(),
    renderTrackFx,
    runMix: fxRunners.runMix,
    runConform: fxRunners.runConform,
    busy: (work) => busy(work),
    openProcessing,
    render: renderMultitrack,
    updateButtons: () => {
      updateButtons()
      files.showTitle()
    },
    updateTrackControls: () => trackControls.update(),
    scheduleSave: () => multitrackSaver.schedule(undefined),
    fileOpened,
    showMultitrack: (on) => multitrackShell.show(on),
    downloadMixdown: (audio) => browserAudioFiles.download('Mixdown.wav', audio),
    openLoopDuplicateDialog: openLoopDuplicate,
    setStatus,
  }),
)

const files = new FilesPanel({
  session,
  tools: $('files-tools'),
  list: $('files'),
  title: $('title'),
  advanced: $('files-advanced'),
  types: $('file-types'),
  sort: $<HTMLSelectElement>('files-sort'),
  autoPlay: $<HTMLButtonElement>('auto-play'),
  fullPaths: $<HTMLButtonElement>('full-paths'),
  open: (id) => void fileCommands.open(id).catch((e: unknown) => setStatus(errorText(e))),
  status: setStatus,
  sessionName: () => (multitrackShown ? sessionTitle(multitrack.sessionName) : null),
  play: () => {
    if (!editor.length || session.busy) return
    transport.stopPlayback()
    transport.togglePlay()
  },
  changed: fillWindowMenu,
})

const effectsPanel = new EffectsPanel({
  tree: $('fx-tree'),
  groupButton: $<HTMLButtonElement>('fx-group'),
  realTimeButton: $<HTMLButtonElement>('fx-realtime'),
  effects: webEffects(),
  actions: Object.fromEntries(Object.keys(openers).map((name) => [name, name])),
  commands: EFFECT_COMMANDS,
  open: (target) => {
    const command = Object.values(EFFECT_COMMANDS).find((c) => c === target)
    if (command) act(command)
    else effectDialogs.openEffect(target)
  },
})

void effectsPanel
const menus = new Menus()
initTabs(document, {
  initial: ORGANIZER_TABS.indexOf(organizerTab),
  onSelect: (index) => {
    organizerTab = ORGANIZER_TABS[index] ?? 'files'
    saveUi()
  },
})

function render() {
  wave.render()
  bars.updateFile(editor.length, editor.format)
}

function fillWindowMenu() {
  fillMenuList(
    $('menubar'),
    'Window',
    windowItems(session.files, session.openId).map((item) => ({
      label: item.label,
      checked: item.checked,
      choose: () => {
        menus.close()
        if (!item.checked) void fileCommands.open(item.id).catch((e: unknown) => setStatus(errorText(e)))
      },
    })),
    'No files open',
  )
}

/** The Multitrack View's state for `actionEnabled`, or null in the Edit View. */
function multitrackState(): MultitrackActionState | null {
  if (!multitrackShown) return null
  return {
    hasBlocks: sessionFrames(multitrack.session) > 0,
    canUndo: multitrack.canUndo,
    anyArmed: multitrack.session.tracks.some((t) => t.armed),
    selectedBlocks: multitrack.selected.length,
    hasRange: multitrack.range !== null,
  }
}

function updateButtons() {
  analysisWindows.refresh()
  refreshScriptsWindow()
  const state = session.actionState()
  const deck = multitrackState()
  for (const name of ACTION_NAMES) {
    const off = !actionEnabled(name, state, deck)
    for (const b of acts(name)) b.disabled = off
  }
  const canRun = canRunEffects(state)
  presets.setEnabled(canRun)
  favorites.setEnabled(canRun)
}

// ---------- Files ----------

function fileOpened() {
  // A loaded file starts on Both, so the saved Edit Left, Right or Both choice is set again.
  wave.setEditChannel(editChannel)
  wave.fit()
  files.markOpen()
}

// ---------- Processing ----------

const busy = createBusy(document.documentElement)

const processing = createProcessing({
  session,
  busy,
  openProcessing,
  stopPlayback: () => transport.stopPlayback(),
  setStatus,
  updateButtons,
  render,
  viewEnd: () => wave.visible().end,
  crossfadeMs: () => (displayPrefs.crossfadeEdits ? displayPrefs.crossfadeMs : undefined),
  abortBatch: () => batch.abort(),
  scriptState: () => toRecorderState(waveFrames()),
  recordSteps: (steps, before) => {
    for (const step of steps) recordScript(effectEntry(step, SCRIPT_EFFECTS), before)
  },
})

// ---------- Actions ----------

function shuttle(dir: 1 | -1) {
  const v = wave.visible()
  editor.setCursor(shuttleCursor(editor.cursor, dir, v.end - v.start, editor.length))
  wave.revealCursor()
}

const actions = {
  new: () => editDialogs.openNew(),
  undo: () => (multitrackShown ? multitrackActions.undo() : editor.undo()),
  redo: () => editor.redo(),
  cut: () => editor.cut(),
  copy: () => editor.copy(),
  paste: () => editor.paste({ select: displayPrefs.highlightAfterPaste }),
  delete: () => editor.delete(),
  silence: () => editor.silence(),
  invert: () => editor.transform(invertChannels),
  reverse: () => editor.transform(reverseChannels),
  trim: () => {
    if (editor.trim()) wave.fit()
  },
  'select-all': () => editor.selectAll(),
  'zoom-in': () => (multitrackShown ? mtView.zoom(0.5) : wave.zoom(0.5)),
  'zoom-out': () => (multitrackShown ? mtView.zoom(2) : wave.zoom(2)),
  'zoom-fit': () => (multitrackShown ? mtView.fit() : wave.fit()),
  'zoom-sel': () => (multitrackShown ? mtView.zoomToRange() : wave.zoomToSelection()),
  'zoom-left': () => (multitrackShown ? mtView.zoomToEdge('left') : wave.zoomToEdge('left')),
  'zoom-right': () => (multitrackShown ? mtView.zoomToEdge('right') : wave.zoomToEdge('right')),
  'zoom-v-in': () => wave.zoomAmp(1),
  'zoom-v-out': () => wave.zoomAmp(-1),
  'go-start': () => {
    editor.setCursor(0)
    wave.scrollTo(0)
  },
  'go-end': () => {
    editor.setCursor(editor.length)
    wave.scrollTo(editor.length)
  },
  import: () => void fileCommands.openFromDisk().catch((e: unknown) => setStatus(`Import failed: ${errorText(e)}`)),
  export: () => void fileCommands.save('save-as'),
  save: () => void fileCommands.save('save'),
  'save-copy': () => void fileCommands.save('save-copy'),
  'save-selection': () => void fileCommands.saveSelection(),
  'export-raw': () => fileCommands.exportOpen(true),
  'delete-file': () => void fileCommands.deleteOpen().catch((e: unknown) => setStatus(errorText(e))),
  'close-file': () => void fileCommands.closeFiles(files.selectedIds()).catch((e: unknown) => setStatus(errorText(e))),
  rewind: () => shuttle(-1),
  ff: () => shuttle(1),
  play: () => transport.togglePlay(),
  pause: () => transport.pause(),
  'play-end': () => transport.togglePlayEnd(),
  'play-loop': () => transport.togglePlayLoop(),
  stop: () => transport.stop(),
  rec: () => transport.toggleRecord(),
  'edit-left': () => setEditChannel('left'),
  'edit-right': () => setEditChannel('right'),
  'edit-both': () => setEditChannel('both'),
  'adjust-rate': () => editDialogs.openAdjustRate(),
  'edit-tempo': () => editDialogs.openEditTempo(),
  'convert-type': () => editDialogs.openConvert(),
  'frequency-analysis': () => analysisWindows.show('frequency'),
  'phase-analysis': () => analysisWindows.show('phase'),
  'help-contents': () => openHelp(HELP_INDEX),
  'help-search': () => openHelp(HELP_SEARCH),
  'insert-multitrack': () => void multitrackActions.insertOpenFile().catch((e: unknown) => setStatus(errorText(e))),
  'toggle-view': () => multitrackShell.show(!multitrackShown),
  'close-session': () => multitrackActions.close(),
  'close-session-waves': () => void multitrackActions.closeWithWaves().catch((e: unknown) => setStatus(errorText(e))),
  'save-mixdown': () => void multitrackActions.saveMixdown(),
  'wave-block-props': () => mtDialogs.openWaveBlockProps(),
  'track-info': () => void mtDialogs.openTrackInfo(),
  'track-eq': () => mtDialogs.toggleTrackEq(),
  mixer: () => mtDialogs.toggleMixer(),
  'session-props': () => mtDialogs.openSessionProps(),
  metronome: () => mtDialogs.openSessionProps('metronome'),
  scripts: () => scripts.openWindow(),
  'mixdown-all': () => void multitrackActions.mixDownToFile({}),
  'mixdown-selected': () => void multitrackActions.mixDownToFile({ selectedOnly: true }),
  'mixdown-all-mono': () => void multitrackActions.mixDownToFile({ mono: true }),
  'mixdown-selected-mono': () => void multitrackActions.mixDownToFile({ selectedOnly: true, mono: true }),
  'bounce-all': () => void multitrackActions.bounceToEmptyTrack({}),
  'bounce-selected': () => void multitrackActions.bounceToEmptyTrack({ selectedOnly: true }),
  'bounce-all-mono': () => void multitrackActions.bounceToEmptyTrack({ mono: true }),
  'bounce-selected-mono': () => void multitrackActions.bounceToEmptyTrack({ selectedOnly: true, mono: true }),
  'snap-blocks': () => toggleSnap(() => multitrack.toggleSnap('blocks')),
  'snap-ruler-coarse': () => toggleSnap(() => multitrack.toggleSnap('ruler-coarse')),
  'snap-ruler-fine': () => toggleSnap(() => multitrack.toggleSnap('ruler-fine')),
  'snap-ruler': () => toggleSnap(() => multitrack.toggleRulerSnap()),
  'loop-duplicate': () => multitrackActions.openLoopDuplicate(),
  'mute-blocks': () => multitrackActions.editBlocks(() => multitrack.muteBlocks()),
  'lock-blocks': () => multitrackActions.editBlocks(() => multitrack.lockBlocks()),
  'lock-play-only': () => multitrackActions.editBlocks(() => multitrack.lockPlayOnly()),
  'group-blocks': () => multitrackActions.editBlocks(() => multitrack.groupBlocks()),
  'split-blocks': () => multitrackActions.editBlocks(() => multitrack.splitBlocks()),
  'merge-split': () => multitrackActions.editBlocks(() => multitrack.mergeSplit()),
  'align-left-blocks': () => multitrackActions.editBlocks(() => multitrack.alignBlocks('left')),
  'align-right-blocks': () => multitrackActions.editBlocks(() => multitrack.alignBlocks('right')),
  'adjust-boundaries': () => multitrackActions.editBlocks(() => multitrack.adjustBoundaries()),
  'crossfade-linear': () => multitrackActions.crossfadeBlocks('linear'),
  'crossfade-sine': () => multitrackActions.crossfadeBlocks('sine'),
  'crossfade-log-in': () => multitrackActions.crossfadeBlocks('log-in'),
  'crossfade-log-out': () => multitrackActions.crossfadeBlocks('log-out'),
  'trim-blocks': () => multitrackActions.editBlocks(() => multitrack.trimBlocks()),
  'cut-blocks': () => multitrackActions.editBlocks(() => multitrack.cutBlocks()),
  'full-blocks': () => multitrackActions.editBlocks(() => multitrack.fullBlocks()),
  'remove-blocks': () => multitrackActions.editBlocks(() => multitrack.removeBlocks()),
  'select-all-blocks': () => multitrackActions.editBlocks(() => multitrack.selectAll()),
  'select-track-blocks': () => multitrackActions.editBlocks(() => multitrack.selectAll(multitrack.currentTrack)),
  'open-session': () =>
    void multitrackActions.openSession().catch((e: unknown) => setStatus(`Open Session failed: ${errorText(e)}`)),
  'save-session': () =>
    void multitrackActions.saveSession().catch((e: unknown) => setStatus(`Save Session failed: ${errorText(e)}`)),
  'generate-silence': () => void effectDialogs.openSilence(),
} satisfies Record<ActionName, () => void>

function act(name: ActionName) {
  if (!actionEnabled(name, session.actionState(), multitrackState())) return
  menus.close()
  recordScript(actionEntry(name, SCRIPT_EFFECTS, EFFECT_COMMANDS))
  if (TRANSPORT_ACTIONS.has(name)) {
    actions[name]()
    return
  }
  if (stopsPlayback(name)) transport.stopPlayback()
  actions[name]()
  render()
}

const webMidi = createWebMidi(navigator)

const effectDialogs = createEffectDialogs({
  session,
  editor,
  library,
  busy,
  processing,
  openEffect,
  openSilence,
  stopPlayback: () => transport.stopPlayback(),
  playPreview: (channels, sampleRate) => transport.playPreview(channels, sampleRate),
  stopPreview: () => transport.stopPreview(),
  closeMenus: () => menus.close(),
  revealCursor: () => wave.revealCursor(),
  render,
  setStatus,
  pickFile,
  saveFile: saveBytes,
  midi: webMidi,
  watchRan: (done) => scripts.watch.ran(done),
  watchChanged: () => scripts.watch.changed(),
})

// ---------- Scripts ----------

const SCRIPT_EFFECTS = webEffects().map((e) => ({ menu: e.menu, name: e.name }))
const scriptStore = new ScriptStore(idbScriptBackend())
const scriptRecorder = new ScriptRecorder()
const scriptsSession: ScriptsSession = { title: '', pending: null, playing: false }

function waveFrames(): WaveFrames {
  return {
    hasWave: session.openId !== null,
    rate: editor.format.sampleRate,
    length: editor.length,
    cursor: editor.cursor,
    selection: editor.selection,
  }
}

function recordScript(entry: RecordedEntry | null, state = toRecorderState(waveFrames())) {
  if (entry && scriptRecorder.active) scriptRecorder.record(entry, state)
}

const scripts = createScriptsController({
  store: scriptStore,
  recorder: scriptRecorder,
  session: scriptsSession,
  actionState: () => session.actionState(),
  effects: SCRIPT_EFFECTS,
  effectCommands: EFFECT_COMMANDS,
  waveFrames,
  multitrackShown: () => multitrackShown,
  act,
  select: (start, end) => {
    if (end < start) editor.setCursor(start)
    else editor.select(start, end + 1)
    render()
  },
  alert: (message) => window.alert(message),
  prompt: (message, initial) => window.prompt(message, initial),
  runProcess: processing.run,
  openSilenceDialog: effectDialogs.openSilence,
  openEffectDialog: effectDialogs.openEffect,
  pickFile,
  download: (fileName, text) => saveBytes(fileName, new TextEncoder().encode(text), 'text/plain'),
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
  openBatch: (script) => batch.openDialog(script),
  setStatus,
})
refreshScriptsWindow = scripts.refresh

// ---------- Batch Process ----------

const batch = createBatchController({
  session,
  scriptsSession,
  sessionFiles,
  scriptHostDeps: scripts.hostDeps,
  multitrackShown: () => multitrackShown,
  waveMaxBytes: WAVE_MAX_BYTES,
  pickFiles: pickFileRefs,
  supportedCodecs: () => audioEncoders.supported(),
  encode: (audio, codec, signal) => audioEncoders.encode(audio, codec, signal),
  encodeWav: (audio) => new Uint8Array(encodeWav(audio)),
  decodeFormat: async (bytes, rate) => (await browserAudioFiles.decode(new Uint8Array(bytes).buffer, rate)).format,
  stopPlayback: () => transport.stopPlayback(),
  openProcessing,
  fileOpened,
  render,
  refreshScripts: scripts.refresh,
  setStatus,
  writes,
})

installKeyRouting({
  document,
  window,
  multitrackShown: () => multitrackShown,
  menusOpen: () => menus.isOpen,
  busy: () => session.busy,
  closeMenus: () => menus.close(),
  clearSelection: () => {
    editor.setCursor(editor.cursor)
    render()
  },
  transport,
  act,
  openEffect: (name) => effectDialogs.openEffect(name),
})

// ---------- Startup ----------

session.onFilesChanged = () => files.render()

/** True while closing the page would lose a save or a file write in progress, or a take. */
const unsaved = () => session.savePending || multitrackSaver.pending || writes.pending || transport.recording
window.addEventListener('beforeunload', (e) => {
  if (unsaved()) e.preventDefault()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return
  // The autosave notices report a failure.
  session.flush().catch(() => undefined)
  multitrackSaver.flush().catch(() => undefined)
})

/** What the tab handover asks of the running app. */
export const app = runningApp({
  recording: () => transport.recording || transport.arming,
  busy: () => session.busy || scriptsBusy(scriptRecorder, scriptsSession) || commands.running || writes.pending,
  savers: [
    { pending: () => session.savePending, flush: () => session.flush() },
    { pending: () => multitrackSaver.pending, flush: () => multitrackSaver.flush() },
  ],
})

let booted: () => void
/** Resolves when startup has loaded the saved work and shown the page. */
export const ready = new Promise<void>((resolve) => (booted = resolve))
function showPage() {
  document.documentElement.classList.remove('booting')
  booted()
}

function setEditChannel(channel: EditChannelPref) {
  editChannel = channel
  wave.setEditChannel(channel)
  syncEditChannelButtons()
  saveUi()
}

async function init() {
  await favorites.load().catch((e: unknown) => setStatus(errorText(e)))
  await session.refresh()
  const recovered = await recoveryStatus({ takes, locks: takeLocks, save: (audio) => session.addTake(audio) }).catch(
    (e: unknown) => `Could not check for interrupted recordings: ${errorText(e)}`,
  )
  await scriptStore.load().catch((e: unknown) => setStatus(`Scripts load failed: ${errorText(e)}`))
  await multitrackStore.load(multitrack).catch((e: unknown) => setStatus(`Session load failed: ${errorText(e)}`))
  void renderTrackFx()
  const first = session.files[0]
  if (first) await fileCommands.open(first.id)
  if (recovered) setStatus(recovered)
  wave.setEditChannel(editChannel)
  syncEditChannelButtons()
  render()
  if (multitrackShell.wasShown()) multitrackShell.show(true)
  showPage()
  import('./presentation/offline.ts').then((m) => m.registerOfflineWorker(setStatus, () => !unsaved())).catch(() => {})
  await navigator.storage?.persist?.()
  await transport.listDevices().catch(() => {})
  await refreshFree().catch(() => {})
  setInterval(() => void refreshFree().catch(() => {}), 30_000)
}

init()
  .catch((e: unknown) => setStatus(`Startup failed: ${errorText(e)}`))
  .finally(showPage)
