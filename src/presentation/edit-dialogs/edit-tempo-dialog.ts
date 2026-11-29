// Edit Tempo (Cool Edit's dialog 206): the tempo of the open file or session, where its song starts, and Extract from
// Selection. OK applies it. Cancel and the close box change nothing.

import type { Tempo } from '../../domain/tempo.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import {
  EDIT_TEMPO_ID as ID,
  TEMPO_UNITS,
  beatAtEdited,
  changeUnit,
  extractFields,
  formatG,
  hasSelection,
  openingFields,
  readTempo,
  reformatBeatAt,
  resetToCursor,
  type TempoContext,
  type TempoFields,
  type TempoUnit,
} from './edit-tempo-model.ts'
import { EDIT_TEMPO_HELP, openHelp } from '../help-pages.ts'
import { openTapTempo } from './tap-tempo-dialog.ts'

export interface EditTempoOptions {
  tempo: Tempo
  context: TempoContext
  /** The unit Extract counts in, from the last time the dialog was used. */
  unit: TempoUnit
  /** Called on OK with the tempo, held to the dialog's limits, and the unit left in the list. */
  apply: (tempo: Tempo, unit: TempoUnit) => void
  /** The time now in ms, for the Tap dialog. */
  now: () => number
}

const unitAt = (label: string): TempoUnit => TEMPO_UNITS.find((u) => u.label === label)?.id ?? 'beats'

/** Opens Edit Tempo. */
export function openEditTempo(o: EditTempoOptions): DialogHandle {
  const h = openDialog('app/206')
  h.onHelp(() => openHelp(EDIT_TEMPO_HELP))
  let unit = o.unit
  const text = (id: number) => String(h.value(id))
  const read = (): TempoFields => ({
    highlighted: text(ID.highlighted),
    unit,
    beatAt: text(ID.beatAt),
    startMs: text(ID.startMs),
    bpm: text(ID.bpm),
    beatsPerBar: text(ID.beatsPerBar),
    beatLength: text(ID.beatLength),
    ticks: text(ID.ticks),
  })
  const show = (f: TempoFields) => {
    h.setValue(ID.highlighted, f.highlighted)
    h.setValue(ID.beatAt, f.beatAt)
    h.setValue(ID.startMs, f.startMs)
    h.setValue(ID.bpm, f.bpm)
    h.setValue(ID.beatsPerBar, f.beatsPerBar)
    h.setValue(ID.beatLength, f.beatLength)
    h.setValue(ID.ticks, f.ticks)
  }
  h.setOptions(
    ID.unit,
    TEMPO_UNITS.map((u) => u.label),
    TEMPO_UNITS.findIndex((u) => u.id === o.unit),
  )
  show(openingFields(o.tempo, o.context, o.unit))
  // The song start follows Current Beat At, so it isn't typed.
  h.setEnabled(ID.startMs, false)
  const extractable = hasSelection(o.context)
  h.setEnabled(ID.highlighted, extractable)
  h.setEnabled(ID.extract, extractable)
  // Cool Edit's template hides Tap... and nothing in Cool Edit opens its dialog; the app shows it.
  h.setVisible(ID.tap, true)

  h.onCommand(ID.extract, () => show(extractFields(read(), o.context)))
  h.onCommand(ID.unit, () => {
    const next = unitAt(text(ID.unit))
    show(changeUnit(read(), next))
    unit = next
  })
  h.onCommand(ID.reset, () => show(resetToCursor(read(), o.context)))
  h.control(ID.beatAt)?.addEventListener('blur', () => show(beatAtEdited(read(), o.context)))
  h.control(ID.bpm)?.addEventListener('blur', () => show(reformatBeatAt(read(), o.context)))
  h.onCommand(ID.tap, () =>
    openTapTempo({
      now: o.now,
      apply: (bpm) => {
        h.setValue(ID.bpm, formatG(bpm))
        show(reformatBeatAt(read(), o.context))
      },
    }),
  )
  h.onCommand(ID.ok, () => {
    const f = read()
    o.apply(readTempo(f), f.unit)
    h.close()
  })
  return h
}
