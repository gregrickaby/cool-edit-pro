// File > New: Cool Edit's New Waveform dialog.

import type { SampleFormat } from '../../domain/audio.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { SAMPLE_RATES, parseSampleRate } from './new-waveform-model.ts'

const ID = {
  ok: 1,
  help: 222,
  rate: 321,
  rateList: 3065,
  mono: 107,
  stereo: 108,
  bits8: 110,
  bits16: 111,
  bits32: 112,
  // Cool Edit's Multitrack session options; a lone waveform has no session.
  sessionPanel: 3029,
  sessionNote: 3036,
  useDefaultSession: 3037,
} as const

const BITS_IDS = [
  [8, ID.bits8],
  [16, ID.bits16],
  [32, ID.bits32],
] as const

export interface NewWaveformOptions {
  /** The format the dialog starts with. */
  format: SampleFormat
  /** Called with the chosen format when the user presses OK. */
  create: (format: SampleFormat) => void
}

/** Opens the New Waveform dialog. */
export function openNewWaveform(o: NewWaveformOptions): DialogHandle {
  const h = openDialog('app/157', { disabled: [ID.help] })
  h.setVisible(ID.sessionNote, false)
  h.setVisible(ID.useDefaultSession, false)
  h.setVisible(ID.sessionPanel, false)
  h.setOptions(
    ID.rateList,
    SAMPLE_RATES.map((r) => String(r)),
  )
  h.setValue(ID.rate, String(o.format.sampleRate))
  h.onCommand(ID.rateList, (v) => {
    if (typeof v === 'string' && v) h.setValue(ID.rate, v)
  })
  h.setValue(o.format.channels === 1 ? ID.mono : ID.stereo, true)
  for (const [bits, id] of BITS_IDS) if (bits === o.format.bits) h.setValue(id, true)
  const sync = () => h.setEnabled(ID.ok, parseSampleRate(String(h.value(ID.rate))) !== null)
  h.onCommand(ID.rate, sync)
  h.onCommand(ID.rateList, sync)
  sync()
  h.onCommand(ID.ok, () => {
    const sampleRate = parseSampleRate(String(h.value(ID.rate)))
    if (sampleRate === null) return
    const bits = BITS_IDS.find(([, id]) => h.value(id) === true)?.[0] ?? o.format.bits
    o.create({ sampleRate, bits, channels: h.value(ID.mono) === true ? 1 : 2 })
    h.close()
  })
  return h
}
