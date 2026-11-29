// Envelope Follower (follower/10): shapes the process wave by the level of the analysis wave, into a new file. The
// graph uses Cool Edit's units, 0 to 1000 on both axes, where 1000 is 0 dB and 10 units are 1 dB.

import { DYNAMICS_GRAPH_MAX, graphToDb } from '../../domain/effects/dynamics.ts'
import {
  ENVELOPE_FOLLOWER_FACTORY_PRESETS,
  envelopeFollowerDefaults,
  parseEnvelopeFollowerPreset,
  type EnvelopeFollowerSettings,
} from '../../domain/effects/envelope-follower.ts'
import { openDialog } from '../dialog.ts'
import { bindCheck, bindNumber, lock, mountFactoryPresets, onRadio, selectRadio, setLabel } from './bind.ts'
import type { Bound, FactoryPreset } from './bind.ts'
import { clamp } from './common.ts'
import type { ValueSpec } from './common.ts'
import { describeCurve, readoutText, sampleCurve } from './dynamics.ts'
import { GraphCanvas } from './graph.ts'
import { insertPoint, linearTicks, movePoint, removePoint } from './graph-math.ts'
import type { Pt } from './graph-math.ts'
import { multiPreviewPlayer, nextTrackName, type MultiPreviewKey } from './multi.ts'
import { defaultPair } from './vocoder.ts'
import { mountPreviewWith } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  bypass: 1040,
  analysis: 1042,
  process: 1043,
  output: 1044,
  graph: 308,
  splines: 1041,
  flat: 1028,
  invert: 125,
  readout: 1017,
  description: 1033,
  presets: 1037,
  outputGain: 1030,
  attack: 1095,
  release: 1096,
  joint: 1036,
  inputGain: 1029,
  detectorAttack: 1097,
  detectorRelease: 1098,
  peak: 1027,
  rms: 1026,
  lowCutoff: 1038,
  highCutoff: 1039,
  lookahead: 1031,
}

const GAIN_DB: ValueSpec = { min: -100, max: 100, decimals: 1 }
const MS: ValueSpec = { min: 0, max: 5000, decimals: 1 }
const LOOKAHEAD_MS: ValueSpec = { min: 0, max: 1000, decimals: 1 }
const CUTOFF_HZ: ValueSpec = { min: 0, max: 1e6, decimals: 0 }
const MAX = DYNAMICS_GRAPH_MAX

type S = EnvelopeFollowerSettings
const round = (v: Pt): Pt => ({ x: Math.round(v.x), y: clamp(Math.round(v.y), 0, MAX) })

/** Moves a graph point, rounded to whole units. The end points keep their x. */
export function moveFollowerPoint(s: S, index: number, to: Pt): { params: S; index: number } {
  const r = movePoint(s.points, index, round(to), { xMin: 0, xMax: MAX, yMin: 0, yMax: MAX, lockEnds: true })
  return { params: { ...s, points: r.points }, index: r.index }
}

/** Adds a graph point between the end points. The index is -1 outside them. */
export function addFollowerPoint(s: S, at: Pt): { params: S; index: number } {
  const to = round(at)
  if (to.x <= s.points[0].x || to.x >= s.points[s.points.length - 1].x) return { params: s, index: -1 }
  const r = insertPoint(s.points, to)
  return { params: { ...s, points: r.points }, index: r.index }
}

export const removeFollowerPoint = (s: S, index: number): S =>
  index <= 0 || index >= s.points.length - 1 ? s : { ...s, points: removePoint(s.points, index) }

export const flatFollower = (s: S): S => ({ ...s, points: structuredClone(envelopeFollowerDefaults.points) })

export const invertFollower = (s: S): S => ({ ...s, points: s.points.map((p) => ({ x: p.x, y: MAX - p.y })) })

export const FOLLOWER_PRESETS: readonly FactoryPreset<S>[] =
  ENVELOPE_FOLLOWER_FACTORY_PRESETS.map(parseEnvelopeFollowerPreset)

export const openFollower: EffectDialogOpener = (ctx) => {
  const port = ctx.multi
  const waves = port.sources()
  const pair = defaultPair(waves, port.openId)
  let [analysis, process] = pair ?? ['', '']
  let s: S = { ...structuredClone(envelopeFollowerDefaults), highCutHz: ctx.sampleRate / 2 }
  const h = openDialog(ctx.key, { disabled: pair ? [] : [ID.ok, ID.preview, ID.bypass] })
  h.setVisible(ID.preview, true)
  h.setVisible(ID.bypass, true)

  const names = waves.map((w) => w.name)
  const output = nextTrackName(names)
  if (pair) {
    h.setOptions(
      ID.analysis,
      names,
      waves.findIndex((w) => w.id === analysis),
    )
    h.setOptions(
      ID.process,
      names,
      waves.findIndex((w) => w.id === process),
    )
  } else {
    h.setOptions(ID.analysis, ['(needs two files)'], 0)
    h.setOptions(ID.process, ['(needs two files)'], 0)
    lock(h, [ID.analysis, ID.process])
  }
  h.setOptions(ID.output, [output], 0)
  lock(h, [ID.output])
  const pick = (id: number, set: (wave: string) => void) =>
    h.onCommand(id, (v) => {
      const w = waves.find((x) => x.name === String(v)) ?? waves[Number(v)]
      if (w) set(w.id)
    })
  pick(ID.analysis, (w) => {
    analysis = w
  })
  pick(ID.process, (w) => {
    process = w
  })

  const desc = h.control(ID.description)
  if (desc instanceof HTMLTextAreaElement) desc.readOnly = true
  const canvas = h.control(ID.graph)
  const graph =
    canvas instanceof HTMLCanvasElement
      ? new GraphCanvas(canvas, {
          x: { min: 0, max: MAX, scale: 'linear' },
          y: { min: 0, max: MAX, scale: 'linear' },
          xTicks: () => linearTicks(0, MAX, 10),
          yTicks: () => linearTicks(0, MAX, 10),
          xLabel: (v) => String(Math.round(graphToDb(v))),
          yLabel: (v) => String(Math.round(graphToDb(v))),
          gutter: { right: 26, bottom: 16 },
        })
      : null
  const redraw = () => {
    graph?.draw({ guide: envelopeFollowerDefaults.points, curve: sampleCurve(s), points: s.points })
    h.setValue(ID.description, describeCurve(s.points))
  }

  const bound: Bound[] = []
  const field = (id: number, spec: ValueSpec, key: keyof S) =>
    bound.push(
      bindNumber(
        h,
        id,
        spec,
        () => s[key] as number,
        (v) => {
          s = { ...s, [key]: v }
        },
      ),
    )
  field(ID.outputGain, GAIN_DB, 'outputGainDb')
  field(ID.attack, MS, 'attackMs')
  field(ID.release, MS, 'releaseMs')
  field(ID.inputGain, GAIN_DB, 'inputGainDb')
  field(ID.detectorAttack, MS, 'detectorAttackMs')
  field(ID.detectorRelease, MS, 'detectorReleaseMs')
  field(ID.lowCutoff, CUTOFF_HZ, 'lowCutHz')
  field(ID.highCutoff, CUTOFF_HZ, 'highCutHz')
  field(ID.lookahead, LOOKAHEAD_MS, 'lookaheadMs')
  bound.push(
    bindCheck(
      h,
      ID.joint,
      () => s.jointChannels,
      (v) => {
        s = { ...s, jointChannels: v }
      },
    ),
    bindCheck(
      h,
      ID.splines,
      () => s.spline,
      (v) => {
        s = { ...s, spline: v }
        redraw()
      },
    ),
  )
  onRadio(h, [ID.peak, ID.rms], (i) => {
    s = { ...s, detector: i === 0 ? 'peak' : 'rms' }
  })
  const refresh = () => {
    for (const b of bound) b.refresh()
    selectRadio(h, [ID.peak, ID.rms], s.detector === 'peak' ? 0 : 1)
    redraw()
  }

  h.onCommand(ID.flat, () => {
    s = flatFollower(s)
    redraw()
  })
  h.onCommand(ID.invert, () => {
    s = invertFollower(s)
    redraw()
  })
  graph?.interact({
    points: () => s.points,
    move(i, to) {
      const r = moveFollowerPoint(s, i, to)
      s = r.params
      redraw()
      return r.index
    },
    add(at) {
      const r = addFollowerPoint(s, at)
      s = r.params
      redraw()
      return r.index
    },
    remove(i) {
      s = removeFollowerPoint(s, i)
      redraw()
    },
    hover(at) {
      setLabel(h, ID.readout, readoutText(s, at))
    },
  })
  mountFactoryPresets({
    handle: h,
    frameId: ID.presets,
    presets: FOLLOWER_PRESETS,
    initial: '',
    get: () => s,
    apply: (p) => {
      s = p
      refresh()
    },
    status: ctx.status,
  })

  const step = () => ({ effect: 'envelope-follower' as const, params: structuredClone(s) })
  if (pair)
    mountPreviewWith(
      h,
      multiPreviewPlayer(port, (out) => out[0]),
      { preview: ID.preview, bypass: ID.bypass },
      (bypass): MultiPreviewKey => ({ step: step(), sources: [analysis, process], dry: 1, bypass }),
    )
  h.onCommand(ID.ok, () => {
    if (!pair || analysis === process) {
      ctx.status('Pick two different files for the analysis and process waves.')
      return
    }
    h.close('close')
    port.run(step(), [analysis, process], [output], 'Envelope Follower')
  })
  refresh()
  return h
}
