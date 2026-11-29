import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isGeneratorChain } from '../../src/domain/settings.ts'
import { tonesDefaults } from '../../src/domain/effects/tones.ts'
import { dtmfDefaults } from '../../src/domain/effects/dtmf.ts'
import { noiseDefaults } from '../../src/domain/effects/noise.ts'
import { silenceDefaults } from '../../src/domain/effects/silence.ts'

test('Noise, Silence, DTMF Signals and Tones in Generate mode are generator chains', () => {
  assert.equal(isGeneratorChain([{ effect: 'noise', params: noiseDefaults }]), true)
  assert.equal(isGeneratorChain([{ effect: 'dtmf', params: dtmfDefaults }]), true)
  assert.equal(isGeneratorChain([{ effect: 'tones', params: tonesDefaults }]), true)
  assert.equal(isGeneratorChain([{ effect: 'silence', params: silenceDefaults }]), true)
  assert.equal(isGeneratorChain([]), false)
})

test('Tones that modulates, mixes or demodulates runs on the selection', () => {
  for (const mode of ['modulate', 'mix', 'demodulate'] as const)
    assert.equal(isGeneratorChain([{ effect: 'tones', params: { ...tonesDefaults, mode } }]), false)
})
