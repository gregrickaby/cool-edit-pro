import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BANDER_PRESETS,
  FIR_SPEC,
  bandNames,
  setBandCount,
  setCrossover,
} from '../../../src/presentation/dialogs/bander.ts'
import { bandSplitterDefaults } from '../../../src/domain/effects/band-splitter.ts'

test('output wave names carry each band range in whole Hz, up to the Nyquist frequency', () => {
  assert.deepEqual(bandNames('Jingle', bandSplitterDefaults, 22050), [
    'Jingle (0Hz-800Hz)',
    'Jingle (800Hz-3200Hz)',
    'Jingle (3200Hz-22050Hz)',
  ])
  const odd = { ...bandSplitterDefaults, bands: 2, crossoversHz: [799.9, 0, 0, 0, 0, 0, 0] }
  assert.deepEqual(bandNames('x', odd, 22050.5), ['x (0Hz-799Hz)', 'x (799Hz-22050Hz)'])
})

test('the names follow the clamped band count, as runMulti counts the outputs', () => {
  assert.equal(bandNames('x', { ...bandSplitterDefaults, bands: 12 }, 24000).length, 8)
})

test('a crossover is held to 0..Nyquist, then the used ones are sorted', () => {
  const s = { ...bandSplitterDefaults, bands: 4 }
  assert.deepEqual(setCrossover(s, 0, 5000, 24000).crossoversHz.slice(0, 3), [3200, 5000, 7000])
  assert.equal(setCrossover(s, 2, 99999, 24000).crossoversHz[2], 24000)
  assert.equal(setCrossover(s, 0, -5, 24000).crossoversHz[0], 0)
  assert.deepEqual(setCrossover(s, 3, 1, 24000).crossoversHz.slice(0, 4), [800, 3200, 7000, 1])
})

test('the band count stays 2 to 8', () => {
  assert.equal(setBandCount(bandSplitterDefaults, 1).bands, 2)
  assert.equal(setBandCount(bandSplitterDefaults, 12).bands, 8)
  assert.equal(setBandCount(bandSplitterDefaults, 5).bands, 5)
})

test('the FIR size field matches the domain range', () => {
  assert.equal(FIR_SPEC.min, 2)
  assert.equal(FIR_SPEC.max, 8192)
})

test('the factory presets come from the domain', () => {
  assert.deepEqual(
    BANDER_PRESETS.map((p) => p.name),
    ['3-Band - Pop/Rock 1', '4-Band - Pop/Rock 2', '4-Band - Sub/Mid Control', '5-Band - Broadcast '],
  )
  assert.deepEqual(BANDER_PRESETS[3].params.crossoversHz.slice(0, 4), [40, 120, 3200, 7500])
})
