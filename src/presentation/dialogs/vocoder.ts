// Vocoder (vocoder/500): shapes the process wave by the spectrum of the control wave, into a new file. Cool Edit's
// dialog has no Bypass box.

import type { WaveSource } from '../../application/session.ts'
import {
  VOCODER_FACTORY_PRESETS,
  VOCODER_FFT_SIZES,
  clampVocoderSettings,
  parseVocoderPreset,
  vocoderDefaults,
  type VocoderSettings,
} from '../../domain/effects/vocoder.ts'
import { openDialog } from '../dialog.ts'
import { bindNumber, lock, mountFactoryPresets, onRadio, selectRadio } from './bind.ts'
import type { Bound, FactoryPreset } from './bind.ts'
import type { ValueSpec } from './common.ts'
import { multiPreviewPlayer, nextTrackName, type MultiPreviewKey } from './multi.ts'
import { mountPreviewWith } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 1031,
  control: 1042,
  process: 1043,
  output: 1044,
  fftSize: 1029,
  overlays: 1128,
  interval: 1016,
  intervalRadio: 1131,
  widthRadio: 1132,
  width: 1133,
  crossover: 1127,
  resynthesis: 1129,
  affect: 1126,
  amplification: 110,
  presets: 1124,
}

export const RESYNTHESIS_WINDOWS = [
  '1 - Wide',
  '2 - Medium',
  '3 - Narrow',
  '4 - Very Narrow',
  '5 - Super Narrow',
] as const

const OVERLAY_SPEC: ValueSpec = { min: 2, max: 100, decimals: 0 }
const MS_SPEC: ValueSpec = { min: 0, max: 100000, decimals: 0 }
const WIDTH_SPEC: ValueSpec = { min: 0, max: 100, decimals: 0 }
const CROSSOVER_SPEC: ValueSpec = { min: 1, max: 100000, decimals: 0 }
const AFFECT_SPEC: ValueSpec = { min: -100000, max: 100000, decimals: 0 }
const DB_SPEC: ValueSpec = { min: -1000, max: 1000, decimals: 1 }

export const intervalMs = (frames: number, rate: number): number => Math.trunc((frames * 1000) / rate)
export const framesFromMs = (ms: number, rate: number): number => Math.trunc((ms * rate) / 1000)

/** Window Width in %, the span of `overlays` intervals over the FFT size. */
export const widthPercent = (s: VocoderSettings): number =>
  Math.min(100, Math.trunc((s.overlays * s.intervalFrames * 100) / s.fftSize))

export const intervalFromWidth = (fftSize: number, width: number, overlays: number): number =>
  Math.trunc(Math.trunc((fftSize * width) / 100) / overlays)

export const resynthesisItems = (overlays: number): string[] =>
  RESYNTHESIS_WINDOWS.slice(0, Math.max(1, Math.min(RESYNTHESIS_WINDOWS.length, overlays - 1)))

export const setOverlays = (s: VocoderSettings, overlays: number): VocoderSettings =>
  clampVocoderSettings({ ...s, overlays: Math.min(100, Math.max(2, Math.trunc(overlays))) })

/** A new FFT size keeps the interval, or with Window Width on keeps the width and recomputes the interval. */
export function setFftSize(s: VocoderSettings, fftSize: number, byWidth: boolean): VocoderSettings {
  const intervalFrames = byWidth ? intervalFromWidth(fftSize, widthPercent(s), s.overlays) : s.intervalFrames
  return clampVocoderSettings({ ...s, fftSize, intervalFrames })
}

/** The control and process waves to show first: the open file, then the next other file. Null with fewer than two. */
export function defaultPair(waves: readonly WaveSource[], openId: string | null): [string, string] | null {
  if (waves.length < 2) return null
  const control = waves.find((w) => w.id === openId) ?? waves[0]
  const process = waves.find((w) => w.id !== control.id)
  return process ? [control.id, process.id] : null
}

export const VOCODER_PRESETS: readonly FactoryPreset<VocoderSettings>[] =
  VOCODER_FACTORY_PRESETS.map(parseVocoderPreset)

export const openVocoder: EffectDialogOpener = (ctx) => {
  const port = ctx.multi
  const waves = port.sources()
  const pair = defaultPair(waves, port.openId)
  let [control, process] = pair ?? ['', '']
  let s: VocoderSettings = structuredClone(vocoderDefaults)
  let byWidth = false
  const rate = () => waves.find((w) => w.id === control)?.format.sampleRate ?? ctx.sampleRate
  const h = openDialog(ctx.key, { disabled: pair ? [] : [ID.ok, ID.preview] })
  h.setVisible(ID.preview, true)

  const names = waves.map((w) => w.name)
  const output = nextTrackName(names)
  if (pair) {
    h.setOptions(
      ID.control,
      names,
      waves.findIndex((w) => w.id === control),
    )
    h.setOptions(
      ID.process,
      names,
      waves.findIndex((w) => w.id === process),
    )
  } else {
    h.setOptions(ID.control, ['(needs two files)'], 0)
    h.setOptions(ID.process, ['(needs two files)'], 0)
    lock(h, [ID.control, ID.process])
  }
  h.setOptions(ID.output, [output], 0)
  lock(h, [ID.output])
  const pick = (id: number, set: (wave: string) => void) =>
    h.onCommand(id, (v) => {
      const w = waves.find((x) => x.name === String(v)) ?? waves[Number(v)]
      if (w) set(w.id)
    })
  pick(ID.control, (w) => {
    control = w
    refresh()
  })
  pick(ID.process, (w) => {
    process = w
  })
  h.onCommand(ID.fftSize, (v) => {
    const f = Number(v)
    if ((VOCODER_FFT_SIZES as readonly number[]).includes(f)) s = setFftSize(s, f, byWidth)
    refresh()
  })
  h.onCommand(ID.resynthesis, (v) => {
    const i = RESYNTHESIS_WINDOWS.indexOf(String(v) as (typeof RESYNTHESIS_WINDOWS)[number])
    if (i >= 0) s = clampVocoderSettings({ ...s, resynthesisWindow: i + 1 })
  })

  const bound: Bound[] = []
  const field = (id: number, spec: ValueSpec, get: () => number, set: (v: number) => void) =>
    bound.push(
      bindNumber(h, id, spec, get, (v) => {
        set(v)
        refresh()
      }),
    )
  field(
    ID.overlays,
    OVERLAY_SPEC,
    () => s.overlays,
    (v) => {
      s = setOverlays(s, v)
    },
  )
  field(
    ID.interval,
    MS_SPEC,
    () => intervalMs(s.intervalFrames, rate()),
    (v) => {
      s = clampVocoderSettings({ ...s, intervalFrames: framesFromMs(v, rate()) })
    },
  )
  field(
    ID.width,
    WIDTH_SPEC,
    () => widthPercent(s),
    (v) => {
      s = clampVocoderSettings({ ...s, intervalFrames: intervalFromWidth(s.fftSize, v, s.overlays) })
    },
  )
  field(
    ID.crossover,
    CROSSOVER_SPEC,
    () => s.crossoverHz,
    (v) => {
      s = clampVocoderSettings({ ...s, crossoverHz: v })
    },
  )
  field(
    ID.affect,
    AFFECT_SPEC,
    () => s.affectLevelPercent,
    (v) => {
      s = { ...s, affectLevelPercent: v }
    },
  )
  field(
    ID.amplification,
    DB_SPEC,
    () => s.amplificationDb,
    (v) => {
      s = { ...s, amplificationDb: v }
    },
  )

  function refresh() {
    for (const b of bound) b.refresh()
    h.setOptions(ID.fftSize, VOCODER_FFT_SIZES.map(String), VOCODER_FFT_SIZES.indexOf(s.fftSize as never))
    h.setOptions(ID.resynthesis, resynthesisItems(s.overlays), s.resynthesisWindow - 1)
    selectRadio(h, [ID.intervalRadio, ID.widthRadio], byWidth ? 1 : 0)
    h.setEnabled(ID.interval, !byWidth)
    h.setEnabled(ID.width, byWidth)
  }
  onRadio(h, [ID.intervalRadio, ID.widthRadio], (i) => {
    byWidth = i === 1
    refresh()
  })
  mountFactoryPresets({
    handle: h,
    frameId: ID.presets,
    presets: VOCODER_PRESETS,
    initial: '',
    get: () => s,
    apply: (p) => {
      s = p
      refresh()
    },
    status: ctx.status,
  })

  const step = () => ({ effect: 'vocoder' as const, params: structuredClone(s) })
  if (pair)
    mountPreviewWith(
      h,
      multiPreviewPlayer(port, (out) => out[0]),
      { preview: ID.preview },
      (): MultiPreviewKey => ({ step: step(), sources: [control, process], dry: 1, bypass: false }),
    )
  h.onCommand(ID.ok, () => {
    if (!pair || control === process) {
      ctx.status('Pick two different files for the control and process waves.')
      return
    }
    h.close('close')
    port.run(step(), [control, process], [output], 'Vocoder')
  })
  refresh()
  return h
}
