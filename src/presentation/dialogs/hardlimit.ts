// Hard Limiting (hardlimit/500): the four limiter settings. The hardlimit/555 template is the same fields without
// the buttons, for the Multitrack rack, so it isn't used. The dialog has no Presets box; the factory presets are in
// the preset library.
// The clipping statistics need the samples, which the dialog doesn't get, so Gather Statistics Now stays off.

import {
  HARD_LIMITING_RANGES,
  hardLimitingDefaults,
  type HardLimitingSettings,
} from '../../domain/effects/hard-limiting.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, lock } from './bind.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import type { EffectStep } from '../../domain/settings.ts'

const ID = {
  ok: 1,
  preview: 3,
  purchase: 4,
  help: 300,
  bypass: 1033,
  limitDb: 112,
  boostDb: 113,
  lookAheadMs: 114,
  releaseMs: 115,
  link: 111,
  gather: 1026,
  stats: [1027, 1028, 1029, 1030, 1031, 1032],
}

type NumberKey = 'limitDb' | 'boostDb' | 'lookAheadMs' | 'releaseMs'

/**
 * The range of each number: what the effect clamps to. The labels' "(5...20)" and "(40...200)" are advice;
 * Cool Edit takes any look-ahead and clamps it to 20..10,000 samples when it runs.
 */
export const LIMITS: Record<NumberKey, ValueSpec> = {
  limitDb: { ...HARD_LIMITING_RANGES.limitDb, decimals: 2 },
  boostDb: { ...HARD_LIMITING_RANGES.boostDb, decimals: 2 },
  lookAheadMs: { min: 0, max: 10_000, decimals: 1 },
  releaseMs: { ...HARD_LIMITING_RANGES.releaseMs, decimals: 1 },
}

export const openHardLimiting: EffectDialogOpener = (ctx) => {
  const s: HardLimitingSettings = { ...hardLimitingDefaults }
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  h.setVisible(ID.purchase, false)
  lock(h, [ID.gather])
  for (const id of ID.stats) {
    const el = h.control(id)
    if (el instanceof HTMLInputElement) el.readOnly = true
  }
  for (const key of ['limitDb', 'boostDb', 'lookAheadMs', 'releaseMs'] as const) {
    bindNumber(
      h,
      ID[key],
      LIMITS[key],
      () => s[key],
      (v) => {
        s[key] = v
      },
    )
  }
  bindCheck(
    h,
    ID.link,
    () => s.linkChannels,
    (v) => {
      s.linkChannels = v
    },
  )
  const steps = (): readonly EffectStep[] => [{ effect: 'hard-limiting', params: { ...s } }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Hard Limiting')
  })
  return h
}
