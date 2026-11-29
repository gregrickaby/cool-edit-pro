import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  pitchBenderRate,
  PITCH_BENDER_FACTORY_PRESETS,
  applyPitchBender,
  clampPitchBender,
  parsePitchBenderPreset,
  pitchBenderDefaults,
  type PitchBenderSettings,
} from '../../../src/domain/effects/pitch-bender.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: PitchBenderSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Pitch Bender. Inputs come from the same xorshift32 generator, so only outputs are stored. Each
// output is as long as Cool Edit wrote.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./pitch-bender-cases.json', import.meta.url), 'utf8'),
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
  test(`matches Pitch Bender: ${c.name}`, () => {
    const out = applyPitchBender(c.channelSpecs.map(generate), c.settings)
    assert.deepEqual(
      out.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('the reference cases cover every factory preset', () => {
  for (const text of PITCH_BENDER_FACTORY_PRESETS) {
    const { name, params } = parsePitchBenderPreset(text)
    const c = cases.find((k) => k.name === name)
    assert.ok(c, name)
    assert.deepEqual(c.settings, params)
  }
})

test('a flat graph with the cubic read leaves the audio as it is', () => {
  const flat = {
    ...pitchBenderDefaults,
    points: [
      { x: 0, y: 1000 },
      { x: 2000, y: 1000 },
    ],
  }
  const data = [Float32Array.of(0.5, -0.25, 0.125), Float32Array.of(0.25, 0, -0.5)]
  assert.deepEqual(
    applyPitchBender(data, { ...flat, quality: 0 }).map((c) => Array.from(c)),
    data.map((c) => Array.from(c)),
  )
})

test('an octave up halves the length, and empty audio stays empty', () => {
  const up = {
    ...pitchBenderDefaults,
    points: [
      { x: 0, y: 2000 },
      { x: 2000, y: 2000 },
    ],
    spline: false,
    rangeSemitones: 12,
  }
  assert.equal(applyPitchBender([new Float32Array(100)], up)[0].length, 50)
  assert.equal(applyPitchBender([new Float32Array(0), new Float32Array(0)], up)[1].length, 0)
})

test('holds the settings to the dialog limits', () => {
  const p = clampPitchBender({ ...pitchBenderDefaults, quality: 9, rangeSemitones: 0, bpmRange: 1000, baseBpm: 5 })
  assert.deepEqual([p.quality, p.rangeSemitones, p.bpmRange, p.baseBpm], [5, 1, 800, 12])
  const q = clampPitchBender({ ...pitchBenderDefaults, quality: -1, rangeSemitones: 99, bpmRange: 0 })
  assert.deepEqual([q.quality, q.rangeSemitones, q.bpmRange], [0, 60, 1])
})

test('reads the factory preset strings', () => {
  assert.equal(PITCH_BENDER_FACTORY_PRESETS.length, 5)
  assert.deepEqual(parsePitchBenderPreset('Just Winding Up,3,4,0,0,214,0,420,1000,2000,1000,1,3,24'), {
    name: 'Just Winding Up',
    params: {
      ...pitchBenderDefaults,
      points: [
        { x: 0, y: 0 },
        { x: 214, y: 0 },
        { x: 420, y: 1000 },
        { x: 2000, y: 1000 },
      ],
      spline: true,
      quality: 3,
      rangeSemitones: 24,
    },
  })
})

test('rejects a string that is not a Pitch Bender preset', () => {
  assert.throws(() => parsePitchBenderPreset('Bend,3,2,0,1000,2000'), /Bad Pitch Bender preset/)
  assert.throws(() => parsePitchBenderPreset('Bend,3,2,0,1000,2000,1000,1,2'), /Bad Pitch Bender preset/)
  assert.throws(() => parsePitchBenderPreset('Bend,3,2,0,1000,2000,1000,1,x,2'), /Bad Pitch Bender preset/)
})

test('the rate is 1 at the center, 2 an octave up, and follows the BPM range', () => {
  const semis = { ...pitchBenderDefaults, rangeSemitones: 12 }
  assert.equal(pitchBenderRate(semis, 1000), 1)
  assert.ok(Math.abs(pitchBenderRate(semis, 2000) - 2) < 1e-12)
  const bpm = { ...pitchBenderDefaults, rangeMode: 'bpm' as const, bpmRange: 40, baseBpm: 120 }
  assert.equal(pitchBenderRate(bpm, 0), 80 / 120)
  assert.equal(pitchBenderRate(bpm, 2000), 160 / 120)
  assert.equal(pitchBenderRate({ ...bpm, bpmRange: 115 }, 0), 10 / 120)
})
