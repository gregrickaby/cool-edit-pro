import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyTones,
  clampTones,
  parseTonesPreset,
  tonesDefaults,
  tonesFrameCount,
  TONES_FACTORY_PRESETS,
  type TonesSettings,
} from '../../../src/domain/effects/tones.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: TonesSettings
  returned: number
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Tones. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./tones-cases.json', import.meta.url), 'utf8'))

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
  test(`matches Tones: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    assert.equal(applyTones(data, c.settings, c.sampleRate), c.returned)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('the preset reader gives the settings the reference cases ran', () => {
  for (const text of TONES_FACTORY_PRESETS) {
    const { name, params } = parseTonesPreset(text)
    const ref = cases.find((c) => c.name === `preset ${name}`)
    assert.ok(ref, name)
    assert.deepEqual({ ...params, durationSeconds: ref.settings.durationSeconds }, ref.settings)
  }
})

test('presets keep the duration, start phase, DC offset, log sweep and characteristic', () => {
  const current = { ...tonesDefaults, durationSeconds: 3, startPhaseDeg: 45, dcOffsetPercent: 5, logSweep: true }
  const { params } = parseTonesPreset(TONES_FACTORY_PRESETS[1], current)
  assert.equal(params.durationSeconds, 3)
  assert.equal(params.startPhaseDeg, 45)
  assert.equal(params.dcOffsetPercent, 5)
  assert.equal(params.logSweep, true)
  assert.equal(params.volumeLeftDb, -3.3000000000000003)
})

test('the preset reader rejects other strings', () => {
  assert.throws(() => parseTonesPreset('Bad,3,1,2'))
  assert.throws(() => parseTonesPreset('Bad,2,' + '0,'.repeat(33) + '0'))
})

test('a zero duration writes nothing', () => {
  const data = [new Float32Array([0.5, 0.5])]
  assert.equal(applyTones(data, { ...tonesDefaults, durationSeconds: 0 }, 48000), 0)
  assert.deepEqual(Array.from(data[0]), [0.5, 0.5])
})

test('frame count truncates rate times duration', () => {
  assert.equal(tonesFrameCount({ ...tonesDefaults, durationSeconds: 0.05 }, 44100), 2205)
})

test('clamp holds the dialog limits', () => {
  const s = clampTones({
    ...tonesDefaults,
    volumeLeftDb: -200,
    volumeRightDb: 6,
    phaseDifferenceDeg: 400,
    durationSeconds: -1,
    amplitudes: [2, -1, 0.5, 0, 0],
  })
  assert.equal(s.volumeLeftDb, -80)
  assert.equal(s.volumeRightDb, 0)
  assert.equal(s.phaseDifferenceDeg, 360)
  assert.equal(s.durationSeconds, 0)
  assert.deepEqual(s.amplitudes, [1, 0, 0.5, 0, 0])
})
