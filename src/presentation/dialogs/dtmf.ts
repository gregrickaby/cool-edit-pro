// Generate DTMF Signals (dtmf/100): the dial string, timing, signal type, amplitude, twist, and the keypad's custom
// tones. OK puts the signal at the cursor, or in place of the selection. The dialog has no Bypass box.

import { dtmfDefaults, dtmfFrames } from '../../domain/effects/dtmf.ts'
import type { DtmfSignals } from '../../domain/effects/dtmf.ts'
import type { DtmfParams, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindNumber, lock, mountPresetBox, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

export const DTMF_ROWS = [697, 770, 852, 941] as const
export const DTMF_COLS = [1209, 1336, 1477, 1633] as const

/** The dialog's limits: times in ms, the amplitude in %, the twist in dB, and the custom tones in Hz. */
export const TONE_SPEC: ValueSpec = { min: 1, max: 10000, decimals: 0 }
export const BREAK_SPEC: ValueSpec = { min: 0, max: 10000, decimals: 0 }
export const PAUSE_SPEC: ValueSpec = { min: 1, max: 10000, decimals: 0 }
export const AMPLITUDE_SPEC: ValueSpec = { min: 0, max: 200, decimals: 0 }
export const TWIST_SPEC: ValueSpec = { min: -100, max: 100, decimals: 1 }
export const HZ_SPEC: ValueSpec = { min: 0, max: 50000, decimals: 0 }

/** The characters a dial string can hold for a signal type, then the pause character. Keys are case sensitive. */
export function usableCharacters(signals: DtmfSignals, pauseCharacter: string): string {
  return `${signals === 'mf' ? '1234567890*#abc' : '1234567890*#abcd'}${pauseCharacter.slice(0, 1)}`
}

/** What the keypad's tone fields show: DTMF's standard tones, the custom ones, or nothing for MF. */
export function keypadTones(p: DtmfParams): { low: (number | null)[]; high: (number | null)[] } {
  if (p.signals === 'mf') return { low: DTMF_ROWS.map(() => null), high: DTMF_COLS.map(() => null) }
  if (p.signals === 'dtmf') return { low: [...DTMF_ROWS], high: [...DTMF_COLS] }
  return { low: [...p.lowHz], high: [...p.highHz] }
}

/** Reset to DTMF: the custom tones go back to the standard ones. */
export const resetToDtmf = (p: DtmfParams): DtmfParams => ({ ...p, lowHz: [...DTMF_ROWS], highHz: [...DTMF_COLS] })

/** The step OK and Preview run. */
export const dtmfStep = (p: DtmfParams): EffectStep => ({ effect: 'dtmf', params: structuredClone(p) })

/** Preview plays at most this much of the dial string. */
export const PREVIEW_MAX_SECONDS = 30

/** The step Preview runs: the dial string cut, from the end, to at most `PREVIEW_MAX_SECONDS`, keeping one key. */
export function dtmfPreviewStep(p: DtmfParams, sampleRate: number): EffectStep {
  let dialString = p.dialString
  const max = PREVIEW_MAX_SECONDS * sampleRate
  while (dialString.length > 1 && dtmfFrames({ ...p, dialString }, sampleRate) > max)
    dialString = dialString.slice(0, -1)
  return dtmfStep({ ...p, dialString })
}

const ID = {
  ok: 1,
  preview: 4,
  bypass: 0,
  help: 1023,
  dial: 1024,
  usable: 1032,
  tone: 1027,
  breakTime: 1028,
  pause: 1029,
  pauseChar: 1030,
  dtmf: 1025,
  mf: 1026,
  custom: 1034,
  amplitude: 1031,
  twist: 1060,
  cols: [1039, 1040, 1041, 1042],
  rows: [1035, 1036, 1037, 1038],
  reset: 1059,
  presets: 1061,
}
const KINDS: DtmfSignals[] = ['dtmf', 'mf', 'custom']

export const openDtmf: EffectDialogOpener = (ctx) => {
  let p: DtmfParams = structuredClone(dtmfDefaults)
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canGenerate ? [] : [ID.ok])] })
  lock(h, [ID.help])
  h.setEnabled(ID.usable, false)
  const bound: Bound[] = []

  const seconds = (id: number, spec: ValueSpec, key: 'toneSeconds' | 'breakSeconds' | 'pauseSeconds') =>
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => p[key] * 1000,
        (v) => {
          p = { ...p, [key]: v / 1000 }
        },
      ),
    )
  seconds(ID.tone, TONE_SPEC, 'toneSeconds')
  seconds(ID.breakTime, BREAK_SPEC, 'breakSeconds')
  seconds(ID.pause, PAUSE_SPEC, 'pauseSeconds')
  bound.push(
    bindNumber(
      h,
      ID.amplitude,
      AMPLITUDE_SPEC,
      () => p.amplitude * 100,
      (v) => {
        p = { ...p, amplitude: v / 100 }
      },
    ),
  )
  bound.push(
    bindNumber(
      h,
      ID.twist,
      TWIST_SPEC,
      () => p.twistDb,
      (v) => {
        p = { ...p, twistDb: v }
      },
    ),
  )
  const tone = (id: number, key: 'lowHz' | 'highHz', i: number) =>
    bound.push(
      bindNumber(
        h,
        id,
        HZ_SPEC,
        () => p[key][i],
        (v) => {
          p = { ...p, [key]: p[key].map((f, j) => (j === i ? v : f)) }
        },
      ),
    )
  ID.rows.forEach((id, i) => tone(id, 'lowHz', i))
  ID.cols.forEach((id, i) => tone(id, 'highHz', i))

  h.onCommand(ID.dial, (text) => {
    p = { ...p, dialString: String(text).slice(0, 255) }
  })
  h.control(ID.dial)?.setAttribute('maxlength', '255')
  h.onCommand(ID.pauseChar, (text) => {
    const c = String(text).slice(0, 1)
    if (c) p = { ...p, pauseCharacter: c }
    usable()
  })
  h.control(ID.pauseChar)?.setAttribute('maxlength', '1')

  const usable = () => setLabel(h, ID.usable, usableCharacters(p.signals, p.pauseCharacter))
  const keypad = () => {
    const custom = p.signals === 'custom'
    const shown = keypadTones(p)
    ID.rows.forEach((id, i) => {
      h.setEnabled(id, custom)
      if (!custom) h.setValue(id, shown.low[i] === null ? '' : String(shown.low[i]))
    })
    ID.cols.forEach((id, i) => {
      h.setEnabled(id, custom)
      if (!custom) h.setValue(id, shown.high[i] === null ? '' : String(shown.high[i]))
    })
    h.setEnabled(ID.reset, custom)
  }
  const syncAll = () => {
    selectRadio(h, [ID.dtmf, ID.mf, ID.custom], KINDS.indexOf(p.signals))
    h.setValue(ID.dial, p.dialString)
    h.setValue(ID.pauseChar, p.pauseCharacter)
    for (const b of bound) b.refresh()
    usable()
    keypad()
  }
  h.onCommand(ID.reset, () => {
    p = resetToDtmf(p)
    syncAll()
  })
  onRadio(h, [ID.dtmf, ID.mf, ID.custom], (i) => {
    p = { ...p, signals: KINDS[i] }
    syncAll()
  })

  mountPreview(h, ctx.preview, ID, () => [dtmfPreviewStep(p, ctx.sampleRate)])

  h.onCommand(ID.ok, () => {
    const step = dtmfStep(p)
    h.close('close')
    ctx.run([step], 'Generating DTMF Signals')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'dtmf',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(p),
    apply: (next) => {
      p = structuredClone(next)
      syncAll()
    },
    status: ctx.status,
  })
  syncAll()
  return h
}
