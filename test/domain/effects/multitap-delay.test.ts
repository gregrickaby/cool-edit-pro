import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  MULTITAP_DELAY_FACTORY_PRESETS,
  applyMultitapDelay,
  multitapDelayDefaults,
  parseMultitapDelayPreset,
  type MultitapDelaySettings,
} from '../../../src/domain/effects/multitap-delay.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: MultitapDelaySettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Multitap Delay. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./multitap-cases.json', import.meta.url), 'utf8'))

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
  test(`matches Multitap Delay: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyMultitapDelay(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('the reference cases cover every factory preset', () => {
  const names = new Set(cases.map((c) => c.name))
  for (const text of MULTITAP_DELAY_FACTORY_PRESETS) assert.ok(names.has(parseMultitapDelayPreset(text).name))
})

test('empty audio is left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  applyMultitapDelay(empty, multitapDelayDefaults, 48000)
  assert.equal(empty[0].length, 0)
})

test('a negative offset past the buffer leaves the audio alone, as Cool Edit fails to allocate it', () => {
  const data = [Float32Array.of(0.5, -0.25)]
  const tap = { ...multitapDelayDefaults.taps[0], offsetMs: -1 }
  applyMultitapDelay(data, { ...multitapDelayDefaults, taps: [tap] }, 48000)
  assert.deepEqual(Array.from(data[0]), [0.5, -0.25])
})

test('the defaults are Separate Bass/Treble Echo', () => {
  const p = parseMultitapDelayPreset(MULTITAP_DELAY_FACTORY_PRESETS[4])
  assert.equal(p.name, 'Separate Bass/Treble Echo')
  assert.deepEqual(p.params, multitapDelayDefaults)
})

test('preset strings read the old channel flags', () => {
  const p = parseMultitapDelayPreset(MULTITAP_DELAY_FACTORY_PRESETS[0]).params
  assert.equal(p.taps.length, 1)
  assert.deepEqual(p.taps[0], {
    offsetMs: 214.3,
    delayMs: 214.3,
    feedback: 0.3851,
    allpass: false,
    channels: 'stereo',
    lowCutHz: 20,
    lowCutBoostDb: 0,
    highCutHz: 500,
    highCutBoostDb: 0,
  })
  const gym = parseMultitapDelayPreset(MULTITAP_DELAY_FACTORY_PRESETS[8]).params
  assert.deepEqual(
    gym.taps.map((t) => [t.channels, t.allpass]),
    [
      ['left', true],
      ['left', true],
      ['left', true],
      ['left', true],
    ],
  )
})

test('bad preset strings throw', () => {
  assert.throws(() => parseMultitapDelayPreset('Nope,3,1'), /Bad Multitap Delay preset/)
  assert.throws(() => parseMultitapDelayPreset('Nope,3,11,1,1' + ',0'.repeat(80)), /Bad Multitap Delay preset/)
  assert.throws(() => parseMultitapDelayPreset('Nope,3,1,1,x' + ',0'.repeat(80)), /Bad Multitap Delay preset/)
})
