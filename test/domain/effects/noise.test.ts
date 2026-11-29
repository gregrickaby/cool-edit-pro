import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  clampNoise,
  generateNoise,
  noiseDefaults,
  noiseFrames,
  type NoiseSettings,
} from '../../../src/domain/effects/noise.ts'

interface Case {
  name: string
  sampleRate: number
  channels: 1 | 2
  seed: number
  settings: NoiseSettings
  expectedBase64: string[]
}

// Reference output of Cool Edit's Noise, divided by 32768. The reference run fixed the timer to count up from `seed`, so
// srand gets `seed` and the LCG gets `seed + 1`.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./noise-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

for (const c of cases) {
  test(`Noise matches Cool Edit: ${c.name}`, () => {
    const out = generateNoise(c.settings, c.channels, c.sampleRate, { rand: c.seed, lcg: c.seed + 1 })
    assert.equal(out.length, c.channels)
    c.expectedBase64.forEach((b64, ch) => {
      assert.deepEqual(Array.from(out[ch] ?? []), floats(b64))
    })
  })
}

test('the cases are not silent', () => {
  const c = cases[0]
  assert.ok(c && floats(c.expectedBase64[0] ?? '').some((v) => v !== 0))
})

test('the frame count truncates rate times duration', () => {
  assert.equal(noiseFrames(10, 48000), 480000)
  assert.equal(noiseFrames(0.0001, 48000), 4)
  assert.equal(noiseFrames(0, 48000), 0)
})

test('the defaults are the ones Cool Edit loads', () => {
  assert.deepEqual(noiseDefaults, {
    color: 'brown',
    style: 'spatial',
    intensity: 12,
    durationSeconds: 10,
    spatialDelayUs: 500,
  })
})

test('clampNoise holds the intensity at 1 or more and the times at 0 or more', () => {
  const p = clampNoise({ ...noiseDefaults, intensity: 0.2, durationSeconds: -3, spatialDelayUs: -5 })
  assert.equal(p.intensity, 1)
  assert.equal(p.durationSeconds, 0)
  assert.equal(p.spatialDelayUs, 0)
  assert.equal(clampNoise({ ...noiseDefaults, intensity: 5000 }).intensity, 1000)
  assert.deepEqual(clampNoise(noiseDefaults), noiseDefaults)
})

test('pink noise refuses fewer than 4 samples per stage', () => {
  assert.throws(
    () =>
      generateNoise({ ...noiseDefaults, color: 'pink', intensity: 2500, durationSeconds: 0.001 }, 2, 8000, {
        rand: 1,
        lcg: 2,
      }),
    /Bad Noise settings/,
  )
  assert.throws(
    () =>
      generateNoise({ ...noiseDefaults, color: 'pink', intensity: 3000, durationSeconds: 0.001 }, 2, 8000, {
        rand: 1,
        lcg: 2,
      }),
    /Bad Noise settings/,
  )
})
