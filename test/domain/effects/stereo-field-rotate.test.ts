import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STEREO_FIELD_ROTATE_FACTORY_PRESETS,
  applyStereoFieldRotate,
  parseStereoFieldRotatePreset,
  stereoFieldRotateDefaults,
  type StereoFieldRotateSettings,
} from '../../../src/domain/effects/stereo-field-rotate.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: StereoFieldRotateSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Stereo Field Rotate. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./rotate-cases.json', import.meta.url), 'utf8'))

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
  test(`matches Stereo Field Rotate: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyStereoFieldRotate(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('mono and empty audio are left alone', () => {
  const mono = [Float32Array.of(0.5, -0.25)]
  applyStereoFieldRotate(mono, STEREO_ROTATE_LEFT, 48000)
  assert.deepEqual(Array.from(mono[0]), [0.5, -0.25])
  const empty = [new Float32Array(0), new Float32Array(0)]
  applyStereoFieldRotate(empty, STEREO_ROTATE_LEFT, 48000)
  assert.equal(empty[0].length, 0)
})

test('the defaults leave the stereo field where it is', () => {
  const data = [Float32Array.of(0.5, 0.25), Float32Array.of(-0.25, 0.125)]
  applyStereoFieldRotate(data, stereoFieldRotateDefaults, 48000)
  assert.deepEqual(
    data.map((c) => Array.from(c)),
    [
      [0.5, 0.25],
      [-0.25, 0.125],
    ],
  )
})

const STEREO_ROTATE_LEFT = parseStereoFieldRotatePreset(STEREO_FIELD_ROTATE_FACTORY_PRESETS[0]).params

test('reads the factory preset strings', () => {
  assert.equal(STEREO_FIELD_ROTATE_FACTORY_PRESETS.length, 5)
  assert.deepEqual(parseStereoFieldRotatePreset('Pan Left to Right,3,2,0,7200,1000,0,0,0,3334,0,1,1,1,0,45,3'), {
    name: 'Pan Left to Right',
    params: {
      points: [
        { x: 0, y: 7200 },
        { x: 1000, y: 0 },
      ],
      spline: false,
      invert: false,
      rangeDegrees: 45,
      loop: false,
      duration: 1,
      durationUnit: 'cycles',
    },
  })
  const slow = parseStereoFieldRotatePreset(STEREO_FIELD_ROTATE_FACTORY_PRESETS[4]).params
  assert.equal(slow.points.length, 6)
  assert.equal(slow.spline, true)
  assert.equal(slow.durationUnit, 'hz')
})

test('rejects a string that is not a Stereo Field Rotate preset', () => {
  assert.throws(() => parseStereoFieldRotatePreset('Spin,3,2,0,7200,1000'), /Bad Stereo Field Rotate preset/)
  assert.throws(
    () => parseStereoFieldRotatePreset('Spin,3,2,0,7200,1000,0,0,0,3334,0,1,1,1,0,30,3'),
    /Bad Stereo Field Rotate preset/,
  )
  assert.throws(
    () => parseStereoFieldRotatePreset('Spin,3,2,0,7200,1000,0,0,0,3334,0,1,1,1,0,45,7'),
    /Bad Stereo Field Rotate preset/,
  )
})
