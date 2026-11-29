// The multitrack Loop Duplicate dialog (Cool Edit's dialog 200): how many copies to put after each selected block,
// end to end or a set time apart.

import { openDialog, type DialogHandle } from '../dialog.ts'
import { MULTITRACK_HELP, openHelp } from '../help-pages.ts'
import { LOOP_DUPLICATE_ID as ID, readLoopDuplicate } from './loop-duplicate-model.ts'
import { formatTimeAs } from '../waveform.ts'

export interface LoopDuplicateOptions {
  sampleRate: number
  /** The first selected block's length in frames: the spacing the dialog starts with. */
  blockFrames: number
  /** Called on OK with the count and, for Evenly Spaced, the spacing in frames. */
  apply: (times: number, spacing?: number) => void
}

/** Opens Loop Duplicate. */
export function openLoopDuplicate(o: LoopDuplicateOptions): DialogHandle {
  const h = openDialog('app/200')
  h.onHelp(() => openHelp(MULTITRACK_HELP))
  h.setValue(ID.times, '1')
  h.setValue(ID.noGaps, true)
  h.setValue(ID.spacing, formatTimeAs('decimal', o.blockFrames, o.sampleRate))
  const sync = () => h.setEnabled(ID.spacing, h.value(ID.evenly) === true)
  sync()
  h.onCommand(ID.noGaps, sync)
  h.onCommand(ID.evenly, sync)
  h.onCommand(ID.ok, () => {
    const r = readLoopDuplicate(
      String(h.value(ID.times)),
      h.value(ID.evenly) === true,
      String(h.value(ID.spacing)),
      o.sampleRate,
    )
    // A count or spacing that can't be read leaves the dialog open.
    if (!r) return
    o.apply(r.times, r.spacing)
    h.close()
  })
  return h
}
