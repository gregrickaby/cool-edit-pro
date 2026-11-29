// Generate Tones (tones/100): the Initial and Final Settings pages, frequency components, volume, phasing, flavor, and
// Modulate, DeModulate and Overlap (mix). Generate puts the tone at the cursor, or in place of the selection; the
// other three run on the selection. Close is its own button here, not the OK button.

import { tonesDefaults } from '../../domain/effects/tones.ts'
import type { TonesFlavor, TonesMode, TonesSweep } from '../../domain/effects/tones.ts'
import type { EffectStep, TonesParams } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindNumber, lock, mountPresetBox, setLabel } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, formatNumber, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  help: 1023,
  preview: 1039,
  bypass: 0,
  lock: 1022,
  copy: 1032,
  logSweep: 1041,
  baseHz: 243,
  modulateBy: 246,
  modulationHz: 252,
  characteristic: 1043,
  characteristicText: 1044,
  sliders: [129, 130, 138, 139, 140],
  multipliers: [1025, 1026, 1027, 1028, 1029],
  percents: [150, 131, 132, 133, 134],
  volumeSliders: [144, 146],
  volumeLabels: [148, 149],
  startPhase: 253,
  phaseDifference: 248,
  changeRate: 1030,
  dc: 1038,
  flavor: 254,
  duration: 122,
  modulate: 1036,
  demodulate: 1031,
  mix: 1042,
  presets: 1040,
}

export const FLAVORS = ['Sine', 'Triangle/Sawtooth', 'Square', 'Inv Sine'] as const
const FLAVOR_IDS: readonly TonesFlavor[] = ['sine', 'triangle', 'square', 'inverseSine']

export interface FlavorInfo {
  /** What the flavor's one setting is called. */
  heading: 'Power' | 'Centering' | 'Duty Cycle'
  spec: ValueSpec
  default: number
  /** The text under the setting. */
  help: string
}

const FLAVOR_INFO: FlavorInfo[] = [
  {
    heading: 'Power',
    spec: { min: 0.1, max: 10, decimals: 2 },
    default: 1,
    help: 'Power:\n  2 = squared sine\n  1.0 = sine wave\n  0.5 = root sine',
  },
  {
    heading: 'Centering',
    spec: { min: 0, max: 100, decimals: 0 },
    default: 50,
    help: 'Centering:\n  0% = downward sawtooth\n  50% = triangle\n  100% = upward sawtooth',
  },
  {
    heading: 'Duty Cycle',
    spec: { min: 1, max: 99, decimals: 0 },
    default: 50,
    help: 'Duty Cycle:\n  1% = 1% high, 99% low\n  50% = pure square\n  99% = 99% high, 1% low',
  },
  {
    heading: 'Power',
    spec: { min: 0.1, max: 10, decimals: 2 },
    default: 1,
    help: 'Power:\n  2 = inv squared sine\n  1.0 = inv sine wave\n  0.5 = inv root sine',
  },
]

export const flavorInfo = (flavor: TonesFlavor): FlavorInfo => FLAVOR_INFO[Math.max(0, FLAVOR_IDS.indexOf(flavor))]

/** The volume sliders run from 0 to -80 dB in steps of 0.1 dB, and the phase difference slider from 0 to 360 degrees. */
export const VOLUME_SPEC: ValueSpec = { min: -80, max: 0, decimals: 1, slider: { min: -800, max: 0 } }
export const AMPLITUDE_SPEC: ValueSpec = { min: 0, max: 100, decimals: 0 }
export const MULTIPLIER_SPEC: ValueSpec = { min: 0, max: 100, decimals: 3 }
export const START_PHASE_SPEC: ValueSpec = { min: -360, max: 360, decimals: 1 }
export const PHASE_DIFFERENCE_SPEC: ValueSpec = { min: 0, max: 360, decimals: 1 }
export const RATE_SPEC: ValueSpec = { min: -1000, max: 1000, decimals: 2 }
export const DC_SPEC: ValueSpec = { min: -100, max: 100, decimals: 1 }
export const DURATION_SPEC: ValueSpec = { min: 0, max: 3600, decimals: 3 }
const hzSpec = (nyquist: number): ValueSpec => ({ min: 0, max: nyquist, decimals: 2 })

/** Preview plays at most this much of the tone. */
export const PREVIEW_MAX_SECONDS = 30

const sweepOf = (s: TonesSweep): TonesSweep => ({
  baseHz: s.baseHz,
  modulateByHz: s.modulateByHz,
  modulationHz: s.modulationHz,
  amplitudes: [...s.amplitudes],
  multipliers: [...s.multipliers],
  characteristic: s.characteristic,
})

/** Keeps the final settings equal to the initial ones while the lock is on, as Cool Edit's OK does. */
export const applyLock = (s: TonesParams): TonesParams => (s.locked ? { ...s, final: sweepOf(s) } : s)

/** Copy from Initial Settings. */
export const copyInitialToFinal = (s: TonesParams): TonesParams => ({ ...s, final: sweepOf(s) })

/** A volume as the dialog's label shows it: cut, not rounded, to one decimal. */
export function volumeLabel(db: number): string {
  return formatNumber(Math.trunc(db * 10) / 10, 1)
}

/** The three boxes act as one choice: ticking one clears the others, and clearing it goes back to Generate. */
export function toggleMode(current: TonesMode, clicked: Exclude<TonesMode, 'generate'>, on: boolean): TonesMode {
  if (on) return clicked
  return current === clicked ? 'generate' : current
}

/** A new flavor resets its characteristic, initial and final, to the flavor's default. */
export function setFlavor(s: TonesParams, flavor: TonesFlavor): TonesParams {
  const c = flavorInfo(flavor).default
  return { ...s, flavor, characteristic: c, final: { ...s.final, characteristic: c } }
}

/**
 * The dialog's opening state: the defaults, with the selection's length as the duration when there is one. The modes
 * need a selection, so without one it generates.
 */
export function initialTones(selectionSeconds: number | null, previous?: TonesParams): TonesParams {
  const s = structuredClone(previous ?? tonesDefaults)
  if (selectionSeconds !== null) s.durationSeconds = clamp(selectionSeconds, DURATION_SPEC.min, DURATION_SPEC.max)
  else s.mode = 'generate'
  return s
}

/** A built-in preset doesn't hold the duration, DeModulate, start phase, DC offset or Log Sweep, so those stay. */
export function keepUnsaved(current: TonesParams, preset: TonesParams): TonesParams {
  return {
    ...preset,
    durationSeconds: current.durationSeconds,
    mode: current.mode,
    startPhaseDeg: current.startPhaseDeg,
    dcOffsetPercent: current.dcOffsetPercent,
    logSweep: current.logSweep,
  }
}

/** The step OK runs, with the lock applied. */
export function tonesStep(s: TonesParams): EffectStep {
  return { effect: 'tones', params: structuredClone(applyLock(s)) }
}

/** The step Preview plays: a generated tone is cut to `PREVIEW_MAX_SECONDS`. */
export function tonesPreviewStep(s: TonesParams): EffectStep {
  const params = structuredClone(applyLock(s))
  if (params.mode === 'generate') params.durationSeconds = Math.min(params.durationSeconds, PREVIEW_MAX_SECONDS)
  return { effect: 'tones', params }
}

const MODE_LABELS: Record<TonesMode, string> = {
  generate: 'Generating Tones',
  modulate: 'Modulating',
  mix: 'Mixing Tones',
  demodulate: 'Demodulating',
}

export const openTones: EffectDialogOpener = (ctx) => {
  const nyquist = ctx.sampleRate / 2
  const mono = ctx.channels === 1
  let s = initialTones(ctx.hasSelection ? ctx.selectionSamples / ctx.sampleRate : null)
  let page = 0
  const modeIds = [ID.modulate, ID.demodulate, ID.mix]
  const modeOf: Exclude<TonesMode, 'generate'>[] = ['modulate', 'demodulate', 'mix']
  const h = openDialog(ctx.key, {
    tabs: [{ label: 'Initial Settings' }, { label: 'Final Settings' }],
    disabled: [ID.help],
  })
  lock(h, [ID.help])
  if (!ctx.hasSelection) lock(h, modeIds, false)
  h.setVisible(247, false)
  const note = h.control(ID.characteristicText)
  if (note) note.style.whiteSpace = 'pre-line'

  const sweep = (): TonesSweep => (page === 0 ? s : s.final)
  const patchSweep = (patch: Partial<TonesSweep>) => {
    if (page === 0) s = { ...s, ...patch }
    else s = { ...s, final: { ...s.final, ...patch } }
    s = applyLock(s)
  }
  const bound: Bound[] = []
  const sweepControls: number[] = [
    ID.baseHz,
    ID.modulateBy,
    ID.modulationHz,
    ID.characteristic,
    ...ID.sliders,
    ...ID.multipliers,
  ]
  const sweepNumber = (
    id: number,
    spec: ValueSpec,
    key: 'baseHz' | 'modulateByHz' | 'modulationHz' | 'characteristic',
  ) =>
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => sweep()[key],
        (v) => patchSweep({ [key]: v }),
      ),
    )
  const number = (
    id: number,
    spec: ValueSpec,
    key: 'startPhaseDeg' | 'phaseDifferenceDeg' | 'phaseChangeRate' | 'dcOffsetPercent' | 'durationSeconds',
  ) =>
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => s[key],
        (v) => {
          s = { ...s, [key]: v }
        },
      ),
    )
  sweepNumber(ID.baseHz, hzSpec(nyquist), 'baseHz')
  sweepNumber(ID.modulateBy, hzSpec(nyquist), 'modulateByHz')
  sweepNumber(ID.modulationHz, hzSpec(nyquist), 'modulationHz')
  const characteristicSpec: ValueSpec = { ...flavorInfo(s.flavor).spec }
  sweepNumber(ID.characteristic, characteristicSpec, 'characteristic')
  number(ID.startPhase, START_PHASE_SPEC, 'startPhaseDeg')
  number(ID.phaseDifference, PHASE_DIFFERENCE_SPEC, 'phaseDifferenceDeg')
  number(ID.changeRate, RATE_SPEC, 'phaseChangeRate')
  number(ID.dc, DC_SPEC, 'dcOffsetPercent')
  number(ID.duration, DURATION_SPEC, 'durationSeconds')

  const percent = (i: number) => Math.round((sweep().amplitudes[i] ?? 0) * 100)
  const showAmplitude = (i: number) => setLabel(h, ID.percents[i], String(percent(i)))
  const amplitudeBar = sliderRange(AMPLITUDE_SPEC)
  ID.sliders.forEach((sliderId, i) => {
    h.setRange(sliderId, amplitudeBar.min, amplitudeBar.max)
    h.onCommand(sliderId, (pos) => {
      const v = sliderToValue(Number(pos), AMPLITUDE_SPEC, amplitudeBar) / 100
      patchSweep({ amplitudes: sweep().amplitudes.map((a, k) => (k === i ? v : a)) })
      showAmplitude(i)
    })
    bound.push({
      refresh() {
        h.setValue(sliderId, valueToSlider(percent(i), AMPLITUDE_SPEC, amplitudeBar))
        showAmplitude(i)
      },
    })
    bound.push(
      bindNumber(
        h,
        ID.multipliers[i],
        MULTIPLIER_SPEC,
        () => sweep().multipliers[i] ?? i + 1,
        (v) => patchSweep({ multipliers: sweep().multipliers.map((m, k) => (k === i ? v : m)) }),
      ),
    )
  })
  const volumeKeys = ['volumeLeftDb', 'volumeRightDb'] as const
  const volumeBar = sliderRange(VOLUME_SPEC)
  ID.volumeSliders.forEach((sliderId, i) => {
    h.setRange(sliderId, volumeBar.min, volumeBar.max)
    const key = volumeKeys[i]
    const show = () => setLabel(h, ID.volumeLabels[i], volumeLabel(s[key]))
    h.onCommand(sliderId, (pos) => {
      s = { ...s, [key]: sliderToValue(Number(pos), VOLUME_SPEC, volumeBar) }
      show()
    })
    bound.push({
      refresh() {
        h.setValue(sliderId, valueToSlider(s[key], VOLUME_SPEC, volumeBar))
        show()
      },
    })
  })
  if (mono) lock(h, [ID.volumeSliders[1], ID.phaseDifference, ID.changeRate])

  h.setOptions(ID.flavor, [...FLAVORS], FLAVOR_IDS.indexOf(s.flavor))
  h.onCommand(ID.flavor, (v) => {
    const i = FLAVORS.indexOf(String(v) as (typeof FLAVORS)[number])
    if (i < 0) return
    s = applyLock(setFlavor(s, FLAVOR_IDS[i]))
    refresh()
  })
  h.onCommand(ID.lock, (v) => {
    s = applyLock({ ...s, locked: Boolean(v) })
    refresh()
  })
  h.onCommand(ID.copy, () => {
    s = copyInitialToFinal(s)
    refresh()
  })
  h.onCommand(ID.logSweep, (v) => {
    s = { ...s, logSweep: Boolean(v) }
  })
  modeIds.forEach((id, i) =>
    h.onCommand(id, (v) => {
      s = { ...s, mode: toggleMode(s.mode, modeOf[i], Boolean(v)) }
      refresh()
    }),
  )

  const refresh = () => {
    const info = flavorInfo(s.flavor)
    const final = page === 1
    h.setVisible(ID.lock, !final)
    h.setVisible(ID.copy, final)
    h.setVisible(ID.logSweep, final)
    const shown = s.flavor !== 'sine'
    h.setVisible(ID.characteristic, shown)
    h.setVisible(ID.characteristicText, shown)
    h.setUnnamedVisible({ kind: 'etched' }, shown)
    h.setUnnamedVisible({ kind: 'text', text: 'Flavor Characteristic' }, shown)
    Object.assign(characteristicSpec, info.spec)
    setLabel(h, ID.characteristicText, info.help)
    h.setValue(ID.lock, s.locked)
    h.setValue(ID.logSweep, s.logSweep)
    h.setValue(ID.flavor, FLAVOR_IDS.indexOf(s.flavor))
    modeIds.forEach((id, i) => h.setValue(id, s.mode === modeOf[i]))
    for (const id of sweepControls) h.setEnabled(id, !(final && s.locked))
    h.setEnabled(ID.copy, !s.locked)
    h.setEnabled(ID.ok, s.mode === 'generate' ? ctx.canGenerate : ctx.canRun)
    for (const b of bound) b.refresh()
    const tabs = h.root.querySelectorAll<HTMLElement>('[role=tab]')
    if (tabs[1]) tabs[1].textContent = s.locked ? 'Final Settings (Locked)' : 'Final Settings'
  }
  h.onTabChange((index) => {
    page = index
    refresh()
  })

  mountPreview(h, ctx.preview, ID, () => [tonesPreviewStep(s)])

  h.onCommand(ID.ok, () => {
    const step = tonesStep(s)
    h.close('close')
    ctx.run([step], MODE_LABELS[s.mode])
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'tones',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(applyLock(s)),
    apply: (p, preset) => {
      s = applyLock(preset.builtIn ? keepUnsaved(s, p) : { ...p, mode: ctx.hasSelection ? p.mode : 'generate' })
      refresh()
    },
    status: ctx.status,
  })
  refresh()
  return h
}
