// Generate Noise (noise/100): color, style, intensity, and duration. It has no Preview or Presets box, as in Cool
// Edit. OK puts the noise at the cursor, or in place of the selection.

import { openDialog } from '../dialog.ts'
import { bindNumber, lock, onRadio, selectRadio } from './bind.ts'
import { sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import type { NoiseColor, NoiseStyle } from '../../domain/effects/noise.ts'
import type { EffectStep } from '../../domain/settings.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  help: 1023,
  colors: [115, 116, 117],
  styles: [123, 124, 107, 125],
  delay: 3067,
  slider: 119,
  intensity: 120,
  duration: 122,
}

export const NOISE_COLORS = ['Brown', 'Pink', 'White'] as const
export const NOISE_STYLES = ['Spatial Stereo', 'Independent Channels', 'Mono', 'Inverse'] as const
const COLOR_IDS: readonly NoiseColor[] = ['brown', 'pink', 'white']
const STYLE_IDS: readonly NoiseStyle[] = ['spatial', 'independent', 'mono', 'inverse']
const MONO_STYLE = 2

/** The field takes any intensity of 1 or more (capped at 1000); the slider covers 2 to 40 in steps of 0.1. */
export const INTENSITY_SPEC: ValueSpec = { min: 1, max: 1000, decimals: 1 }
export const INTENSITY_SLIDER_SPEC: ValueSpec = { min: 2, max: 40, decimals: 1, slider: { min: 20, max: 400 } }
export const DELAY_SPEC: ValueSpec = { min: 0, max: 5000, decimals: 0 }
export const DURATION_SPEC: ValueSpec = { min: 0, max: 3600, decimals: 3 }

export interface NoiseState {
  /** Index into `NOISE_COLORS`. */
  color: number
  /** Index into `NOISE_STYLES`. */
  style: number
  /** Distance of the left and right sources from center, in microseconds. */
  delayUs: number
  intensity: number
  durationSec: number
}

export const defaultNoise = (): NoiseState => ({ color: 0, style: 0, delayUs: 500, intensity: 12, durationSec: 10 })

/** Spatial Stereo is the one style that takes a delay. */
export const usesDelay = (style: number): boolean => style === 0

/** The dialog's opening state: Mono on a mono file, and the selection's length as the duration when there is one. */
export function initialNoise(channels: number, selectionSeconds: number | null): NoiseState {
  const s = defaultNoise()
  if (channels === 1) s.style = MONO_STYLE
  if (selectionSeconds !== null) s.durationSec = selectionSeconds
  return s
}

/** The step OK runs. */
export function noiseStep(s: NoiseState): EffectStep {
  return {
    effect: 'noise',
    params: {
      color: COLOR_IDS[s.color] ?? 'brown',
      style: STYLE_IDS[s.style] ?? 'spatial',
      intensity: s.intensity,
      durationSeconds: s.durationSec,
      spatialDelayUs: s.delayUs,
    },
  }
}

export const openNoise: EffectDialogOpener = (ctx) => {
  const mono = ctx.channels === 1
  const s = initialNoise(ctx.channels, ctx.hasSelection ? ctx.selectionSamples / ctx.sampleRate : null)
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canGenerate ? [] : [ID.ok])] })
  lock(h, [ID.help])
  selectRadio(h, ID.colors, s.color)
  selectRadio(h, ID.styles, s.style)
  onRadio(h, ID.colors, (i) => {
    s.color = i
  })
  onRadio(h, ID.styles, (i) => {
    s.style = i
    h.setEnabled(ID.delay, usesDelay(i))
  })
  h.setEnabled(ID.delay, !mono && usesDelay(s.style))
  if (mono) lock(h, ID.styles)
  bindNumber(
    h,
    ID.delay,
    DELAY_SPEC,
    () => s.delayUs,
    (v) => {
      s.delayUs = v
    },
  )
  const bar = sliderRange(INTENSITY_SLIDER_SPEC)
  h.setRange(ID.slider, bar.min, bar.max)
  const syncSlider = () => h.setValue(ID.slider, valueToSlider(s.intensity, INTENSITY_SLIDER_SPEC, bar))
  const intensity = bindNumber(
    h,
    ID.intensity,
    INTENSITY_SPEC,
    () => s.intensity,
    (v) => {
      s.intensity = v
      syncSlider()
    },
  )
  h.onCommand(ID.slider, (pos) => {
    s.intensity = sliderToValue(Number(pos), INTENSITY_SLIDER_SPEC, bar)
    intensity.refresh()
  })
  syncSlider()
  bindNumber(
    h,
    ID.duration,
    DURATION_SPEC,
    () => s.durationSec,
    (v) => {
      s.durationSec = v
    },
  )
  h.onCommand(ID.ok, () => {
    h.close('close')
    ctx.run([noiseStep(s)], `Generating ${NOISE_STYLES[s.style]} ${NOISE_COLORS[s.color]} Noise`)
  })
  return h
}
