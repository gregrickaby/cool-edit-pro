import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DELAY_FACTORY_PRESETS,
  applyDelay,
  delayDefaults,
  parseDelayPreset,
  type DelaySettings,
} from '../../../src/domain/effects/delay.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: DelaySettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Delay. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./delay-cases.json', import.meta.url), 'utf8'))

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
  test(`matches Delay: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyDelay(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('empty audio and three channels are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  assert.equal(applyDelay(empty, delayDefaults, 48000), empty)
  const three = [Float32Array.of(0.5, -0.25), Float32Array.of(0.1, 0.2), Float32Array.of(0.3, 0.4)]
  applyDelay(three, { ...delayDefaults, leftDelayMs: 0, leftInvert: true }, 48000)
  assert.deepEqual(
    three.map((ch) => Array.from(ch)),
    [
      [0.5, -0.25],
      [Math.fround(0.1), Math.fround(0.2)],
      [Math.fround(0.3), Math.fround(0.4)],
    ],
  )
})

test('reads the factory preset strings', () => {
  assert.equal(DELAY_FACTORY_PRESETS.length, 21)
  for (const text of DELAY_FACTORY_PRESETS) parseDelayPreset(text)
  assert.deepEqual(parseDelayPreset('Tunnel,3,26,60,0,23,60,0'), {
    name: 'Tunnel',
    params: {
      leftDelayMs: 26,
      leftMixPercent: 40,
      leftInvert: false,
      rightDelayMs: 23,
      rightMixPercent: 40,
      rightInvert: false,
    },
  })
  assert.equal(parseDelayPreset('Slap Back 2,3,500,50,1,0,85,0').params.leftInvert, true)
})

test('the presets match the reference cases', () => {
  for (const text of DELAY_FACTORY_PRESETS) {
    const { name, params } = parseDelayPreset(text)
    assert.deepEqual(params, cases.find((c) => c.name === name)?.settings)
  }
})

test('rejects a string that is not a Delay preset', () => {
  assert.throws(() => parseDelayPreset('Echo,3,26,60,0,23,60'), /Bad Delay preset/)
  assert.throws(() => parseDelayPreset('Echo,3,26,x,0,23,60,0'), /Bad Delay preset/)
  assert.throws(() => parseDelayPreset(',3,26,60,0,23,60,0'), /Bad Delay preset/)
})
