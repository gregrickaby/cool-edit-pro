import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SampleFormat } from '../../../src/domain/audio.ts'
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
} from '../../../src/presentation/edit-dialogs/convert-type-model.ts'

const src: SampleFormat = { sampleRate: 48000, bits: 32, channels: 2 }

test('the form starts at the current format with the dither defaults', () => {
  assert.deepEqual(defaultForm(src), {
    rate: '48000',
    quality: 150,
    prePost: true,
    channels: 2,
    leftMix: '100',
    rightMix: '100',
    bits: 32,
    ditherOn: true,
    depth: '1',
    pdf: 'triangular',
    shaping: 'none',
  })
})

test('mix defaults follow the direction: 100/100 for mono to stereo, 50/50 for stereo to mono', () => {
  assert.deepEqual(mixDefaults(1, 2), { leftMix: '100', rightMix: '100' })
  assert.deepEqual(mixDefaults(2, 1), { leftMix: '50', rightMix: '50' })
  assert.deepEqual(mixDefaults(1, 1), { leftMix: '100', rightMix: '100' })
})

test('the mix fields and dither controls enable only where they apply', () => {
  const form: ConvertForm = defaultForm(src)
  assert.deepEqual(fieldStates(src, form), { resample: false, mix: false, ditherCheck: false, ditherDetail: false })
  assert.equal(fieldStates(src, { ...form, channels: 1 }).mix, true)
  assert.equal(fieldStates({ ...src, channels: 1 }, { ...form, channels: 2 }).mix, true)
  assert.deepEqual(fieldStates(src, { ...form, bits: 16 }), {
    resample: false,
    mix: false,
    ditherCheck: true,
    ditherDetail: true,
  })
  assert.deepEqual(fieldStates(src, { ...form, bits: 16, ditherOn: false }), {
    resample: false,
    mix: false,
    ditherCheck: true,
    ditherDetail: false,
  })
  assert.equal(fieldStates({ ...src, bits: 16 }, { ...form, bits: 32 }).ditherCheck, false)
})

test('the form maps to conversion options with mixes as fractions', () => {
  const r = toOptions(src, { ...defaultForm(src), channels: 1, leftMix: '50', rightMix: '-25', bits: 16, depth: '0.5' })
  assert.deepEqual(r, {
    ok: true,
    options: {
      rate: 48000,
      quality: 150,
      prePost: true,
      channels: 1,
      bits: 16,
      leftMix: 0.5,
      rightMix: -0.25,
      dither: { enabled: true, depth: 0.5, pdf: 'triangular', shaping: 'none', symmetric: true },
    },
    changes: true,
  })
})

test('dither is off in the options when the resolution does not drop', () => {
  const r = toOptions(src, defaultForm(src))
  assert.equal(r.ok && r.options.dither.enabled, false)
})

test('the quality slider and Pre/Post check apply only when the rate changes', () => {
  const form = defaultForm(src)
  assert.equal(fieldStates(src, form).resample, false)
  assert.equal(fieldStates(src, { ...form, rate: '44100' }).resample, true)
  assert.equal(fieldStates(src, { ...form, rate: '44100.5' }).resample, false)
  assert.equal(fieldStates(src, { ...form, rate: 'abc' }).resample, false)
})

test('a new rate maps to options with its quality and Pre/Post, and counts as a change', () => {
  const r = toOptions(src, { ...defaultForm(src), rate: '44100', quality: 300, prePost: false })
  assert.ok(r.ok)
  assert.equal(r.options.rate, 44100)
  assert.equal(r.options.quality, 300)
  assert.equal(r.options.prePost, false)
  assert.equal(r.changes, true)
})

test('quality and Pre/Post are ignored when the rate stays', () => {
  const r = toOptions(src, { ...defaultForm(src), quality: 5, prePost: false, bits: 16 })
  assert.ok(r.ok)
  assert.equal(r.options.quality, 150)
  assert.equal(r.options.prePost, true)
})

test('rates must be whole hertz within the New Waveform limits, and quality 30 to 999', () => {
  const base = defaultForm(src)
  for (const rate of ['', 'abc', '44100.5', '5999', '192001', '-44100'])
    assert.equal(toOptions(src, { ...base, rate }).ok, false, rate)
  assert.equal(toOptions(src, { ...base, rate: '6000' }).ok, true)
  assert.equal(toOptions(src, { ...base, rate: '192000' }).ok, true)
  for (const quality of [29, 1000, 150.5, Number.NaN])
    assert.equal(toOptions(src, { ...base, rate: '44100', quality }).ok, false, String(quality))
  assert.equal(toOptions(src, { ...base, rate: '44100', quality: 30 }).ok, true)
  assert.equal(toOptions(src, { ...base, rate: '44100', quality: 999 }).ok, true)
})

test('a typed resolution must be 8, 16 or 32', () => {
  assert.equal(parseBits('16'), 16)
  assert.equal(parseBits(' 8 '), 8)
  assert.equal(parseBits('32'), 32)
  for (const t of ['', '24', 'x', '16.5']) assert.equal(parseBits(t), null, t)
})

test('bad numbers are refused only where the field applies', () => {
  const base = defaultForm(src)
  assert.equal(toOptions(src, { ...base, channels: 1, leftMix: 'x' }).ok, false)
  assert.equal(toOptions(src, { ...base, channels: 1, rightMix: '' }).ok, false)
  assert.equal(toOptions(src, { ...base, leftMix: 'x' }).ok, true)
  assert.equal(toOptions(src, { ...base, bits: 16, depth: '-1' }).ok, false)
  assert.equal(toOptions(src, { ...base, bits: 16, depth: 'abc' }).ok, false)
  assert.equal(toOptions(src, { ...base, bits: 16, depth: '0' }).ok, true)
  assert.equal(toOptions(src, { ...base, bits: 16, ditherOn: false, depth: 'abc' }).ok, true)
  assert.equal(toOptions(src, { ...base, rate: 'abc' }).ok, false)
})

test('a conversion that changes nothing is flagged', () => {
  const r = toOptions(src, defaultForm(src))
  assert.equal(r.ok && r.changes, false)
  const r2 = toOptions(src, { ...defaultForm(src), bits: 16 })
  assert.equal(r2.ok && r2.changes, true)
})

test("every p.d.f. and shaping is listed, the shapings in Cool Edit's order", () => {
  assert.deepEqual(
    DITHER_PDFS.map((p) => p.id),
    ['rectangular', 'triangular', 'gaussian', 'shaped-triangular', 'shaped-gaussian'],
  )
  assert.deepEqual(
    SHAPING_CHOICES.map((n) => n.label),
    [
      'No Noise Shaping',
      'Noise Shaping A',
      'Noise Shaping B',
      'Noise Shaping C1',
      'Noise Shaping C2',
      'Noise Shaping C3',
      'Noise Shaping D',
      'Noise Shaping E',
      'Noise Shaping E2',
      'Noise Shaping (44.1KHz)',
      'Noise Shaping (48KHz)',
      'Noise Shaping (96KHz)',
    ],
  )
})

test('the shaping and the p.d.f. reach the dither options, with symmetric dithering on', () => {
  const r = toOptions(src, { ...defaultForm(src), bits: 16, pdf: 'shaped-gaussian', shaping: 'C2' })
  assert.deepEqual(r.ok && r.options.dither, {
    enabled: true,
    depth: 1,
    pdf: 'shaped-gaussian',
    shaping: 'C2',
    symmetric: true,
  })
})

test('symmetric dithering follows the Settings value', () => {
  const form = { ...defaultForm(src), bits: 16 as const }
  const off = toOptions(src, form, false)
  assert.equal(off.ok && off.options.dither.symmetric, false)
  const on = toOptions(src, form, true)
  assert.equal(on.ok && on.options.dither.symmetric, true)
})

test('with dither off the options carry no dither, whatever the shaping', () => {
  const r = toOptions(src, { ...defaultForm(src), bits: 16, ditherOn: false, shaping: 'E2' })
  assert.equal(r.ok && r.options.dither.enabled, false)
})

test('describeFormat names the rate, channels and resolution', () => {
  assert.equal(describeFormat(src), '48000 Hz, Stereo, 32-bit float')
  assert.equal(describeFormat({ sampleRate: 44100, bits: 16, channels: 1 }), '44100 Hz, Mono, 16-bit')
})
