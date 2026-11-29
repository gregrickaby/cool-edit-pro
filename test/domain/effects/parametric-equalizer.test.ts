import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  PARAMETRIC_EQUALIZER_FACTORY_PRESETS,
  applyParametricEqualizer,
  parametricEqualizerDefaults,
  parametricEqualizerResponseDb,
  parseParametricEqualizerPreset,
  type ParametricEqualizerSettings,
} from '../../../src/domain/effects/parametric-equalizer.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: ParametricEqualizerSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Parametric Equalizer. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./parametric-equalizer-cases.json', import.meta.url), 'utf8'),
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

// Cool Edit keeps each filter's state in extended precision through a block, where this code keeps doubles. Over
// 40000 frames that rounds one tiny sample per channel to the neighboring float32 (under 6e-11 off).
const TOLERANCE: Record<string, number> = { 'longer than one block': 1e-10 }

for (const c of cases) {
  test(`matches Parametric Equalizer: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyParametricEqualizer(data, c.settings, c.sampleRate)
    const expected = c.expectedBase64.map(floats)
    const tolerance = TOLERANCE[c.name]
    if (tolerance === undefined) {
      assert.deepEqual(
        data.map((ch) => Array.from(ch)),
        expected,
      )
      return
    }
    data.forEach((ch, k) => {
      assert.equal(ch.length, expected[k].length)
      ch.forEach((v, i) => assert.ok(Math.abs(v - expected[k][i]) <= tolerance, `channel ${k}, sample ${i}`))
    })
  })
}

test('empty audio stays empty', () => {
  const data = [new Float32Array(0), new Float32Array(0)]
  applyParametricEqualizer(data, parametricEqualizerDefaults, 48000)
  assert.equal(data[0].length, 0)
})

test('the defaults leave the audio alone', () => {
  const data = [Float32Array.of(0.5, -0.25, 0.125)]
  applyParametricEqualizer(data, parametricEqualizerDefaults, 48000)
  assert.deepEqual(Array.from(data[0]), [0.5, -0.25, 0.125])
})

test('does not change the settings it is given', () => {
  const p = structuredClone(parametricEqualizerDefaults)
  p.bands[0] = { enabled: true, frequencyHz: 100, width: 0, gainDb: 6 }
  const before = structuredClone(p)
  applyParametricEqualizer([Float32Array.of(0.5, 0.25)], p, 48000)
  assert.deepEqual(p, before)
})

test('reads the factory preset strings', () => {
  assert.equal(PARAMETRIC_EQUALIZER_FACTORY_PRESETS.length, 18)
  const hum = parseParametricEqualizerPreset(PARAMETRIC_EQUALIZER_FACTORY_PRESETS[0])
  assert.equal(hum.name, 'Hum and Hiss Removal')
  assert.deepEqual(hum.params, {
    constantQ: false,
    lowShelfHz: 500,
    lowShelfDb: 0,
    highShelfHz: 16000,
    highShelfDb: -8,
    bands: [
      { enabled: true, frequencyHz: 60, width: 1, gainDb: -20 },
      { enabled: false, frequencyHz: 10000, width: 1000, gainDb: -27.6 },
      { enabled: false, frequencyHz: 880, width: 220, gainDb: 0 },
      { enabled: false, frequencyHz: 1760, width: 440, gainDb: 0 },
      { enabled: false, frequencyHz: 3520, width: 880, gainDb: 0 },
    ],
    masterGainDb: 0,
  })
  const names = PARAMETRIC_EQUALIZER_FACTORY_PRESETS.map((s) => parseParametricEqualizerPreset(s).name)
  assert.ok(names.includes("Resonating A's"))
  assert.equal(parseParametricEqualizerPreset(PARAMETRIC_EQUALIZER_FACTORY_PRESETS[15]).params.masterGainDb, -65)
})

test('rejects a string that is not a Parametric Equalizer preset', () => {
  assert.throws(() => parseParametricEqualizerPreset('Flat,3,1,40'), /Bad Parametric Equalizer preset/)
  assert.throws(
    () => parseParametricEqualizerPreset('Flat,3,1,40,0,18000,0,0,0,0,0,0,50,200,800,3200,12800,2,2,2,2,2,0,0,0,0,x,0'),
    /Bad Parametric Equalizer preset/,
  )
  assert.throws(
    () => parseParametricEqualizerPreset(',3,1,40,0,18000,0,0,0,0,0,0,50,200,800,3200,12800,2,2,2,2,2,0,0,0,0,0,0'),
    /Bad Parametric Equalizer preset/,
  )
})

const sineGainDb = (p: ParametricEqualizerSettings, hz: number, sr: number) => {
  const n = sr
  const x = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sr))
  const [y] = applyParametricEqualizer([x], p, sr)
  let peak = 0
  for (let i = n / 2; i < n; i++) peak = Math.max(peak, Math.abs(y[i]))
  return 20 * Math.log10(peak)
}

test('the response matches what the filters do to a sine', () => {
  const p: ParametricEqualizerSettings = {
    ...structuredClone(parametricEqualizerDefaults),
    lowShelfHz: 200,
    lowShelfDb: 6,
    highShelfHz: 8000,
    highShelfDb: -9,
    masterGainDb: -2,
  }
  p.bands[2] = { enabled: true, frequencyHz: 1000, width: 2, gainDb: 12 }
  p.bands[3] = { enabled: true, frequencyHz: 3000, width: 500, gainDb: -20 }
  p.constantQ = true
  for (const hz of [50, 300, 1000, 2500, 3000, 6000, 15000]) {
    assert.ok(Math.abs(parametricEqualizerResponseDb(p, hz, 48000) - sineGainDb(p, hz, 48000)) < 0.05, `${hz} Hz`)
  }
})

test('the response of the defaults is the master gain', () => {
  const p = { ...structuredClone(parametricEqualizerDefaults), masterGainDb: 3 }
  for (const hz of [20, 1000, 20000]) assert.ok(Math.abs(parametricEqualizerResponseDb(p, hz, 44100) - 3) < 1e-9)
})

test('a band shows its gain at its center', () => {
  const p = structuredClone(parametricEqualizerDefaults)
  p.bands[0] = { enabled: true, frequencyHz: 440, width: 4, gainDb: -15 }
  assert.ok(Math.abs(parametricEqualizerResponseDb(p, 440, 48000) + 15) < 1e-6)
})
