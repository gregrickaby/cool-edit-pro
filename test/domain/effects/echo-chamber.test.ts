import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { directConvolve } from '../../../src/domain/convolve.ts'
import {
  ECHO_CHAMBER_FACTORY_PRESETS,
  applyEchoChamber,
  buildEchoChamberImpulses,
  echoChamberDefaults,
  parseEchoChamberPreset,
  type EchoChamberSettings,
} from '../../../src/domain/effects/echo-chamber.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: EchoChamberSettings & { seed: number }
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
  impulseChannels: number
  impulseBase64: string
}

// Reference output of Echo Chamber, with the impulses Cool Edit hands its convolver. Inputs come from the same
// xorshift32 generator. The rand() seed is kept with the settings in the JSON; 1 is Cool Edit's state in a fresh process.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./chamber-cases.json', import.meta.url), 'utf8'))

const bytes = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}
const floats = (b64: string) => Array.from(new Float32Array(bytes(b64)))
const doubles = (b64: string) => Array.from(new Float64Array(bytes(b64)))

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

/** Direct convolution in float64, cut to the input's length. */

const worst = (got: ArrayLike<number>, want: ArrayLike<number>) => {
  let w = 0
  for (let i = 0; i < want.length; i++) w = Math.max(w, Math.abs(got[i] - want[i]))
  return w
}

// The impulse is summed from thousands of reflections, each with a log, a 10 ** x, a tan and a square root that the
// Cool Edit takes from extended-precision math and V8 from its own library. They differ in the last bit, so taps
// differ by a unit or two in the last place of float64. Measured: at most 4.4e-16, and 5 of the 25 cases are exact.
// The stored impulse is the length Cool Edit passes; this code keeps all frames the convolver reads, so only that part
// is compared.
const IMPULSE_TOLERANCE = 5e-16

// Cool Edit convolves by FFT in float32 blocks, while the test convolves directly in float64 and rounds once.
// Measured: at most 4.8e-7, a few float32 steps at levels near 1.
const OUTPUT_TOLERANCE = 5e-7

for (const c of cases) {
  const { seed, ...settings } = c.settings
  const frames = c.channelSpecs[0].frames
  test(`builds Echo Chamber's impulse: ${c.name}`, () => {
    const imp = buildEchoChamberImpulses(settings, c.sampleRate, seed, c.channelSpecs.length, frames)
    const want = doubles(c.impulseBase64)
    assert.equal(imp.count, c.impulseChannels)
    assert.equal(imp.interleaved.length, want.length * imp.count)
    const w = worst(imp.interleaved, want)
    assert.ok(w <= IMPULSE_TOLERANCE, `max difference ${w}`)
  })
  test(`matches Echo Chamber: ${c.name}`, async () => {
    const got = await applyEchoChamber(c.channelSpecs.map(generate), settings, c.sampleRate, seed, directConvolve)
    const want = c.expectedBase64.map(floats)
    const w = Math.max(...got.map((ch, k) => worst(ch, want[k])))
    assert.ok(w <= OUTPUT_TOLERANCE, `max difference ${w}`)
  })
}

test('the seed changes the jitter', () => {
  const a = buildEchoChamberImpulses(echoChamberDefaults, 48000, 1, 1, 500)
  const b = buildEchoChamberImpulses(echoChamberDefaults, 48000, 2, 1, 500)
  assert.notDeepEqual(Array.from(a.interleaved), Array.from(b.interleaved))
})

test('a short selection cuts the impulse to frames times impulses', () => {
  const imp = buildEchoChamberImpulses(echoChamberDefaults, 48000, 1, 2, 100)
  assert.equal(imp.count, 4)
  assert.equal(imp.interleaved.length, 1600)
})

test('reads every factory preset', () => {
  assert.equal(ECHO_CHAMBER_FACTORY_PRESETS.length, 8)
  for (const text of ECHO_CHAMBER_FACTORY_PRESETS) parseEchoChamberPreset(text)
})

test('the last factory preset is the defaults', () => {
  const { name, params } = parseEchoChamberPreset(ECHO_CHAMBER_FACTORY_PRESETS[7])
  assert.equal(name, 'Ambient Metal Room')
  assert.deepEqual(params, { ...echoChamberDefaults, intensity: 0.3 })
})

test('a preset without the damping frequency gets 7000 Hz', () => {
  const { name, params } = parseEchoChamberPreset(ECHO_CHAMBER_FACTORY_PRESETS[6])
  assert.equal(name, 'Wooden Coffin')
  assert.equal(params.dampingFrequencyHz, 7000)
  assert.deepEqual(params.sourceRightFt, [3, 1, 1])
  assert.deepEqual(params.damping, { left: 0.3, right: 0.4, front: 0.3, back: 0.2, ceiling: 0.5, floor: 0.2 })
})

test('rejects a bad preset', () => {
  assert.throws(() => parseEchoChamberPreset('Room,3,1,2'), /not a Cool Edit preset/)
  assert.throws(() => parseEchoChamberPreset(ECHO_CHAMBER_FACTORY_PRESETS[0].replace('55000', 'x')), /every field/)
})
