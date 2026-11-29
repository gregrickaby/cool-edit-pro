// Sweeping Phaser (sweeper/500): filter characteristics, the linked period and tempo boxes, stereo phase, sweep modes,
// filter type, master gain, and Stepping.
// The sliders follow Cool Edit: Sweep Gain -30..30 dB, Depth 0..10, Resonance 0..15 Q, and log sliders for Center
// Frequency (20 Hz to half the rate) and Sweeping Rate (0.01..100 Hz). The boxes take wider values than the sliders.
// Cool Edit shows the hidden Filter Type group and leaves Stepped Log, Stepping and its Hz box hidden, as here. Stepping
// still comes and goes with presets, but doesn't change the sound.
// sweeper/555 is the same controls in the narrow layout the multitrack effect rack uses.

import { sweepingPhaserDefaults } from '../../domain/effects/sweeping-phaser.ts'
import type { SweepingPhaserSettings } from '../../domain/effects/sweeping-phaser.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox, onRadio, selectRadio } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp, sliderRange, sliderToValue, valueToSlider } from './common.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

export const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  bypass: 115,
  presets: 1055,
  period: 1059,
  tempo: 1060,
  phase: 114,
  master: 1054,
  shape: [1056, 1057],
  sweep: [1045, 1046, 1047],
  filterType: [1061, 1062],
  filterGroup: 1063,
  stepping: 111,
  steppingHz: 1058,
} as const

/** A slider's range and the edit box's range. */
export interface RangePair {
  slider: ValueSpec
  edit: ValueSpec
}

export const SWEEP_GAIN_DB: RangePair = {
  slider: { min: -30, max: 30, decimals: 1, slider: { min: -300, max: 300 } },
  edit: { min: -100, max: 100, decimals: 1 },
}
export const RESONANCE_Q: RangePair = {
  slider: { min: 0, max: 15, decimals: 2, slider: { min: 0, max: 1500 } },
  edit: { min: 0, max: 100, decimals: 2 },
}
export const DEPTH: RangePair = {
  slider: { min: 0, max: 10, decimals: 2, slider: { min: 0, max: 1000 } },
  edit: { min: 0, max: 100, decimals: 2 },
}
export const RATE_HZ: RangePair = {
  slider: { min: 0.01, max: 100, decimals: 3, scale: 'log', slider: { min: 0, max: 30000 } },
  edit: { min: 0, max: 1000, decimals: 3 },
}

/** Center Frequency: a log slider from 20 Hz to half the sample rate. */
export function centerRange(sampleRate: number): RangePair {
  return {
    slider: { min: 20, max: Math.max(21, sampleRate / 2), decimals: 0, scale: 'log', slider: { min: 0, max: 10000 } },
    edit: { min: 1, max: 96000, decimals: 0 },
  }
}

export const MASTER_GAIN_DB: ValueSpec = { min: -100, max: 100, decimals: 1 }
export const STEREO_PHASE: ValueSpec = { min: -360, max: 360, decimals: 0 }
export const STEPPING_HZ: ValueSpec = { min: 0.5, max: 1000, decimals: 2 }
export const PERIOD_MS: ValueSpec = { min: 1, max: 1e6, decimals: 0 }
export const TEMPO_BPM: ValueSpec = { min: 0, max: 60000, decimals: 2 }

export const SWEEPS: readonly SweepingPhaserSettings['sweep'][] = ['log', 'linear', 'steppedLog']

/** The period of one sweep in ms. */
export const periodMs = (rateHz: number): number => 1000 / rateHz

/** The tempo of the sweep in beats per minute, one sweep per beat. */
export const tempoBpm = (rateHz: number): number => rateHz * 60

/** The sweeping rate for a typed period, clamped to the rate box's range. */
export const rateFromPeriodMs = (ms: number): number =>
  clamp(1000 / Math.max(ms, 1e-9), RATE_HZ.edit.min, RATE_HZ.edit.max)

/** The sweeping rate for a typed tempo, clamped to the rate box's range. */
export const rateFromTempoBpm = (bpm: number): number => clamp(bpm / 60, RATE_HZ.edit.min, RATE_HZ.edit.max)

/** The step OK and Preview run. */
export function sweeperStep(params: SweepingPhaserSettings): {
  effect: 'sweeping-phaser'
  params: SweepingPhaserSettings
} {
  return { effect: 'sweeping-phaser', params: { ...params } }
}

type SliderKey = 'sweepGainDb' | 'centerHz' | 'depth' | 'resonanceQ' | 'rateHz'

export const openSweeper: EffectDialogOpener = (ctx) => {
  let params: SweepingPhaserSettings = { ...sweepingPhaserDefaults }
  const h = openDialog(ctx.key, { disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])] })
  for (const id of [ID.filterGroup, ...ID.filterType]) h.setVisible(id, true)

  const bound: Bound[] = []
  const rateBoxes: Bound[] = []
  const slider = (sliderId: number, editId: number, range: RangePair, key: SliderKey) => {
    const bar = sliderRange(range.slider)
    h.setRange(sliderId, bar.min, bar.max)
    const sync = () => h.setValue(sliderId, valueToSlider(params[key], range.slider, bar))
    const changed = () => {
      if (key === 'rateHz') for (const b of rateBoxes) b.refresh()
    }
    const edit = bindNumber(
      h,
      editId,
      range.edit,
      () => params[key],
      (v) => {
        params = { ...params, [key]: v }
        sync()
        changed()
      },
    )
    h.onCommand(sliderId, (pos) => {
      params = { ...params, [key]: sliderToValue(Number(pos), range.slider, bar) }
      edit.refresh()
      changed()
    })
    sync()
    const b = {
      refresh() {
        edit.refresh()
        sync()
      },
    }
    bound.push(b)
    return b
  }

  slider(1033, 119, SWEEP_GAIN_DB, 'sweepGainDb')
  slider(1034, 120, centerRange(ctx.sampleRate), 'centerHz')
  slider(1035, 121, DEPTH, 'depth')
  slider(1031, 110, RESONANCE_Q, 'resonanceQ')
  const rate = slider(1036, 122, RATE_HZ, 'rateHz')

  const setRate = (hz: number, from: number) => {
    params = { ...params, rateHz: hz }
    rate.refresh()
    const focused = h.root.ownerDocument.activeElement
    for (const [i, id] of [ID.period, ID.tempo].entries())
      if (id !== from && focused !== h.control(id)) rateBoxes[i].refresh()
  }
  rateBoxes.push(
    bindNumber(
      h,
      ID.period,
      PERIOD_MS,
      () => periodMs(params.rateHz),
      (v) => setRate(rateFromPeriodMs(v), ID.period),
    ),
    bindNumber(
      h,
      ID.tempo,
      TEMPO_BPM,
      () => tempoBpm(params.rateHz),
      (v) => setRate(rateFromTempoBpm(v), ID.tempo),
    ),
  )
  bound.push(...rateBoxes)

  const numbers = [
    [ID.phase, STEREO_PHASE, 'stereoPhaseDegrees'],
    [ID.master, MASTER_GAIN_DB, 'masterGainDb'],
    [ID.steppingHz, STEPPING_HZ, 'steppingHz'],
  ] as const
  for (const [id, spec, key] of numbers) {
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => params[key],
        (v) => {
          params = { ...params, [key]: v }
        },
      ),
    )
  }

  const steppingBox = () => h.setEnabled(ID.steppingHz, params.stepping)
  bound.push(
    bindCheck(
      h,
      ID.stepping,
      () => params.stepping,
      (v) => {
        params = { ...params, stepping: v }
        steppingBox()
      },
    ),
    { refresh: steppingBox },
  )
  steppingBox()

  const radios = () => {
    selectRadio(h, ID.shape, params.sinusoidal ? 0 : 1)
    selectRadio(h, ID.sweep, SWEEPS.indexOf(params.sweep))
    selectRadio(h, ID.filterType, params.lowPass ? 1 : 0)
  }
  onRadio(h, ID.shape, (i) => {
    params = { ...params, sinusoidal: i === 0 }
  })
  onRadio(h, ID.sweep, (i) => {
    params = { ...params, sweep: SWEEPS[i] }
  })
  onRadio(h, ID.filterType, (i) => {
    params = { ...params, lowPass: i === 1 }
  })
  radios()
  bound.push({ refresh: radios })

  h.setValue(ID.bypass, false)
  const steps = (): readonly EffectStep[] => [sweeperStep(params)]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Sweeping Phaser')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'sweeping-phaser',
    store: ctx.presets,
    initial: '',
    params: () => ({ ...params }),
    apply: (p) => {
      params = { ...p }
      for (const b of bound) b.refresh()
    },
    status: ctx.status,
  })
  return h
}
