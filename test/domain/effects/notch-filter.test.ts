import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  NOTCH_FILTER_FACTORY_PRESETS,
  applyNotchFilter,
  notchFilterDefaults,
  parseNotchFilterPreset,
  type NotchFilterSettings,
} from '../../../src/domain/effects/notch-filter.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: NotchFilterSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Notch Filter. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./notch-filter-cases.json', import.meta.url), 'utf8'),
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

for (const c of cases) {
  test(`matches Notch Filter: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyNotchFilter(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('empty audio stays empty', () => {
  const data = [new Float32Array(0), new Float32Array(0)]
  applyNotchFilter(data, notchFilterDefaults, 48000)
  assert.equal(data[0].length, 0)
})

test('with no tones the audio is left alone', () => {
  const p = {
    ...notchFilterDefaults,
    tones: notchFilterDefaults.tones.map((t) => Object.assign({}, t, { enabled: false })),
  }
  const data = [Float32Array.of(0.5, -0.25, 0.125)]
  applyNotchFilter(data, p, 48000)
  assert.deepEqual(Array.from(data[0]), [0.5, -0.25, 0.125])
})

test('reads the factory preset strings', () => {
  assert.equal(NOTCH_FILTER_FACTORY_PRESETS.length, 7)
  const dtmf = parseNotchFilterPreset(NOTCH_FILTER_FACTORY_PRESETS[0])
  assert.equal(dtmf.name, 'DTMF Tones Removal')
  assert.deepEqual(dtmf.params, {
    tones: [60, 180, 300, 420, 540, 660].map((frequencyHz, k) => ({
      enabled: false,
      frequencyHz,
      attenuationDb: [25, 18, 12, 8, 3, 2][k],
    })),
    fixAttenuation: true,
    fixedAttenuationDb: 24,
    dtmfLower: true,
    dtmfLowerAttenuationDb: 30,
    dtmfUpper: true,
    dtmfUpperAttenuationDb: 30,
    width: 'veryNarrow',
  })
  const deEss = parseNotchFilterPreset(NOTCH_FILTER_FACTORY_PRESETS[6]).params
  assert.equal(deEss.width, 'narrow')
  assert.deepEqual(
    deEss.tones.map((t) => t.enabled),
    [true, true, true, true, false, false],
  )
})

test('rejects a string that is not a Notch Filter preset', () => {
  assert.throws(() => parseNotchFilterPreset('Hum,3,0,0,60'), /Bad Notch Filter preset/)
  assert.throws(
    () => parseNotchFilterPreset('Hum,3,0,0,60,180,300,420,540,660,30,30,30,25,18,12,8,3,2,0,1,1,1,1,1,1,4'),
    /Bad Notch Filter preset/,
  )
  assert.throws(
    () => parseNotchFilterPreset('Hum,3,0,0,x,180,300,420,540,660,30,30,30,25,18,12,8,3,2,0,1,1,1,1,1,1,2'),
    /Bad Notch Filter preset/,
  )
})
