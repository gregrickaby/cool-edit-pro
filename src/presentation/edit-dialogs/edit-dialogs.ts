// File > New, Adjust Sample Rate, Edit Tempo, Convert Sample Type, and Options > Settings: the openers and what they save.
// main.ts builds it with the session, the editor and the dialog openers.

import type { Editor } from '../../domain/editor.ts'
import type { Multitrack } from '../../application/multitrack.ts'
import type { Session } from '../../application/session.ts'
import type { SampleFormat } from '../../domain/audio.ts'
import { errorText } from '../../domain/error-text.ts'
import type { openAdjustRate } from './adjust-rate-dialog.ts'
import type { openConvertType } from './convert-type-dialog.ts'
import { describeFormat } from './convert-type-model.ts'
import type { openEditTempo } from './edit-tempo-dialog.ts'
import type { TempoUnit } from './edit-tempo-model.ts'
import type { openNewWaveform } from './new-waveform-dialog.ts'
import { FORMAT_KEY, serializeFormat } from './new-waveform-model.ts'
import type { openSettings } from './settings-dialog.ts'
import { DISPLAY_KEY, serializeDisplayPrefs, type DisplayPrefs } from './settings-model.ts'

export interface EditDialogsDeps {
  session: Pick<
    Session,
    | 'openId'
    | 'defaultFormat'
    | 'tempo'
    | 'newFile'
    | 'setDefaultFormat'
    | 'adjustSampleRate'
    | 'convertSampleType'
    | 'setTempo'
  >
  editor: Pick<Editor, 'format' | 'selection' | 'cursor'>
  multitrack: Pick<Multitrack, 'range' | 'tempo' | 'session' | 'cursor' | 'setTempo'>
  storage: Pick<Storage, 'setItem'>
  multitrackShown: () => boolean
  displayPrefs: () => DisplayPrefs
  /** Puts new display prefs into effect: the colors, the views and the editor. */
  applyDisplay: (prefs: DisplayPrefs) => void
  stopPlayback: () => void
  /** Redraws the open wave and the Files tab after a file opened. */
  fileOpened: () => void
  render: () => void
  renderMultitrack: () => void
  scheduleSave: () => void
  setStatus: (text: string) => void
  now: () => number
  openNewWaveform: typeof openNewWaveform
  openAdjustRate: typeof openAdjustRate
  openEditTempo: typeof openEditTempo
  openConvertType: typeof openConvertType
  openSettings: typeof openSettings
}

export interface EditDialogs {
  /** File > New. */
  openNew: () => void
  /** Edit > Adjust Sample Rate. */
  openAdjustRate: () => void
  /** Edit Tempo: the open file's tempo, or the session's in the Multitrack View. */
  openEditTempo: () => void
  /** Edit > Convert Sample Type. */
  openConvert: () => void
  /** Options > Settings. */
  openSettings: () => void
}

export function createEditDialogs(deps: EditDialogsDeps): EditDialogs {
  const { session, editor, multitrack, setStatus } = deps
  /** The unit Edit Tempo's Extract counts in, kept until the page closes. */
  let tempoUnit: TempoUnit = 'beats'

  async function createNew(format: SampleFormat) {
    try {
      const f = await session.newFile(format)
      if (session.openId === f.id) {
        deps.fileOpened()
        setStatus(`Created “${f.name}”.`)
      } else setStatus(`Added “${f.name}” to the Files tab.`)
      deps.render()
    } catch (e) {
      setStatus(errorText(e))
    }
  }

  function openNew() {
    deps.openNewWaveform({
      format: session.defaultFormat,
      create: (format) => {
        session.setDefaultFormat(format)
        try {
          deps.storage.setItem(FORMAT_KEY, serializeFormat(format))
        } catch {
          // Storage can be blocked. The format still holds for this visit.
        }
        deps.stopPlayback()
        void createNew(format)
      },
    })
  }

  function openAdjustRate() {
    deps.openAdjustRate({
      sampleRate: editor.format.sampleRate,
      adjust: (rate) => {
        deps.stopPlayback()
        if (session.adjustSampleRate(rate)) setStatus(`Sample rate set to ${rate} Hz.`)
        deps.render()
      },
    })
  }

  function openEditTempo() {
    const inSession = deps.multitrackShown()
    const selection = inSession ? multitrack.range : editor.selection
    deps.openEditTempo({
      tempo: inSession ? multitrack.tempo : session.tempo,
      context: {
        sampleRate: inSession ? multitrack.session.sampleRate : editor.format.sampleRate,
        selection: selection ? { start: selection.start, end: selection.end } : null,
        cursor: inSession ? multitrack.cursor : editor.cursor,
      },
      unit: tempoUnit,
      now: deps.now,
      apply: (tempo, unit) => {
        tempoUnit = unit
        if (inSession) {
          multitrack.setTempo(tempo)
          deps.renderMultitrack()
          deps.scheduleSave()
        } else
          session
            .setTempo(tempo)
            .catch((e: unknown) => setStatus(`The tempo could not be saved: ${errorText(e)}`))
            .then(() => deps.render())
      },
    })
  }

  function openConvert() {
    deps.openConvertType({
      format: editor.format,
      symmetric: deps.displayPrefs().symmetricDither,
      convert: (options) => {
        deps.stopPlayback()
        try {
          if (session.convertSampleType(options)) setStatus(`Converted to ${describeFormat(editor.format)}.`)
        } catch (e) {
          setStatus(`Convert failed: ${errorText(e)}`)
        }
        deps.render()
      },
    })
  }

  function openSettings() {
    deps.openSettings({
      prefs: deps.displayPrefs(),
      apply: (prefs) => {
        deps.applyDisplay(prefs)
        try {
          deps.storage.setItem(DISPLAY_KEY, serializeDisplayPrefs(prefs))
        } catch {
          // Storage can be blocked. The setting still holds for this visit.
        }
      },
    })
  }

  return { openNew, openAdjustRate, openEditTempo, openConvert, openSettings }
}
