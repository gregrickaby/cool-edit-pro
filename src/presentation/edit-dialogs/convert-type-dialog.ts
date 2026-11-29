// Edit > Convert Sample Type: Cool Edit's dialog 130, from the generated template.

import type { SampleFormat } from '../../domain/audio.ts'
import type { ConvertOptions } from '../../domain/convert.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import {
  DITHER_PDFS,
  SHAPING_CHOICES,
  defaultForm,
  describeFormat,
  fieldStates,
  mixDefaults,
  parseBits,
  toOptions,
  type ConvertForm,
} from './convert-type-model.ts'
import { MAX_QUALITY, MIN_QUALITY } from '../../domain/resample.ts'
import { SAMPLE_RATES } from './new-waveform-model.ts'

const ID = {
  ok: 1,
  help: 222,
  summary: 1019,
  presets: 3089,
  savePreset: 2043,
  deletePreset: 3126,
  rate: 321,
  rateList: 3065,
  quality: 2073,
  qualityValue: 2074,
  prePost: 3101,
  mono: 107,
  stereo: 108,
  leftMix: 3524,
  rightMix: 3525,
  bits: 322,
  bitsList: 3066,
  dither: 3036,
  depth: 3529,
  pdf: 3286,
  shaping: 2021,
  // The template also holds a second, overlapping list under the shaping one.
  spareList: 2023,
} as const

const BITS_CHOICES = ['8', '16', '32']

export interface ConvertTypeOptions {
  /** The open file's format. */
  format: SampleFormat
  /** Settings' Use Symmetric Dithering. */
  symmetric: boolean
  /** Called with the chosen options when the user presses OK. */
  convert: (options: ConvertOptions) => void
}

/** Opens the Convert Sample Type dialog. */
export function openConvertType(o: ConvertTypeOptions): DialogHandle {
  const source = o.format
  const h = openDialog('app/130', { disabled: [ID.help, ID.presets, ID.savePreset, ID.deletePreset] })
  h.setVisible(ID.spareList, false)
  const summary = h.control(ID.summary)
  if (summary) summary.textContent = `Convert from ${describeFormat(source)} to:`
  const slider = h.control(ID.quality)
  if (slider instanceof HTMLInputElement) {
    slider.min = String(MIN_QUALITY)
    slider.max = String(MAX_QUALITY)
  }
  h.setOptions(ID.bitsList, BITS_CHOICES)
  h.setOptions(
    ID.rateList,
    SAMPLE_RATES.map((r) => String(r)),
  )
  h.setOptions(
    ID.pdf,
    DITHER_PDFS.map((p) => p.label),
    1,
  )
  h.setOptions(
    ID.shaping,
    SHAPING_CHOICES.map((n) => n.label),
    0,
  )

  const read = (): ConvertForm => ({
    rate: String(h.value(ID.rate)),
    quality: Number(h.value(ID.quality)),
    prePost: h.value(ID.prePost) === true,
    channels: h.value(ID.mono) === true ? 1 : 2,
    leftMix: String(h.value(ID.leftMix)),
    rightMix: String(h.value(ID.rightMix)),
    bits: parseBits(String(h.value(ID.bits))) ?? source.bits,
    ditherOn: h.value(ID.dither) === true,
    depth: String(h.value(ID.depth)),
    pdf: pdfOf(h.value(ID.pdf)),
    shaping: SHAPING_CHOICES.find((c) => c.label === h.value(ID.shaping))?.id ?? 'none',
  })

  const initial = defaultForm(source)
  h.setValue(ID.rate, initial.rate)
  h.setValue(initial.channels === 1 ? ID.mono : ID.stereo, true)
  h.setValue(ID.leftMix, initial.leftMix)
  h.setValue(ID.rightMix, initial.rightMix)
  h.setValue(ID.bits, String(initial.bits))
  h.setValue(ID.quality, initial.quality)
  h.setValue(ID.prePost, initial.prePost)
  h.setValue(ID.dither, initial.ditherOn)
  h.setValue(ID.depth, initial.depth)

  let lastChannels = initial.channels
  const sync = () => {
    const form = read()
    if (form.channels !== lastChannels) {
      const mix = mixDefaults(source.channels, form.channels)
      h.setValue(ID.leftMix, mix.leftMix)
      h.setValue(ID.rightMix, mix.rightMix)
      lastChannels = form.channels
    }
    const states = fieldStates(source, form)
    const qualityValue = h.control(ID.qualityValue)
    if (qualityValue) qualityValue.textContent = String(form.quality)
    h.setEnabled(ID.quality, states.resample)
    h.setEnabled(ID.prePost, states.resample)
    h.setEnabled(ID.leftMix, states.mix)
    h.setEnabled(ID.rightMix, states.mix)
    h.setEnabled(ID.dither, states.ditherCheck)
    h.setEnabled(ID.depth, states.ditherDetail)
    h.setEnabled(ID.pdf, states.ditherDetail)
    h.setEnabled(ID.shaping, states.ditherDetail)
    const r = toOptions(source, form, o.symmetric)
    h.setEnabled(ID.ok, r.ok && r.changes && parseBits(String(h.value(ID.bits))) !== null)
  }
  h.onCommand(ID.rateList, (v) => {
    if (typeof v === 'string' && v) h.setValue(ID.rate, v)
    sync()
  })
  h.onCommand(ID.bitsList, (v) => {
    if (typeof v === 'string' && v) h.setValue(ID.bits, v)
    sync()
  })
  for (const id of [
    ID.rate,
    ID.quality,
    ID.prePost,
    ID.mono,
    ID.stereo,
    ID.leftMix,
    ID.rightMix,
    ID.bits,
    ID.dither,
    ID.depth,
    ID.pdf,
    ID.shaping,
  ])
    h.onCommand(id, sync)
  sync()

  h.onCommand(ID.ok, () => {
    const r = toOptions(source, read(), o.symmetric)
    if (!r.ok || !r.changes || parseBits(String(h.value(ID.bits))) === null) return
    o.convert(r.options)
    h.close()
  })
  return h
}

function pdfOf(label: string | number | boolean): ConvertForm['pdf'] {
  return DITHER_PDFS.find((p) => p.label === label)?.id ?? 'triangular'
}
