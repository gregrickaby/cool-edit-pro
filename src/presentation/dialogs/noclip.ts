// Clip Restoration (noclip/500): input attenuation, overhead, minimum run size, Use FFT with its size, and the
// clipping statistics of the selection. The template has no Presets box, so the factory presets show in the library.

import type { Channels } from '../../domain/audio.ts'
import {
  CLIP_RESTORATION_DEFAULTS,
  clipRestorationStatistics,
  type ClipRestorationSettings,
} from '../../domain/effects/clip-restoration.ts'
import type { EffectStep } from '../../domain/settings.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber } from './bind.ts'
import type { ValueSpec } from './common.ts'
import { mountPreview } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'
import { measuring } from './measure.ts'

const ID = {
  ok: 1,
  preview: 3,
  help: 300,
  purchase: 9,
  bypass: 1034,
  attenuation: 112,
  overhead: 113,
  minRun: 110,
  useFft: 1033,
  fftSize: 111,
  gather: 1026,
}

/** The statistics boxes, left then right: min, max, and percent clipped. */
export const STATS_IDS = [
  { min: 1027, max: 1029, percent: 1031 },
  { min: 1028, max: 1030, percent: 1032 },
] as const

// The limits the effect holds each box to before it runs.
export const ATTENUATION_DB: ValueSpec = { min: -100, max: 100, decimals: 2 }
export const OVERHEAD_PERCENT: ValueSpec = { min: 0, max: 50, decimals: 2 }
export const MIN_RUN: ValueSpec = { min: 1, max: 20, decimals: 0 }
export const FFT_SIZE: ValueSpec = { min: 8, max: 128, decimals: 0 }

/** One channel's statistics as the dialog shows them. */
export interface StatisticsText {
  min: string
  max: string
  percent: string
}

/**
 * Gather Statistics Now's text per channel: min and max as whole samples on Cool Edit's 16-bit scale, and the percent
 * clipped. Undefined when the selection is too short to measure, so the boxes keep what they showed.
 */
export function statisticsText(channels: Channels, overheadPercent: number): StatisticsText[] | undefined {
  return clipRestorationStatistics(channels, overheadPercent)?.map((s) => ({
    min: String(Math.trunc(s.min * 32768)),
    max: String(Math.trunc(s.max * 32768)),
    percent: `${s.clippedPercent} %`,
  }))
}

export const steps = (p: ClipRestorationSettings): EffectStep[] => [
  { effect: 'clip-restoration', params: structuredClone(p) },
]

export const openClipRestoration: EffectDialogOpener = (ctx) => {
  const p: ClipRestorationSettings = structuredClone(CLIP_RESTORATION_DEFAULTS)
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ID.purchase, ...(ctx.canRun ? [] : [ID.ok]), ...(ctx.selectionSamples > 0 ? [] : [ID.gather])],
  })
  h.setVisible(ID.purchase, false)

  bindNumber(
    h,
    ID.attenuation,
    ATTENUATION_DB,
    () => p.attenuationDb,
    (v) => (p.attenuationDb = v),
  )
  bindNumber(
    h,
    ID.overhead,
    OVERHEAD_PERCENT,
    () => p.overheadPercent,
    (v) => (p.overheadPercent = v),
  )
  bindNumber(
    h,
    ID.minRun,
    MIN_RUN,
    () => p.minRunSize,
    (v) => (p.minRunSize = v),
  )
  bindNumber(
    h,
    ID.fftSize,
    FFT_SIZE,
    () => p.fftSize,
    (v) => (p.fftSize = v),
  )
  const syncFft = () => h.setEnabled(ID.fftSize, p.useFft)
  bindCheck(
    h,
    ID.useFft,
    () => p.useFft,
    (v) => {
      p.useFft = v
      syncFft()
    },
  )
  syncFft()

  h.onCommand(
    ID.gather,
    () =>
      void measuring(() => {
        const stats = statisticsText(ctx.targetAudio(), p.overheadPercent)
        if (!stats) return
        stats.forEach((s, i) => {
          const ids = STATS_IDS[i]
          if (!ids) return
          h.setValue(ids.min, s.min)
          h.setValue(ids.max, s.max)
          h.setValue(ids.percent, s.percent)
        })
      }, ctx.status),
  )

  const chain = () => steps(p)
  mountPreview(h, ctx.preview, ID, chain)

  h.onCommand(ID.ok, () => {
    const run = chain()
    h.close('close')
    ctx.run(run, 'Clip Restoration')
  })
  return h
}
