import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ENVELOPE_FOLLOWER_FACTORY_PRESETS,
  applyEnvelopeFollower,
  clampEnvelopeFollower,
  envelopeFollowerDefaults,
  parseEnvelopeFollowerPreset,
  type EnvelopeFollowerSettings,
} from '../../../src/domain/effects/envelope-follower.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
  burst: [number, number, number] | null
}

interface Case {
  name: string
  sampleRate: number
  settings: EnvelopeFollowerSettings
  analysisSpecs: ChannelSpec[]
  processSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Envelope Follower on 16-bit-scale float samples. Inputs come from the same xorshift32 generator, so
// only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./follower-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

/** xorshift32 noise in 1/32768 steps, scaled down outside the burst. */
function generate(s: ChannelSpec): Float32Array {
  const out = new Float32Array(s.frames)
  let x = s.seed >>> 0
  for (let i = 0; i < s.frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    let v = (((x >>> 16) - 32768) / 32768) * s.amp
    if (s.burst && (i < s.burst[0] || i >= s.burst[1])) v *= s.burst[2]
    out[i] = v
  }
  return out
}

for (const c of cases) {
  test(`matches Envelope Follower: ${c.name}`, () => {
    const out = applyEnvelopeFollower(
      c.analysisSpecs.map(generate),
      c.processSpecs.map(generate),
      c.settings,
      c.sampleRate,
    )
    assert.deepEqual(
      out.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('the defaults match Cool Edit', () => {
  assert.equal(envelopeFollowerDefaults.detector, 'peak')
  assert.equal(envelopeFollowerDefaults.lookaheadMs, 3)
  assert.deepEqual(envelopeFollowerDefaults.points, [
    { x: 0, y: 0 },
    { x: 1000, y: 1000 },
  ])
})

test('empty audio gives empty output', () => {
  const out = applyEnvelopeFollower([new Float32Array(0)], [new Float32Array(0)], envelopeFollowerDefaults, 48000)
  assert.equal(out[0].length, 0)
})

test('reads the factory presets', () => {
  const [boost, squash, tight] = ENVELOPE_FOLLOWER_FACTORY_PRESETS.map(parseEnvelopeFollowerPreset)
  assert.deepEqual(boost, {
    name: 'Follow with +6dB boost',
    params: { ...envelopeFollowerDefaults, outputGainDb: 6 },
  })
  assert.equal(squash.name, 'Squash and Follow')
  assert.deepEqual(squash.params.points, [
    { x: 0, y: 0 },
    { x: 695, y: 810 },
    { x: 1000, y: 806 },
  ])
  assert.equal(tight.params.releaseMs, 250)
  assert.equal(tight.params.spline, true)
})

test('rejects a bad preset string', () => {
  assert.throws(() => parseEnvelopeFollowerPreset('Name,3,2,0,0'), /Bad Envelope Follower preset/)
  assert.throws(() => parseEnvelopeFollowerPreset('Name,3,1,0,x,1,500,1,0,0,0.5,300,3,0,6,0,0,24000,0'), /a point/)
})

test('clamp holds graph points to the graph', () => {
  const s = clampEnvelopeFollower({ ...envelopeFollowerDefaults, points: [{ x: -5, y: 2000 }], attackMs: -1 })
  assert.deepEqual(s.points, [{ x: 0, y: 1000 }])
  assert.equal(s.attackMs, 0)
})
