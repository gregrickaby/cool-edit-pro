import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchInputs, multiInputCount, multiOutputCount, processMulti, type MultiStep } from '../../src/domain/multi.ts'
import { bandSplitterDefaults, splitBands } from '../../src/domain/effects/band-splitter.ts'
import { applyVocoder, vocoderDefaults } from '../../src/domain/effects/vocoder.ts'
import { applyEnvelopeFollower, envelopeFollowerDefaults } from '../../src/domain/effects/envelope-follower.ts'

const SR = 48000
const ramp = (n: number, k = 1) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.01 * k) * 0.5)

test('matchInputs pads and trims to the first input and maps mono to stereo', () => {
  const out = matchInputs([
    { sampleRate: SR, data: [new Float32Array([1, 2, 3])] },
    { sampleRate: SR, data: [new Float32Array([4]), new Float32Array([5])] },
    { sampleRate: SR, data: [new Float32Array([6, 7, 8, 9])] },
  ])
  assert.deepEqual(
    out.map((w) => w.map((c) => Array.from(c))),
    [
      [
        [1, 2, 3],
        [1, 2, 3],
      ],
      [
        [4, 0, 0],
        [5, 0, 0],
      ],
      [
        [6, 7, 8],
        [6, 7, 8],
      ],
    ],
  )
})

test('matchInputs keeps mono inputs mono', () => {
  const out = matchInputs([
    { sampleRate: SR, data: [new Float32Array([1, 2])] },
    { sampleRate: SR, data: [new Float32Array([3, 4])] },
  ])
  assert.deepEqual(
    out.map((w) => w.length),
    [1, 1],
  )
})

test('matchInputs gives distinct copies when the same wave comes twice', () => {
  const data = [new Float32Array([1, 2])]
  const [a, b] = matchInputs([
    { sampleRate: SR, data },
    { sampleRate: SR, data },
  ])
  assert.notEqual(a[0].buffer, b[0].buffer)
  assert.notEqual(a[0].buffer, data[0].buffer)
  assert.deepEqual(Array.from(b[0]), [1, 2])
})

test('matchInputs rejects inputs of different sample rates', () => {
  assert.throws(
    () =>
      matchInputs([
        { sampleRate: SR, data: [new Float32Array(2)] },
        { sampleRate: 44100, data: [new Float32Array(2)] },
      ]),
    /sample rate/,
  )
})

test('multiInputCount and multiOutputCount follow each effect', () => {
  const bander: MultiStep = { effect: 'band-splitter', params: { ...bandSplitterDefaults, bands: 5 } }
  assert.equal(multiInputCount(bander), 1)
  assert.equal(multiOutputCount(bander, SR), 5)
  assert.equal(multiOutputCount({ effect: 'band-splitter', params: { ...bandSplitterDefaults, bands: 20 } }, SR), 8)
  assert.equal(multiInputCount({ effect: 'vocoder', params: vocoderDefaults }), 2)
  assert.equal(multiOutputCount({ effect: 'vocoder', params: vocoderDefaults }, SR), 1)
  assert.equal(multiInputCount({ effect: 'envelope-follower', params: envelopeFollowerDefaults }), 2)
  assert.equal(multiOutputCount({ effect: 'envelope-follower', params: envelopeFollowerDefaults }, SR), 1)
})

test('processMulti runs Frequency Band Splitter on the one input', () => {
  const x = [ramp(2000), ramp(2000, 3)]
  const step: MultiStep = { effect: 'band-splitter', params: bandSplitterDefaults }
  assert.deepEqual(processMulti([x], SR, step), splitBands(x, bandSplitterDefaults, SR))
})

test('processMulti runs Vocoder with the control wave first', () => {
  const control = [ramp(5000)]
  const carrier = [ramp(5000, 7)]
  const step: MultiStep = { effect: 'vocoder', params: vocoderDefaults }
  assert.deepEqual(processMulti([control, carrier], SR, step), [applyVocoder(control, carrier, vocoderDefaults, SR)])
})

test('processMulti runs Envelope Follower with the analysis wave first', () => {
  const analysis = [ramp(3000)]
  const proc = [ramp(3000, 5)]
  const step: MultiStep = { effect: 'envelope-follower', params: envelopeFollowerDefaults }
  assert.deepEqual(processMulti([analysis, proc], SR, step), [
    applyEnvelopeFollower(analysis, proc, envelopeFollowerDefaults, SR),
  ])
})

test('processMulti rejects the wrong number of inputs', () => {
  assert.throws(() => processMulti([[ramp(10)]], SR, { effect: 'vocoder', params: vocoderDefaults }), /2 input/)
})
