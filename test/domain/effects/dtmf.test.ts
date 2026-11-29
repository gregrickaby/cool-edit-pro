import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DTMF_FACTORY_PRESETS,
  clampDtmf,
  dtmfDefaults,
  dtmfFrames,
  generateDtmf,
  parseDtmfPreset,
  type DtmfSettings,
} from '../../../src/domain/effects/dtmf.ts'

interface Case {
  name: string
  sampleRate: number
  channels: 1 | 2
  settings: DtmfSettings
  expectedBase64: string
}

// Reference output of DTMF Signals, divided by 32768. Cool Edit writes the same samples to both channels, so each case stores
// one.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./dtmf-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

// Cool Edit's sine and V8's Math.sin can differ in the last bit. That only shows where the two sines nearly cancel and
// the sum is close to zero: 68 of the 530 753 frames differ, by at most 4.4e-16 (2^-51) on the +-1 scale.
const TOLERANCE = 1e-15

for (const c of cases) {
  test(`matches DTMF Signals: ${c.name}`, () => {
    const out = generateDtmf(c.settings, c.channels, c.sampleRate)
    const expected = floats(c.expectedBase64)
    assert.equal(out.length, c.channels)
    assert.equal(dtmfFrames(c.settings, c.sampleRate), expected.length)
    for (const ch of out) {
      assert.equal(ch.length, expected.length)
      ch.forEach((v, i) => {
        const e = expected[i] ?? Number.NaN
        if (Math.abs(v - e) > TOLERANCE) assert.fail(`frame ${i}: ${v} vs ${e}`)
      })
    }
  })
}

test('the cases are not silent', () => {
  const c = cases.find((k) => k.name === 'dtmf key 1')
  assert.ok(c && floats(c.expectedBase64).some((v) => v !== 0))
})

test('an empty dial string makes one break of silence', () => {
  const out = generateDtmf({ ...dtmfDefaults, dialString: '' }, 2, 48000)
  assert.equal(out[0]?.length, 1920)
  assert.ok(out[0]?.every((v) => v === 0))
})

test('clampDtmf holds the settings to the dialog limits', () => {
  const p = clampDtmf({
    ...dtmfDefaults,
    dialString: 'x'.repeat(300),
    toneSeconds: 0,
    breakSeconds: -1,
    pauseSeconds: 20,
    amplitude: 3,
    lowHz: [-5, 697.9, 60000, 941],
    highHz: [1209, 1336, 1477, 1633],
    twistDb: -200,
  })
  assert.equal(p.dialString.length, 255)
  assert.equal(p.toneSeconds, 0.001)
  assert.equal(p.breakSeconds, 0)
  assert.equal(p.pauseSeconds, 10)
  assert.equal(p.amplitude, 2)
  assert.deepEqual(p.lowHz, [0, 697, 50000, 941])
  assert.equal(p.twistDb, -100)
  assert.equal(clampDtmf({ ...dtmfDefaults, pauseCharacter: '' }).pauseCharacter, ',')
  assert.equal(clampDtmf({ ...dtmfDefaults, pauseCharacter: 'xy' }).pauseCharacter, 'x')
})

test('the factory preset reads, with its escaped comma', () => {
  assert.equal(DTMF_FACTORY_PRESETS.length, 1)
  const { name, params } = parseDtmfPreset(DTMF_FACTORY_PRESETS[0] ?? '')
  assert.equal(name, 'Syntrillium Software')
  const c = cases.find((k) => k.name === 'factory preset: Syntrillium Software')
  assert.deepEqual(params, c?.settings)
})

test('parseDtmfPreset rejects bad strings', () => {
  assert.throws(() => parseDtmfPreset('nope'), /Bad DTMF Signals preset/)
  assert.throws(() => parseDtmfPreset('A,3,0.5,0.08,0.4,0.15,7,1,44,697,770,852,941,1,1,1,1,0'), /signal/)
  assert.throws(() => parseDtmfPreset('A,3,x,0.08,0.4,0.15,0,1,44,697,770,852,941,1,1,1,1,0'), /Bad DTMF/)
})
