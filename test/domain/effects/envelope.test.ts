import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ENVELOPE_FACTORY_PRESETS,
  applyEnvelope,
  envelopeDefaults,
  parseEnvelopePreset,
  type EnvelopeSettings,
} from '../../../src/domain/effects/envelope.ts'

interface Case {
  name: string
  settings: EnvelopeSettings
  channels?: number[][]
  fill?: number[]
  frames?: number
  expected?: number[][]
  expectedBase64?: string[]
}

// Reference output of Envelope with Cool Edit's graph code, on 32-bit float samples. Long cases fill each channel
// with one value and store the output as base64.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./envelope-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

for (const c of cases) {
  test(`matches Envelope: ${c.name}`, () => {
    const data = c.channels
      ? c.channels.map((ch) => Float32Array.from(ch))
      : c.fill!.map((v) => new Float32Array(c.frames!).fill(v))
    applyEnvelope(data, c.settings)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expected ?? c.expectedBase64!.map(floats),
    )
  })
}

test('the default envelope is the Bell Curve without splines', () => {
  assert.deepEqual(envelopeDefaults.points[0], { x: 0, y: 100 })
  assert.deepEqual(envelopeDefaults.points.at(-1), { x: 1000, y: 0 })
  assert.equal(envelopeDefaults.points.length, 9)
  assert.equal(envelopeDefaults.amplification, 1)
  assert.equal(envelopeDefaults.spline, false)
})

test('empty audio is left alone', () => {
  const data = [new Float32Array(0)]
  applyEnvelope(data, envelopeDefaults)
  assert.equal(data[0].length, 0)
})

test('reads a preset string with and without the amplification and Splines fields', () => {
  assert.deepEqual(parseEnvelopePreset('Smooth Fade In,3,4,0,0,250,0,750,100,1000,100,1,1'), {
    name: 'Smooth Fade In',
    params: {
      points: [
        { x: 0, y: 0 },
        { x: 250, y: 0 },
        { x: 750, y: 100 },
        { x: 1000, y: 100 },
      ],
      amplification: 1,
      spline: true,
    },
  })
  assert.deepEqual(parseEnvelopePreset('Bell Curve,3,2,0,100,1000,0').params, {
    points: [
      { x: 0, y: 100 },
      { x: 1000, y: 0 },
    ],
    amplification: 1,
    spline: false,
  })
})

test('rejects bad preset strings', () => {
  assert.throws(() => parseEnvelopePreset('X,3,2,0,100,1000'), /Bad Envelope preset/)
  assert.throws(() => parseEnvelopePreset('X,3,1,0,100'), /Bad Envelope preset/)
  assert.throws(() => parseEnvelopePreset(',3,2,0,100,1000,0'), /Bad Envelope preset/)
  assert.throws(() => parseEnvelopePreset('X,3,2,0,100,1000,a'), /must be a number/)
  assert.throws(() => parseEnvelopePreset('X,3,2,0,100,1000,0,1,0,7'), /Bad Envelope preset/)
})

test('reads all 14 factory presets', () => {
  const names = ENVELOPE_FACTORY_PRESETS.map((t) => parseEnvelopePreset(t).name)
  assert.equal(names.length, 14)
  assert.equal(new Set(names).size, 14)
})
