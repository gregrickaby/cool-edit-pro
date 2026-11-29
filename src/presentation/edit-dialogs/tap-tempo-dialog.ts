// Set Tempo by Tapping (Cool Edit's dialog 637): tap the mouse, or a finger, along to the beat and the box shows the
// tempo. OK hands it back.

import { addTap, bpmFromTaps } from '../../domain/tempo.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { formatG } from './edit-tempo-model.ts'
import { EDIT_TEMPO_HELP, openHelp } from '../help-pages.ts'

const ID = { ok: 1, bpm: 3524 } as const

export interface TapTempoOptions {
  /** The time now in ms. */
  now: () => number
  /** Called with the tapped tempo when the user presses OK after at least two taps. */
  apply: (bpm: number) => void
}

/** Opens Set Tempo by Tapping. A tap is a press anywhere in the dialog but on a button, the box or the title bar. */
export function openTapTempo(o: TapTempoOptions): DialogHandle {
  const h = openDialog('app/637')
  h.onHelp(() => openHelp(EDIT_TEMPO_HELP))
  let taps: number[] = []
  let bpm: number | null = null
  h.setEnabled(ID.ok, false)
  h.root.addEventListener('pointerdown', (e) => {
    const target = e.target instanceof Element ? e.target : null
    if (!target || target.closest('button, input, select, .dlg-title') || !target.closest('.dlg')) return
    taps = addTap(taps, o.now())
    bpm = bpmFromTaps(taps)
    h.setValue(ID.bpm, bpm === null ? '' : formatG(bpm))
    h.setEnabled(ID.ok, bpm !== null)
  })
  h.onCommand(ID.ok, () => {
    if (bpm === null) return
    o.apply(bpm)
    h.close()
  })
  return h
}
