// Generate > Silence: one field in seconds. OK puts the silence at the cursor, or in place of the selection. The
// template isn't in cool-edit-ui.ts, so it is written out here by hand, structure only, as the generated templates are.

import type { DialogTemplate } from '../cool-edit-ui.ts'
import { openHelp, SILENCE_HELP } from '../help-pages.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { silenceDefaults } from '../../domain/effects/silence.ts'
import type { EffectStep } from '../../domain/settings.ts'

const ID = { ok: 1, seconds: 230, help: 222 } as const

export const SILENCE_TEMPLATE: DialogTemplate = {
  caption: 'Generate Silence',
  w: 174,
  h: 55,
  style: 2429026496,
  font: { size: 8, face: 'Helv' },
  controls: [
    ['STATIC', 65535, 4, 6, 48, 8, '&Silence Time', 1342308354],
    ['EDIT', ID.seconds, 58, 4, 32, 12, '', 1350631552],
    ['STATIC', 65535, 92, 7, 28, 8, 'seconds', 1342308352],
    ['PUSH', ID.ok, 130, 4, 40, 14, 'OK', 1342242816],
    ['PUSH', 2, 130, 22, 40, 14, 'Cancel', 1342242816],
    ['PUSH', ID.help, 130, 38, 40, 14, '&Help', 1342242816],
  ],
}

/** Cool Edit sets no upper limit. This one keeps a run's buffers to a size the browser can hold, as Noise does. */
export const SILENCE_MAX_SECONDS = 3600

/** Cool Edit's field reads at most 28 characters. */
const FIELD_CHARS = 28

/** The field opens on the last duration, or on 1 second when that is 0 or less. */
export const initialSeconds = (last: number): number => (last > 0 ? last : 1)

const trimZeros = (s: string) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s)

/** The duration as C's `%g` writes it: 6 significant digits, trailing zeros dropped. */
export function formatSeconds(v: number): string {
  if (v === 0 || !Number.isFinite(v)) return String(v)
  const [mantissa, exp] = v.toExponential(5).split('e')
  const x = Number(exp)
  if (x < -4 || x >= 6) return `${trimZeros(mantissa)}e${x < 0 ? '-' : '+'}${String(Math.abs(x)).padStart(2, '0')}`
  return trimZeros(v.toFixed(5 - x))
}

/** The field as C's `atof` reads it: the leading number, or 0 when there's none. */
export function parseSeconds(text: string): number {
  const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(0, FIELD_CHARS))
  return m ? Number(m[0]) : 0
}

/** The step OK runs, or null when the duration is 0 or less, which Cool Edit takes as nothing to do. */
export function silenceStep(seconds: number): EffectStep | null {
  if (!(seconds > 0)) return null
  return { effect: 'silence', params: { durationSeconds: Math.min(seconds, SILENCE_MAX_SECONDS) } }
}

export interface SilenceDialogOptions {
  /** Whether a generator can run now. OK stays off when it can't. */
  canGenerate: boolean
  run: (steps: EffectStep[], label: string) => void
}

// The last duration, kept for the session as Cool Edit keeps it in its settings.
let lastSeconds = silenceDefaults.durationSeconds

/** Opens the Generate Silence dialog. */
export function openSilence(o: SilenceDialogOptions): DialogHandle {
  const h = openDialog(SILENCE_TEMPLATE, { disabled: [ID.help, ...(o.canGenerate ? [] : [ID.ok])] })
  h.onHelp(() => openHelp(SILENCE_HELP))
  h.setValue(ID.seconds, formatSeconds(initialSeconds(lastSeconds)))
  h.onCommand(ID.ok, () => {
    lastSeconds = parseSeconds(String(h.value(ID.seconds)))
    h.close('close')
    const step = silenceStep(lastSeconds)
    if (step) o.run([step], 'Generating Silence')
  })
  return h
}
