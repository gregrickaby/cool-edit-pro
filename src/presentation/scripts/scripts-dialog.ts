// Options > Scripts & Batch Processing (Cool Edit's dialog 120), a modeless window: a collection of scripts, the New
// Script group that records the commands the user runs while it is open, and Run Script. Edit Script File downloads the
// open collection as a `.scp` file. Batch Run hands the selected script to Batch Process, through `batch`.

import { errorText } from '../../domain/error-text.ts'
import { ScriptPlayer } from '../../application/script-player.ts'
import type { RecorderState, ScriptRecorder } from '../../application/script-recorder.ts'
import type { ScriptHost } from '../../application/ports.ts'
import type { ScriptStore } from '../../application/script-store.ts'
import { SCRIPT_MAX_BYTES, scriptModeFor, type Script } from '../../domain/script.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { SCRIPTS_HELP, openHelp } from '../help-pages.ts'
import {
  MODE_LABELS,
  SCRIPTS_ID as ID,
  collectionChoice,
  collectionText,
  darkMode,
  descriptionLines,
  descriptionText,
  scriptTitles,
  scriptsEnabled,
  type ScriptPrefs,
  type ScriptsState,
} from './scripts-model.ts'

/** What the dialog keeps between openings: the title typed, a recorded script not yet added, and whether one runs. */
export interface ScriptsSession {
  title: string
  pending: Script | null
  playing: boolean
}

export interface ScriptsDialogOptions {
  store: ScriptStore
  recorder: ScriptRecorder
  session: ScriptsSession
  host: ScriptHost
  prefs: ScriptPrefs
  savePrefs: (prefs: ScriptPrefs) => void
  recorderState: () => RecorderState
  pickFile: (accept: string, maxBytes: number) => Promise<{ name: string; bytes: Uint8Array } | null>
  download: (fileName: string, text: string) => void
  prompt: (message: string, initial: string) => string | null
  status: (message: string) => void
  /** Opens Batch Process for a Works on Current Wave script. */
  batch: (script: Script) => void
  /** Redraws whichever Scripts window is open now, which may be a newer one than this. */
  refreshOpen: () => void
}

export interface ScriptsWindow {
  handle: DialogHandle
  /** Redraws the buttons and the mode labels, for when the open wave or the selection changed. */
  refresh: () => void
}

/** Opens the window. */
export function openScripts(o: ScriptsDialogOptions): ScriptsWindow {
  const h = openDialog('app/120', { modeless: true })
  const s = o.session
  let selected = -1
  const text = (id: number) => String(h.value(id))
  const selectedScript = (): Script | null => o.store.scripts[selected] ?? null

  function state(): ScriptsState {
    const phase = o.recorder.active ? 'recording' : s.pending ? 'stopped' : 'idle'
    return {
      title: s.title,
      phase,
      selected: selectedScript(),
      waveMode: scriptModeFor(o.host.state()),
      recordedMode: o.recorder.active ? o.recorder.mode : (s.pending?.mode ?? 1),
      playing: s.playing,
      hasCollection: o.store.name !== null,
    }
  }

  function showList() {
    h.setOptions(ID.list, scriptTitles(o.store.scripts))
    const list = h.control(ID.list)
    if (list instanceof HTMLSelectElement) list.selectedIndex = selected
    h.setText(ID.collection, collectionText(o.store.name))
  }

  let drawn = ''
  function refresh() {
    if (h.closed) return
    const st = state()
    const key = [
      st.title.trim() === '',
      st.phase,
      selected,
      st.selected?.mode,
      st.waveMode,
      st.recordedMode,
      st.playing,
      st.hasCollection,
    ].join('|')
    if (key === drawn) return
    drawn = key
    const on = scriptsEnabled(st)
    h.setEnabled(ID.record, on.record)
    h.setEnabled(ID.stop, on.stop)
    h.setEnabled(ID.add, on.add)
    h.setEnabled(ID.clear, on.clear)
    h.setEnabled(ID.run, on.run)
    h.setEnabled(ID.batchRun, on.batchRun)
    h.setEnabled(ID.openCollection, on.openCollection)
    h.setEnabled(ID.title, on.title)
    h.setEnabled(ID.editFile, on.download)
    const dark = darkMode(st)
    for (const mode of [1, 2, 4] as const) h.setEnabled(MODE_LABELS[mode], mode === dark)
  }

  function select(index: number) {
    selected = index
    h.setValue(ID.description, descriptionText(selectedScript()))
    showList()
    refresh()
  }

  const fail = (e: unknown) => o.status(errorText(e))

  h.setValue(ID.title, s.title)
  h.setValue(ID.pause, o.prefs.pauseAtDialogs)
  h.setValue(ID.alert, o.prefs.alertWhenComplete)
  h.setValue(ID.relative, o.prefs.relativeToCursor)
  showList()
  refresh()

  const readPrefs = (): ScriptPrefs => ({
    pauseAtDialogs: h.value(ID.pause) === true,
    alertWhenComplete: h.value(ID.alert) === true,
    relativeToCursor: h.value(ID.relative) === true,
  })
  for (const id of [ID.pause, ID.alert, ID.relative]) h.onCommand(id, () => o.savePrefs(readPrefs()))

  h.onCommand(ID.title, () => {
    s.title = text(ID.title)
    refresh()
  })
  h.onCommand(ID.list, () => {
    const list = h.control(ID.list)
    select(list instanceof HTMLSelectElement ? list.selectedIndex : -1)
  })

  h.onCommand(ID.openCollection, () => {
    const choice = collectionChoice(
      o.prompt('Name a new collection. Leave the name empty to open a script file.', 'Scripts'),
    )
    if (choice.kind === 'cancel') return
    const done = choice.kind === 'new' ? o.store.create(choice.name) : openCollectionFile()
    done.then(() => select(-1), fail)
  })
  async function openCollectionFile() {
    const file = await o.pickFile('.scp,text/plain', SCRIPT_MAX_BYTES)
    if (!file) return
    await o.store.open(file.name, new TextDecoder().decode(file.bytes))
  }

  h.onCommand(ID.editFile, () => {
    const scp = o.store.text()
    if (scp !== null) o.download(`${o.store.name ?? 'Scripts'}.scp`, scp)
  })

  h.onCommand(ID.record, () => {
    s.pending = null
    o.recorder.start(s.title.trim(), o.recorderState())
    o.status(`Recording “${s.title.trim()}”.`)
    refresh()
  })
  h.onCommand(ID.stop, () => {
    s.pending = o.recorder.stop(descriptionLines(text(ID.description)))
    o.status(`Stopped recording “${s.pending.title}”.`)
    refresh()
  })
  h.onCommand(ID.clear, () => {
    if (o.recorder.active) o.recorder.stop()
    s.pending = null
    h.setValue(ID.description, descriptionText(selectedScript()))
    refresh()
  })
  async function addPending(script: Script) {
    script.description = descriptionLines(text(ID.description))
    const index = await o.store.add(script)
    s.pending = null
    s.title = ''
    h.setValue(ID.title, '')
    o.status(`Added “${script.title}” to the collection.`)
    select(index)
  }
  h.onCommand(ID.add, () => {
    if (s.pending) addPending(s.pending).catch(fail)
  })

  async function runScript(script: Script) {
    s.playing = true
    refresh()
    try {
      const result = await new ScriptPlayer(o.host, readPrefs()).play(script)
      if (result.ok) o.status(`Ran “${script.title}”.`)
      else if (result.stopped) o.status(`Stopped “${script.title}”.`)
    } finally {
      s.playing = false
      o.refreshOpen()
    }
  }
  h.onCommand(ID.run, () => {
    const script = selectedScript()
    if (script) runScript(script).catch(fail)
  })

  h.onCommand(ID.batchRun, () => {
    const script = selectedScript()
    if (script) o.batch(script)
  })

  h.onHelp(() => openHelp(SCRIPTS_HELP))
  return { handle: h, refresh }
}
