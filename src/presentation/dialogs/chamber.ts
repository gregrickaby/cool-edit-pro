// Echo Chamber (chamber/500): the room, damping, and placement boxes. It has no sliders.
// Template 555 is the multitrack layout of the same controls and isn't used here.

import { echoChamberDefaults } from '../../domain/effects/echo-chamber.ts'
import type { EchoChamberDamping, EchoChamberSettings, RoomPoint } from '../../domain/effects/echo-chamber.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, mountPresetBox } from './bind.ts'
import type { Bound } from './bind.ts'
import { clamp } from './common.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener } from './types.ts'
import { mountPreview } from './preview.ts'
import type { EffectStep } from '../../domain/settings.ts'

export const ID = {
  width: 1104,
  length: 1106,
  height: 1105,
  intensity: 1120,
  echoes: 1121,
  /** Left, right, back, front, floor, ceiling, as the dialog lays them out. */
  damping: [510, 511, 512, 513, 514, 515],
  /** Rows x, y, z (from the left wall, from the back wall, above the floor). */
  sourceLeft: [1107, 1110, 1112],
  sourceRight: [1108, 1111, 1113],
  micLeft: [1114, 1116, 1118],
  micRight: [1115, 1117, 1119],
  mix: 111,
  dampingHz: 110,
  presets: 1026,
  bypass: 1027,
  preview: 9,
  help: 300,
  ok: 1,
  prepare: 1077,
} as const

/** The damping boxes in dialog order. */
export const DAMPING_ORDER: readonly (keyof EchoChamberDamping)[] = [
  'left',
  'right',
  'back',
  'front',
  'floor',
  'ceiling',
]

/** The most echoes the dialog accepts. */
export const MAX_ECHOES = 500000

/** Wide edit-box limits: the helpers below apply the dialog's rules, and these keep values a saved preset accepts. */
const OPEN: ValueSpec = { min: -1e9, max: 1e9, decimals: 3 }
export const INTENSITY_PERCENT: ValueSpec = { min: 0, max: 1e9, decimals: 2 }
export const ECHOES: ValueSpec = { min: 0, max: MAX_ECHOES, decimals: 3 }
export const ROOM_FT: ValueSpec = { min: -1e9, max: 10000, decimals: 3 }
export const DAMPING: ValueSpec = { min: 0, max: 1e9, decimals: 3 }
export const POSITION_FT: ValueSpec = OPEN
export const DAMPING_HZ: ValueSpec = OPEN

/** The stored intensity fraction as the box's percent. */
export const intensityToPercent = (fraction: number): number => Math.round(fraction * 100 * 1e9) / 1e9
/** The box's percent as the stored fraction. */
export const percentToIntensity = (percent: number): number => percent * 0.01

/** The echoes box: truncated to a whole number, 0..500000. */
export const limitEchoes = (v: number): number => Math.min(Math.max(Math.trunc(v), 0), MAX_ECHOES)

/** Width and length at or below 0 become 1. */
export const limitWidthOrLength = (ft: number): number => (ft <= 0 ? 1 : ft)

/** A height at or below 1 becomes 1. */
export const limitHeight = (ft: number): number => (ft <= 1 ? 1 : ft)

/** A position runs 0.01 ft up to the room's size on that axis. */
export const limitPosition = (ft: number, dimension: number): number => clamp(ft, 0.01, dimension)

/** The damping frequency runs 20 Hz up to half the sample rate. */
export const limitDampingHz = (hz: number, sampleRate: number): number => clamp(hz, 20, sampleRate / 2)

const POINTS = ['sourceLeftFt', 'sourceRightFt', 'micLeftFt', 'micRightFt'] as const
type PointKey = (typeof POINTS)[number]

const dims = (s: EchoChamberSettings): RoomPoint => [s.widthFt, s.lengthFt, s.heightFt]

/** Pulls every source and microphone inside the room. Returns new settings. */
export function limitPositions(s: EchoChamberSettings): EchoChamberSettings {
  const d = dims(s)
  const out = { ...s }
  for (const k of POINTS) out[k] = s[k].map((v, i) => limitPosition(v, d[i])) as unknown as RoomPoint
  return out
}

/** The ids a mono file disables: Mix and every right-side source and microphone box. */
export function monoDisabledIds(): number[] {
  return [ID.mix, ...ID.sourceRight, ...ID.micRight]
}

export const openChamber: EffectDialogOpener = (ctx) => {
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.canRun ? [] : [ID.ok])],
  })
  const mono = ctx.channels < 2
  let params: EchoChamberSettings = structuredClone(echoChamberDefaults)
  const bound: Bound[] = []
  const refreshAll = () => {
    for (const b of bound) b.refresh()
  }
  const num = (id: number, spec: ValueSpec, get: () => number, set: (v: number) => void) => {
    bound.push(bindNumber(h, id, spec, get, set))
  }

  const room = [
    [ID.width, 'widthFt', limitWidthOrLength],
    [ID.length, 'lengthFt', limitWidthOrLength],
    [ID.height, 'heightFt', limitHeight],
  ] as const
  for (const [id, key, limit] of room) {
    num(
      id,
      ROOM_FT,
      () => params[key],
      (v) => {
        params = limitPositions({ ...params, [key]: limit(v) })
      },
    )
    h.control(id)?.addEventListener('blur', refreshAll)
  }
  num(
    ID.intensity,
    INTENSITY_PERCENT,
    () => intensityToPercent(params.intensity),
    (v) => {
      params = { ...params, intensity: percentToIntensity(v) }
    },
  )
  num(
    ID.echoes,
    ECHOES,
    () => params.echoes,
    (v) => {
      params = { ...params, echoes: limitEchoes(v) }
    },
  )
  ID.damping.forEach((id, i) => {
    const key = DAMPING_ORDER[i]
    num(
      id,
      DAMPING,
      () => params.damping[key],
      (v) => {
        params = { ...params, damping: { ...params.damping, [key]: v } }
      },
    )
  })
  const pointIds: Record<PointKey, readonly number[]> = {
    sourceLeftFt: ID.sourceLeft,
    sourceRightFt: ID.sourceRight,
    micLeftFt: ID.micLeft,
    micRightFt: ID.micRight,
  }
  for (const k of POINTS) {
    pointIds[k].forEach((id, axis) => {
      num(
        id,
        POSITION_FT,
        () => params[k][axis],
        (v) => {
          const p = [...params[k]]
          p[axis] = limitPosition(v, dims(params)[axis])
          params = { ...params, [k]: p as unknown as RoomPoint }
        },
      )
    })
  }
  num(
    ID.dampingHz,
    DAMPING_HZ,
    () => params.dampingFrequencyHz,
    (v) => {
      params = { ...params, dampingFrequencyHz: limitDampingHz(v, ctx.sampleRate) }
    },
  )

  const syncEnabled = () => {
    for (const id of ID.sourceRight) h.setEnabled(id, !mono && !params.mixLeftRight)
    if (mono) for (const id of monoDisabledIds()) h.setEnabled(id, false)
  }
  bound.push(
    bindCheck(
      h,
      ID.mix,
      () => params.mixLeftRight,
      (v) => {
        params = { ...params, mixLeftRight: v }
        syncEnabled()
      },
    ),
  )
  h.setValue(ID.bypass, false)
  syncEnabled()

  const steps = (): readonly EffectStep[] => [{ effect: 'echo-chamber', params: structuredClone(params) }]
  mountPreview(h, ctx.preview, ID, steps)

  h.onCommand(ID.ok, () => {
    const chain = steps()
    h.close('close')
    ctx.run(chain, 'Echo Chamber')
  })

  mountPresetBox({
    handle: h,
    frameId: ID.presets,
    effect: 'echo-chamber',
    store: ctx.presets,
    initial: '',
    params: () => structuredClone(params),
    apply: (p) => {
      params = structuredClone(p)
      refreshAll()
      syncEnabled()
    },
    status: ctx.status,
  })
  return h
}
