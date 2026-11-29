import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  HARD_LIMITING_FACTORY_PRESETS,
  applyHardLimiting,
  hardLimitingDefaults,
  parseHardLimitingPreset,
  type HardLimitingSettings,
} from '../../../src/domain/effects/hard-limiting.ts'

interface ChannelSpec {
  seed: number
  frames: number
  quiet: number
  loud: number
  burstStart: number
  burstEnd: number
}

interface Case {
  name: string
  sampleRate: number
  settings: HardLimitingSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Hard Limiting on 16-bit-scale float samples. Inputs come from the same xorshift32 generator, so
// only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./hardlimit-cases.json', import.meta.url), 'utf8'),
)

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

/** xorshift32 noise in 1/32768 steps, louder inside the burst. Every value is exact in float32. */
function generate(s: ChannelSpec): Float32Array {
  const out = new Float32Array(s.frames)
  let x = s.seed >>> 0
  for (let i = 0; i < s.frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    const amp = i >= s.burstStart && i < s.burstEnd ? s.loud : s.quiet
    out[i] = (((x >>> 16) - 32768) / 32768) * amp
  }
  return out
}

for (const c of cases) {
  test(`matches Hard Limiting: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyHardLimiting(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('the defaults are the Default Setting preset', () => {
  assert.deepEqual(hardLimitingDefaults, {
    limitDb: -0.1,
    boostDb: 6,
    lookAheadMs: 7,
    releaseMs: 100,
    linkChannels: true,
  })
})

test('empty audio is left alone', () => {
  const data = [new Float32Array(0)]
  applyHardLimiting(data, hardLimitingDefaults, 48000)
  assert.equal(data[0].length, 0)
})

test('reads the factory preset strings', () => {
  assert.equal(HARD_LIMITING_FACTORY_PRESETS.length, 3)
  assert.deepEqual(parseHardLimitingPreset('Loud & Tight,15,-0.3,8,8,40,1'), {
    name: 'Loud & Tight',
    params: { limitDb: -0.3, boostDb: 8, lookAheadMs: 8, releaseMs: 40, linkChannels: true },
  })
  assert.deepEqual(parseHardLimitingPreset('Default Setting,15,-0.1,6,7,100,1').params, hardLimitingDefaults)
})

test('rejects a string that is not a Hard Limiting preset', () => {
  assert.throws(() => parseHardLimitingPreset('Loud,15,-0.3,8,8'), /Bad Hard Limiting preset/)
  assert.throws(() => parseHardLimitingPreset('Loud,15,x,8,8,40,1'), /Bad Hard Limiting preset/)
})
