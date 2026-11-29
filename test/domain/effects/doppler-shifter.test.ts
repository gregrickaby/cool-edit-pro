import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DOPPLER_SHIFTER_FACTORY_PRESETS,
  applyDopplerShifter,
  clampDopplerShifter,
  dopplerShifterDefaults,
  parseDopplerShifterPreset,
  type DopplerShifterSettings,
} from '../../../src/domain/effects/doppler-shifter.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: DopplerShifterSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Doppler Shifter. Inputs come from the same xorshift32 generator, so only outputs are stored. Each
// output holds every frame Cool Edit wrote, so its length is the new selection length.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./doppler-shifter-cases.json', import.meta.url), 'utf8'),
)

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

// Super-Fast Passing Train starts at 120 degrees, where the host's cos gives -0.49999999999999983 and V8's
// Math.cos gives -0.4999999999999998, one ulp apart. That puts samples from 233 on up to 2.3e-10 off; with the
// host's value the case matches exactly. Every other case matches with no tolerance.
const tolerance: Record<string, number> = { 'Super-Fast Passing Train': 3e-10 }

for (const c of cases) {
  test(`matches Doppler Shifter: ${c.name}`, () => {
    const got = applyDopplerShifter(c.channelSpecs.map(generate), c.settings, c.sampleRate)
    const want = c.expectedBase64.map(floats)
    const tol = tolerance[c.name] ?? 0
    assert.equal(got.length, want.length)
    for (let k = 0; k < want.length; k++) {
      assert.equal(got[k].length, want[k].length)
      if (tol === 0) assert.deepEqual(Array.from(got[k]), want[k])
      else for (let i = 0; i < want[k].length; i++) assert.ok(Math.abs(got[k][i] - want[k][i]) <= tol, `${k}:${i}`)
    }
  })
}

test('the defaults match the reference case', () => {
  assert.deepEqual(dopplerShifterDefaults, cases.find((c) => c.name === 'defaults')?.settings)
})

test('the factory presets match the reference cases', () => {
  assert.equal(DOPPLER_SHIFTER_FACTORY_PRESETS.length, 14)
  for (const text of DOPPLER_SHIFTER_FACTORY_PRESETS) {
    const { name, params } = parseDopplerShifterPreset(text)
    assert.deepEqual(params, cases.find((c) => c.name === name)?.settings, name)
  }
})

test('empty audio and three channels are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  assert.equal(applyDopplerShifter(empty, dopplerShifterDefaults, 48000), empty)
  const three = [Float32Array.of(0.5), Float32Array.of(0.1), Float32Array.of(0.3)]
  assert.equal(applyDopplerShifter(three, dopplerShifterDefaults, 48000), three)
})

test('the clamp holds the dialog limits', () => {
  const wild: DopplerShifterSettings = {
    quality: 9.6,
    distanceM: 0,
    velocityMps: 400,
    angleDeg: -5,
    frontM: 20000,
    rightM: -20000,
    circular: true,
    volumeByDistance: false,
    volumeByDirection: true,
  }
  assert.deepEqual(clampDopplerShifter(wild), {
    ...wild,
    quality: 5,
    distanceM: 0.01,
    velocityMps: 355,
    angleDeg: 0,
    frontM: 10000,
    rightM: -10000,
  })
  assert.deepEqual(clampDopplerShifter({ ...wild, quality: -1, distanceM: 1e6, velocityMps: 0, angleDeg: 400 }), {
    ...wild,
    quality: 0,
    distanceM: 100000,
    velocityMps: 0.1,
    angleDeg: 360,
    frontM: 10000,
    rightM: -10000,
  })
  assert.deepEqual(clampDopplerShifter(dopplerShifterDefaults), dopplerShifterDefaults)
})

test('the preset reader rejects bad strings', () => {
  assert.throws(() => parseDopplerShifterPreset('Jet,3,4,4000'), /Bad Doppler Shifter preset/)
  assert.throws(() => parseDopplerShifterPreset(',3,4,4000,345,85,700,0,0,1,1'), /Bad Doppler Shifter preset/)
  assert.throws(() => parseDopplerShifterPreset('Jet,3,4,x,345,85,700,0,0,1,1'), /Bad Doppler Shifter preset/)
})
