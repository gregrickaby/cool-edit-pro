// Frequency Band Splitter (bander/10): splits the open file into 2 to 8 new files, one per band. Preview plays the
// bands mixed back together, and Bypass plays the file dry.

import {
  BAND_SPLITTER_FACTORY_PRESETS,
  BAND_SPLITTER_MAX_BANDS,
  BAND_SPLITTER_MAX_FIR_SIZE,
  BAND_SPLITTER_MIN_BANDS,
  BAND_SPLITTER_MIN_FIR_SIZE,
  bandSplitterDefaults,
  clampBandSplitter,
  parseBandSplitterPreset,
  type BandSplitterSettings,
} from '../../domain/effects/band-splitter.ts'
import type { MultiStep } from '../../domain/multi.ts'
import { openDialog } from '../dialog.ts'
import { bindNumber, mountFactoryPresets, onRadio, selectRadio } from './bind.ts'
import type { Bound, FactoryPreset } from './bind.ts'
import { clamp } from './common.ts'
import type { ValueSpec } from './common.ts'
import { mixWaves, multiPreviewPlayer, type MultiPreviewKey } from './multi.ts'
import { mountPreviewWith } from './preview.ts'
import type { EffectDialogOpener } from './types.ts'

const ID = {
  ok: 1,
  preview: 3,
  bypass: 1040,
  presets: 1037,
  bandRadios: [1046, 1047, 1048, 1049, 1050, 1051, 1052],
  crossovers: [1055, 1056, 1057, 1058, 1059, 1060, 1061],
  waves: [1063, 1064, 1065, 1066, 1067, 1068, 1069, 1070],
  firSize: 1062,
}

export const FIR_SPEC: ValueSpec = { min: BAND_SPLITTER_MIN_FIR_SIZE, max: BAND_SPLITTER_MAX_FIR_SIZE, decimals: 0 }

/** The names of the output waves, as Cool Edit writes them: the source name and each band's range in whole Hz. */
export function bandNames(base: string, settings: BandSplitterSettings, nyquistHz: number): string[] {
  const { bands, crossoversHz } = clampBandSplitter(settings, nyquistHz * 2)
  const edges = [0, ...crossoversHz.slice(0, bands - 1), nyquistHz].map(Math.trunc)
  return Array.from({ length: bands }, (_, i) => `${base} (${edges[i]}Hz-${edges[i + 1]}Hz)`)
}

/** Sets crossover `index`, held to 0..Nyquist, then sorts the crossovers in use, as the dialog does. */
export function setCrossover(
  s: BandSplitterSettings,
  index: number,
  hz: number,
  nyquistHz: number,
): BandSplitterSettings {
  const crossoversHz = [...s.crossoversHz]
  crossoversHz[index] = clamp(hz, 0, nyquistHz)
  const used = crossoversHz.slice(0, s.bands - 1).toSorted((a, b) => a - b)
  crossoversHz.splice(0, used.length, ...used)
  return { ...s, crossoversHz }
}

/** Changes the band count, held to 2..8. */
export const setBandCount = (s: BandSplitterSettings, bands: number): BandSplitterSettings => ({
  ...s,
  bands: clamp(Math.round(bands), BAND_SPLITTER_MIN_BANDS, BAND_SPLITTER_MAX_BANDS),
})

export const BANDER_PRESETS: readonly FactoryPreset<BandSplitterSettings>[] = BAND_SPLITTER_FACTORY_PRESETS.map(
  (text) => {
    const p = parseBandSplitterPreset(text)
    return { name: p.name, params: p.settings }
  },
)

export const openBander: EffectDialogOpener = (ctx) => {
  const nyquist = ctx.sampleRate / 2
  const port = ctx.multi
  const source = port.sources().find((w) => w.id === port.openId)
  const canRun = ctx.canRun && !!source
  let s: BandSplitterSettings = structuredClone(bandSplitterDefaults)
  const h = openDialog(ctx.key, { disabled: canRun ? [] : [ID.ok, ID.preview, ID.bypass] })
  h.setVisible(ID.preview, true)
  h.setVisible(ID.bypass, true)

  const names = () => bandNames(source?.name ?? 'Wave', s, nyquist)
  const showNames = () => {
    const n = names()
    ID.waves.forEach((id, i) => {
      h.setValue(id, n[i] ?? '')
      h.setEnabled(id, i < s.bands)
    })
  }
  const edits: Bound[] = []
  const refresh = () => {
    selectRadio(h, ID.bandRadios, s.bands - BAND_SPLITTER_MIN_BANDS)
    ID.crossovers.forEach((id, i) => h.setEnabled(id, i < s.bands - 1))
    for (const e of edits) e.refresh()
    showNames()
  }
  const spec: ValueSpec = { min: 0, max: nyquist, decimals: 0 }
  ID.crossovers.forEach((id, i) => {
    edits.push(
      bindNumber(
        h,
        id,
        spec,
        () => s.crossoversHz[i],
        (v) => {
          s = setCrossover(s, i, v, nyquist)
          refresh()
        },
      ),
    )
  })
  edits.push(
    bindNumber(
      h,
      ID.firSize,
      FIR_SPEC,
      () => s.maxFirSize,
      (v) => {
        s = { ...s, maxFirSize: v }
      },
    ),
  )
  onRadio(h, ID.bandRadios, (i) => {
    s = setBandCount(s, i + BAND_SPLITTER_MIN_BANDS)
    refresh()
  })
  mountFactoryPresets({
    handle: h,
    frameId: ID.presets,
    presets: BANDER_PRESETS,
    initial: '',
    get: () => s,
    apply: (p) => {
      s = p
      refresh()
    },
    status: ctx.status,
  })

  const step = (): MultiStep => ({ effect: 'band-splitter', params: structuredClone(s) })
  if (source)
    mountPreviewWith(
      h,
      multiPreviewPlayer(port, mixWaves),
      { preview: ID.preview, bypass: ID.bypass },
      (bypass): MultiPreviewKey => ({ step: step(), sources: [source.id], dry: 0, bypass }),
    )

  h.onCommand(ID.ok, () => {
    if (!source) return
    const outputs = names()
    h.close('close')
    port.run(step(), [source.id], outputs, 'Frequency Band Splitter')
  })
  refresh()
  return h
}
