import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FLANGER_FACTORY_PRESETS,
  applyFlanger,
  flangerDefaults,
  parseFlangerPreset,
  type FlangerSettings,
} from '../../../src/domain/effects/flanger.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: FlangerSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Flanger. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./flange-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

/** xorshift32 noise in 1/32768 steps. Every value is exact in float32. */
function generate(s: ChannelSpec): Float32Array {
  const out = new Float32Array(s.frames)
  let x = s.seed >>> 0
  for (let i = 0; i < s.frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    out[i] = (((x >>> 16) - 32768) / 32768) * s.amp
  }
  return out
}

for (const c of cases) {
  test(`matches Flanger: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyFlanger(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('a single sample, empty audio and three channels are left alone', () => {
  const one = [Float32Array.of(0.5), Float32Array.of(-0.25)]
  applyFlanger(one, flangerDefaults, 48000)
  assert.deepEqual(
    one.map((ch) => Array.from(ch)),
    [[0.5], [-0.25]],
  )
  const empty = [new Float32Array(0)]
  assert.equal(applyFlanger(empty, flangerDefaults, 48000), empty)
  const three = [Float32Array.of(0.5, -0.25), Float32Array.of(0.5, 0.25), Float32Array.of(0.125, 0.75)]
  applyFlanger(three, flangerDefaults, 48000)
  assert.deepEqual(
    three.map((ch) => Array.from(ch)),
    [
      [0.5, -0.25],
      [0.5, 0.25],
      [0.125, 0.75],
    ],
  )
})

test('the defaults are the HeavyFingers preset', () => {
  assert.deepEqual(parseFlangerPreset('HeavyFingers,3,0,0.00416,28,0.232,0.4,0,0,0,0.6').params, flangerDefaults)
})

test('reads the factory preset strings', () => {
  assert.equal(FLANGER_FACTORY_PRESETS.length, 20)
  assert.deepEqual(parseFlangerPreset('Wow,3,0,.00416,28,1.5,.49,0,1,0'), {
    name: 'Wow',
    params: {
      initialDelaySeconds: 0,
      finalDelaySeconds: 0.00416,
      stereoPhaseDegrees: 28,
      rateHz: 1.5,
      mixFraction: 0.49,
      feedbackFraction: 0.6,
      inverted: false,
      specialEfx: false,
      sinusoidal: true,
    },
  })
  const seeSaw = parseFlangerPreset('See-Saw,3,0.00138,0.00579,18,0.5,0.65,0,1,1,0.704').params
  assert.equal(seeSaw.sinusoidal, false)
  assert.equal(seeSaw.feedbackFraction, 0.704)
})

test('the presets match the reference cases', () => {
  for (const text of FLANGER_FACTORY_PRESETS) {
    const { name, params } = parseFlangerPreset(text)
    assert.deepEqual(params, cases.find((c) => c.name === name)?.settings)
  }
})

test('rejects a string that is not a Flanger preset', () => {
  assert.throws(() => parseFlangerPreset('Wow,3,0,.00416,28,1.5,.49,0,1'), /Bad Flanger preset/)
  assert.throws(() => parseFlangerPreset('Wow,3,0,.00416,28,1.5,.49,0,1,0,0.5,1'), /Bad Flanger preset/)
  assert.throws(() => parseFlangerPreset('Wow,3,0,x,28,1.5,.49,0,1,0'), /Bad Flanger preset/)
  assert.throws(() => parseFlangerPreset(',3,0,.00416,28,1.5,.49,0,1,0'), /Bad Flanger preset/)
})

test('the longest delays stay finite at every rate, from the first frame', () => {
  const longest = [
    { rate: 48000, initialDelaySeconds: 0.15, finalDelaySeconds: 0.15, sinusoidal: true, stereoPhaseDegrees: 0 },
    { rate: 48000, initialDelaySeconds: 0, finalDelaySeconds: 0.15, sinusoidal: true, stereoPhaseDegrees: 180 },
    { rate: 48000, initialDelaySeconds: 0, finalDelaySeconds: 0.15, sinusoidal: false, stereoPhaseDegrees: 180 },
    { rate: 96000, initialDelaySeconds: 0.2, finalDelaySeconds: 0.2, sinusoidal: false, stereoPhaseDegrees: 90 },
  ]
  for (const { rate, ...over } of longest) {
    const data = [0, 1].map(() => Float32Array.from({ length: 20000 }, (_, i) => 0.5 * Math.sin(i * 0.05)))
    applyFlanger(data, { ...flangerDefaults, ...over, feedbackFraction: 0.8 }, rate)
    for (const c of data) assert.ok(c.every(Number.isFinite), `${JSON.stringify(over)} at ${rate}`)
  }
})
