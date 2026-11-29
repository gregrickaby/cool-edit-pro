// Edit > Adjust Sample Rate: Cool Edit opens its New Waveform dialog (157) with only the Sample Rate group shown.
// OK relabels the file's rate without resampling, so it plays faster or slower.

import { dialogs } from '../cool-edit-ui.ts'
import type { DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { ADJUST_RATE_HELP, openHelp } from '../help-pages.ts'
import { adjustedRate } from './adjust-rate-model.ts'
import { SAMPLE_RATES } from './new-waveform-model.ts'

const ID = { ok: 1, help: 222, rate: 321, rateList: 3065 } as const

// The Channels and Resolution groups, their buttons and the session options, hidden as Cool Edit hides them.
const HIDDEN = [2060, 107, 108, 3156, 110, 111, 112, 3029, 3036, 3037]

const TEMPLATE: DialogTemplate = { ...dialogs['app/157'], caption: 'Adjust Sample Rate' }

export interface AdjustRateOptions {
  /** The file's rate now. */
  sampleRate: number
  /** Called with the new rate when the user presses OK. */
  adjust: (sampleRate: number) => void
}

/** Opens the Adjust Sample Rate dialog. */
export function openAdjustRate(o: AdjustRateOptions): DialogHandle {
  const h = openDialog(TEMPLATE)
  h.onHelp(() => openHelp(ADJUST_RATE_HELP))
  for (const id of HIDDEN) h.setVisible(id, false)
  h.setOptions(
    ID.rateList,
    SAMPLE_RATES.map((r) => String(r)),
  )
  h.setValue(ID.rate, String(o.sampleRate))
  h.onCommand(ID.rateList, (v) => {
    if (typeof v === 'string' && v) h.setValue(ID.rate, v)
  })
  const sync = () => h.setEnabled(ID.ok, adjustedRate(String(h.value(ID.rate))) !== null)
  h.onCommand(ID.rate, sync)
  h.onCommand(ID.rateList, sync)
  sync()
  h.onCommand(ID.ok, () => {
    const rate = adjustedRate(String(h.value(ID.rate)))
    if (rate === null) return
    h.close()
    o.adjust(rate)
  })
  return h
}
