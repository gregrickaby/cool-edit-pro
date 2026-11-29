// Multitrack View > Advanced Session Properties (Cool Edit's property sheet): General, Mixing, Tempo, Metronome and
// Notes. OK applies every tab at once. Cancel and the close box change nothing. The controls for features the app
// doesn't have stay greyed.

import { DEFAULT_METRONOME, SOUND_SETS, type Metronome, type Signature } from '../../domain/metronome.ts'
import type { Tempo } from '../../domain/tempo.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import {
  beatAtEdited,
  formatG,
  openingFields,
  readTempo,
  reformatBeatAt,
  resetToCursor,
  type TempoContext,
  type TempoFields,
} from '../edit-dialogs/edit-tempo-model.ts'
import { SESSION_PROPS_HELP, openHelp } from '../help-pages.ts'
import {
  CUSTOM_SIGNATURE_ID,
  GENERAL_ID,
  KEY_NAMES,
  METRONOME_ID,
  MIXING_ID,
  NOTES_ID,
  SESSION_FRAME_ID,
  SESSION_TABS,
  TEMPO_TAB_ID,
  canDeleteSignature,
  customSignature,
  formatDescription,
  metronomeFromFields,
  offsetFromText,
  offsetText,
  sessionFrame,
  sessionId,
  sessionPages,
  signatureFields,
  signatureList,
  volumeText,
  withSignature,
  type OffsetContext,
  type SessionTab,
} from './session-props-model.ts'

/** What the dialog starts with. */
export interface SessionPropsState {
  tempo: Tempo
  metronome: Metronome
  smpteStartMs: number
  /** 0 for none, else 1 (C) to 12 (B). */
  key: number
  notes: string
  /** The Pre-Mixing bit depth. */
  bits: 16 | 32
}

/** What OK hands back. */
export type SessionPropsResult = SessionPropsState

export interface SessionPropsOptions {
  state: SessionPropsState
  /** The session's rate, cursor and time format. */
  offset: OffsetContext
  cursor: number
  /** The custom signatures, kept by the page between sessions. */
  custom: readonly Signature[]
  saveCustom: (custom: Signature[]) => void
  /** The tab to show first. Defaults to the one used last. */
  tab?: SessionTab
  apply: (result: SessionPropsResult) => void
}

const gen = (id: number) => sessionId('general', id)
const mix = (id: number) => sessionId('mixing', id)
const tmp = (id: number) => sessionId('tempo', id)
const met = (id: number) => sessionId('metronome', id)

/** The tab shown last, kept until the page closes, as Cool Edit keeps it in its prefs. */
let lastTab: SessionTab = 'general'

const tabIndex = (tab: SessionTab) => SESSION_TABS.findIndex((t) => t.id === tab)

/** Opens Advanced Session Properties. */
export function openSessionProps(o: SessionPropsOptions): DialogHandle {
  const h = openDialog(sessionFrame(), {
    tabs: SESSION_TABS.map((t, i) => ({ label: t.label, page: sessionPages()[i] })),
  })
  h.onHelp(() => openHelp(SESSION_PROPS_HELP))
  const text = (id: number) => String(h.value(id))
  const s = o.state
  h.selectTab(tabIndex(o.tab ?? lastTab))
  h.onTabChange((i) => {
    lastTab = SESSION_TABS[i]?.id ?? 'general'
  })

  // General
  let offsetMs = s.smpteStartMs
  const showOffset = () => h.setValue(gen(GENERAL_ID.offset), offsetText(offsetMs, o.offset))
  showOffset()
  h.setText(gen(GENERAL_ID.format), formatDescription(o.offset.format, o.offset.customFps))
  h.control(gen(GENERAL_ID.offset))?.addEventListener('blur', () => {
    offsetMs = offsetFromText(text(gen(GENERAL_ID.offset)), o.offset, offsetMs)
    showOffset()
  })
  h.setOptions(gen(GENERAL_ID.key), KEY_NAMES, s.key)
  // Format... opens a menu of time formats, which View > Display Time Format already is.
  h.setEnabled(gen(GENERAL_ID.formatButton), false)

  // Mixing. The mixer runs in 32-bit float with Cool Edit's pan law, and has no busses.
  h.setValue(mix(MIXING_ID.bits16), s.bits === 16)
  h.setValue(mix(MIXING_ID.bits32), s.bits !== 16)
  h.setValue(mix(MIXING_ID.panLog), true)
  h.setValue(mix(MIXING_ID.panSine), false)
  h.setValue(mix(MIXING_ID.masterPre), true)
  h.setValue(mix(MIXING_ID.masterPost), false)
  for (const id of [MIXING_ID.panSine, MIXING_ID.masterPre, MIXING_ID.masterPost, MIXING_ID.setDefault])
    h.setEnabled(mix(id), false)

  // Tempo
  const tempoContext: TempoContext = { sampleRate: o.offset.sampleRate, selection: null, cursor: o.cursor }
  const readTempoFields = (): TempoFields => ({
    highlighted: '0',
    unit: 'beats',
    beatAt: text(tmp(TEMPO_TAB_ID.beatAt)),
    startMs: text(tmp(TEMPO_TAB_ID.startMs)),
    bpm: text(tmp(TEMPO_TAB_ID.bpm)),
    beatsPerBar: text(tmp(TEMPO_TAB_ID.beatsPerBar)),
    beatLength: text(tmp(TEMPO_TAB_ID.beatLength)),
    ticks: text(tmp(TEMPO_TAB_ID.ticks)),
  })
  const showTempo = (f: TempoFields) => {
    h.setValue(tmp(TEMPO_TAB_ID.beatAt), f.beatAt)
    h.setValue(tmp(TEMPO_TAB_ID.startMs), f.startMs)
    h.setValue(tmp(TEMPO_TAB_ID.bpm), f.bpm)
    h.setValue(tmp(TEMPO_TAB_ID.beatsPerBar), f.beatsPerBar)
    h.setValue(tmp(TEMPO_TAB_ID.beatLength), f.beatLength)
    h.setValue(tmp(TEMPO_TAB_ID.ticks), f.ticks)
  }
  showTempo(openingFields(s.tempo, tempoContext, 'beats'))
  // The song start follows Cursor At, so it isn't typed.
  h.setEnabled(tmp(TEMPO_TAB_ID.startMs), false)
  h.onCommand(tmp(TEMPO_TAB_ID.reset), () => showTempo(resetToCursor(readTempoFields(), tempoContext)))
  h.control(tmp(TEMPO_TAB_ID.beatAt))?.addEventListener('blur', () =>
    showTempo(beatAtEdited(readTempoFields(), tempoContext)),
  )
  for (const id of [TEMPO_TAB_ID.bpm, TEMPO_TAB_ID.beatsPerBar, TEMPO_TAB_ID.beatLength, TEMPO_TAB_ID.ticks])
    h.control(tmp(id))?.addEventListener('blur', () => showTempo(reformatBeatAt(readTempoFields(), tempoContext)))

  // Metronome
  let custom = [...o.custom]
  let list = signatureList(custom, s.metronome)
  const showSignature = (name: string) => {
    const i = Math.max(
      0,
      list.findIndex((x) => x.name === name),
    )
    h.setOptions(
      met(METRONOME_ID.signature),
      list.map((x) => x.name),
      i,
    )
    h.setEnabled(met(METRONOME_ID.delete), canDeleteSignature(list[i].name, custom))
  }
  const showFields = (sig: Signature) => {
    const f = signatureFields(sig)
    h.setValue(met(METRONOME_ID.pattern), f.pattern)
    h.setValue(met(METRONOME_ID.beats), f.beats)
    h.setValue(met(METRONOME_ID.noteLen), f.noteLen)
  }
  const m = s.metronome
  h.setValue(met(METRONOME_ID.enable), m.enabled)
  h.setOptions(met(METRONOME_ID.soundSet), SOUND_SETS, m.soundSet)
  // The browser plays through one output.
  h.setOptions(met(METRONOME_ID.outputTo), ['Default Output'], 0)
  h.setEnabled(met(METRONOME_ID.outputTo), false)
  h.setValue(met(METRONOME_ID.volume), volumeText(m.volumeDb))
  showSignature(m.signature)
  h.setValue(met(METRONOME_ID.pattern), m.pattern)
  h.setValue(met(METRONOME_ID.beats), formatG(list.find((x) => x.name === m.signature)?.beatsPerBar ?? 4))
  h.setValue(met(METRONOME_ID.noteLen), formatG(m.noteLen))
  h.setEnabled(met(METRONOME_ID.beats), false)
  h.onCommand(met(METRONOME_ID.signature), (name) => {
    const sig = list.find((x) => x.name === name)
    if (!sig) return
    showFields(sig)
    h.setEnabled(met(METRONOME_ID.delete), canDeleteSignature(sig.name, custom))
  })
  h.onCommand(met(METRONOME_ID.addCustom), () =>
    openCustomSignature({
      custom,
      apply: (sig) => {
        custom = withSignature(custom, sig)
        o.saveCustom(custom)
        list = signatureList(custom, { ...m, signature: sig.name, pattern: sig.pattern, noteLen: sig.noteLen })
        showSignature(sig.name)
        showFields(sig)
      },
    }),
  )
  h.onCommand(met(METRONOME_ID.delete), () => {
    const name = text(met(METRONOME_ID.signature))
    if (!canDeleteSignature(name, custom) || !window.confirm(`Are you sure you want to delete ${name}?`)) return
    custom = custom.filter((x) => x.name !== name)
    o.saveCustom(custom)
    list = signatureList(custom, DEFAULT_METRONOME)
    showSignature(DEFAULT_METRONOME.signature)
    showFields(list.find((x) => x.name === DEFAULT_METRONOME.signature) ?? list[0])
  })

  // Notes
  h.setValue(sessionId('notes', NOTES_ID.text), s.notes)

  h.onCommand(SESSION_FRAME_ID.ok, () => {
    const fields = readTempoFields()
    const on = (id: number) => h.value(id) === true
    const outputs = h.control(met(METRONOME_ID.soundSet))
    const soundSet = outputs instanceof HTMLSelectElement ? outputs.selectedIndex : m.soundSet
    o.apply({
      tempo: readTempo(fields),
      metronome: metronomeFromFields(
        {
          enabled: on(met(METRONOME_ID.enable)),
          soundSet,
          outDev: m.outDev,
          volume: text(met(METRONOME_ID.volume)),
          signature: text(met(METRONOME_ID.signature)),
          pattern: text(met(METRONOME_ID.pattern)),
          noteLen: text(met(METRONOME_ID.noteLen)),
        },
        m,
      ),
      smpteStartMs: offsetFromText(text(gen(GENERAL_ID.offset)), o.offset, offsetMs),
      key: Math.max(0, KEY_NAMES.indexOf(text(gen(GENERAL_ID.key)))),
      notes: text(sessionId('notes', NOTES_ID.text)),
      bits: on(mix(MIXING_ID.bits16)) ? 16 : 32,
    })
    h.close()
  })
  return h
}

interface CustomSignatureOptions {
  custom: readonly Signature[]
  apply: (signature: Signature) => void
}

/** Customize Metronome Time Signature (dialog 723): a name, a pattern and the time signature. Add keeps it. */
function openCustomSignature(o: CustomSignatureOptions): DialogHandle {
  const h = openDialog('app/723')
  const id = CUSTOM_SIGNATURE_ID
  h.setValue(id.pattern, '1 3 3 3')
  h.setValue(id.beatsPerBar, '4')
  h.setValue(id.noteLen, '4')
  h.onHelp(() => openHelp(SESSION_PROPS_HELP))
  h.onCommand(SESSION_FRAME_ID.ok, () => {
    const result = customSignature(
      {
        name: String(h.value(id.name)),
        pattern: String(h.value(id.pattern)),
        beatsPerBar: String(h.value(id.beatsPerBar)),
        noteLen: String(h.value(id.noteLen)),
      },
      o.custom,
    )
    if ('error' in result) {
      window.alert(result.error)
      return
    }
    o.apply(result.signature)
    h.close()
  })
  return h
}
