// Echo (echo/500): decay, delay and initial volume for each channel, and an eight-band equalizer that each
// successive echo passes through. Template 555 is the multitrack layout and isn't used here.

import { echoDefaults } from '../../domain/effects/echo.ts'
import type { EchoParams, EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindSlider, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber } from './common.ts'
import type { ValueSpec } from './common.ts'
import { snapDelayMs } from './delay.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'

/** Cool Edit's Decay and Initial Echo Volume scroll bars run 0..100 %. */
export const DECAY_PERCENT: ValueSpec = { min: 0, max: 100, decimals: 3 }
export const VOLUME_PERCENT: ValueSpec = { min: 0, max: 100, decimals: 3 }
/** The Delay scroll bars run 0..2000 ms. */
export const DELAY_MS: ValueSpec = { min: 0, max: 2000, decimals: 3 }

/** An EQ scroll bar has 150 steps of 0.1 dB, 0 dB at the top and -15 dB at the bottom. */
export const EQ_SLIDER_MAX = 150

/** The slider position of a band's dB, with the top at EQ_SLIDER_MAX. Tenths past the first are dropped. */
export function eqToSlider(db: number): number {
  const down = clamp(Math.trunc(-db * 10) + 0, 0, EQ_SLIDER_MAX)
  return EQ_SLIDER_MAX - down
}

/** The dB at a slider position. */
export function sliderToEq(pos: number): number {
  const down = EQ_SLIDER_MAX - clamp(Math.round(pos), 0, EQ_SLIDER_MAX)
  return down === 0 ? 0 : -down / 10
}

/** The text of a band's dB readout. */
export function bandText(db: number): string {
  return formatNumber(db, 1)
}

/** A band's frequency label: whole Hz with no unit under 1 kHz, as the narrow slot shows it, tenths of a kHz under 10 kHz, whole kHz above. */
export function bandLabel(sampleRate: number, fraction: number): string {
  const hz = sampleRate * fraction
  if (hz < 1000) return String(Math.trunc(hz))
  if (hz < 10000) return `${formatNumber(Math.trunc(hz / 100) / 10, 1)}K`
  return `${Math.trunc(hz / 1000)}K`
}

export interface Band {
  slider: number
  /** The dB readout above the slider. */
  value: number
  /** The frequency label below it. */
  name: number
  /** The band's frequency as a fraction of the sample rate. */
  fraction: number
}

/** Band 0, the top band, is `eqDb[0]`. */
export const BANDS: readonly Band[] = [
  { slider: 129, value: 150, name: 153, fraction: 0.5 },
  { slider: 130, value: 131, name: 154, fraction: 0.166667 },
  { slider: 138, value: 132, name: 155, fraction: 0.068 },
  { slider: 139, value: 133, name: 156, fraction: 1 / 32 },
  { slider: 140, value: 134, name: 157, fraction: 1 / 64 },
  { slider: 141, value: 135, name: 158, fraction: 1 / 128 },
  { slider: 142, value: 136, name: 159, fraction: 1 / 256 },
  { slider: 143, value: 137, name: 160, fraction: 1 / 512 },
]

export const ROWS = {
  decay: {
    left: 'leftDecayPercent',
    right: 'rightDecayPercent',
    spec: DECAY_PERCENT,
    sliders: [210, 213],
    edits: [211, 214],
  },
  delay: { left: 'leftDelayMs', right: 'rightDelayMs', spec: DELAY_MS, sliders: [215, 217], edits: [216, 219] },
  volume: {
    left: 'leftInitialPercent',
    right: 'rightInitialPercent',
    spec: VOLUME_PERCENT,
    sliders: [220, 221],
    edits: [224, 225],
  },
} as const
export type RowKey = keyof typeof ROWS
const ROW_KEYS: readonly RowKey[] = ['decay', 'delay', 'volume']

/** Sets one side of a row. With Lock Left/Right on, the other side takes the value too. */
export function setSide(p: EchoParams, row: RowKey, side: 0 | 1, value: number): EchoParams {
  const r = ROWS[row]
  if (p.lockLeftRight) return { ...p, [r.left]: value, [r.right]: value }
  return { ...p, [side === 0 ? r.left : r.right]: value }
}

/** Copies every left value to the right, as turning Lock on does. */
export function lockPairs(p: EchoParams): EchoParams {
  const out = { ...p }
  for (const k of ROW_KEYS) Object.assign(out, { [ROWS[k].right]: p[ROWS[k].left] })
  return out
}

/** Whether any row's left and right differ, which turns Lock off. */
export function pairsDiffer(p: EchoParams): boolean {
  return ROW_KEYS.some((k) => p[ROWS[k].left] !== p[ROWS[k].right])
}

const ID = {
  ok: 1,
  preview: 1024,
  help: 326,
  bypass: 111,
  lock: 104,
  bounce: 212,
  continueEcho: 218,
  presets: 1035,
}

/** What a mono file hides: the right channel, the L and R labels, and Lock. */
export const MONO_HIDDEN: readonly number[] = [
  ...ROW_KEYS.flatMap((k) => [ROWS[k].sliders[1], ROWS[k].edits[1]]),
  ID.lock,
  1026,
  1027,
  1028,
  1029,
  1030,
  1031,
  1032,
  1034,
]
/** Echo Bounce stays in view but can't be checked. */
export const MONO_DISABLED: readonly number[] = [ID.bounce]

export const openEcho: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  let params: EchoParams = structuredClone(echoDefaults)
  const bound: Bound[] = []
  const refresh = () => {
    for (const b of bound) b.refresh()
  }

  for (const k of ROW_KEYS) {
    const r = ROWS[k]
    for (const side of [0, 1] as const) {
      bound.push(
        bindSlider(
          h,
          r.sliders[side],
          r.edits[side],
          r.spec,
          () => params[side === 0 ? r.left : r.right],
          (v) => {
            const value = k === 'delay' ? snapDelayMs(v, ctx.sampleRate) : v
            params = setSide(params, k, side, value)
            if (params.lockLeftRight) refresh()
          },
        ),
      )
    }
  }

  bound.push(
    bindCheck(
      h,
      ID.lock,
      () => params.lockLeftRight,
      (v) => {
        params = v ? lockPairs({ ...params, lockLeftRight: true }) : { ...params, lockLeftRight: false }
        refresh()
      },
    ),
    bindCheck(
      h,
      ID.bounce,
      () => params.echoBounce,
      (v) => {
        params = { ...params, echoBounce: v }
      },
    ),
    bindCheck(
      h,
      ID.continueEcho,
      () => params.continueBeyondSelection,
      (v) => {
        params = { ...params, continueBeyondSelection: v }
      },
    ),
  )
  h.setValue(ID.bypass, false)

  BANDS.forEach((b, i) => {
    setLabel(h, b.name, bandLabel(ctx.sampleRate, b.fraction))
    const input = h.control(b.slider)
    if (input instanceof HTMLInputElement) input.max = String(EQ_SLIDER_MAX)
    h.onCommand(b.slider, (pos) => {
      const eqDb = [...params.eqDb]
      eqDb[i] = sliderToEq(Number(pos))
      params = { ...params, eqDb }
      setLabel(h, b.value, bandText(eqDb[i]))
    })
    bound.push({
      refresh() {
        h.setValue(b.slider, eqToSlider(params.eqDb[i]))
        setLabel(h, b.value, bandText(params.eqDb[i]))
      },
    })
  })
  refresh()

  if (ctx.channels < 2) {
    for (const id of MONO_HIDDEN) h.setVisible(id, false)
    for (const id of MONO_DISABLED) h.setEnabled(id, false)
  }

  const steps = (): readonly EffectStep[] => [{ effect: 'echo', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Echo')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'echo',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      if (params.lockLeftRight && pairsDiffer(params)) params.lockLeftRight = false
      refresh()
    },
    status: ctx.status,
  })
  return h
}
