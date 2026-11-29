import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BAND_SPLITTER_FACTORY_PRESETS,
  bandSplitterDefaults,
  clampBandSplitter,
  parseBandSplitterPreset,
  splitBands,
  type BandSplitterSettings,
} from '../../../src/domain/effects/band-splitter.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: BandSplitterSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[][]
}

// Reference output of Frequency Band Splitter, one list per band. Inputs come from the same xorshift32 generator, so only outputs
// are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./band-splitter-cases.json', import.meta.url), 'utf8'),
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
  test(`matches Frequency Band Splitter: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    const got = splitBands(data, c.settings, c.sampleRate)
    assert.equal(got.length, c.expectedBase64.length)
    got.forEach((band, b) => {
      band.forEach((ch, i) => assert.deepEqual(Array.from(ch), floats(c.expectedBase64[b][i]), `band ${b} ch ${i}`))
    })
  })
}

test('leaves the input alone', () => {
  const x = Float32Array.from([0.5, -0.25, 0.125])
  splitBands([x], bandSplitterDefaults, 48000)
  assert.deepEqual(Array.from(x), [0.5, -0.25, 0.125])
})

test('the bands sum back to the input', () => {
  const x = generate({ seed: 99, frames: 400, amp: 0.5 })
  const bands = splitBands([x], { ...bandSplitterDefaults, bands: 5 }, 48000)
  for (let i = 0; i < x.length; i++) {
    const sum = bands.reduce((s, b) => s + b[0][i], 0)
    assert.ok(Math.abs(sum - x[i]) < 1e-6)
  }
})

test('clamps the settings', () => {
  const p = clampBandSplitter({ bands: 12, maxFirSize: -5, crossoversHz: [-10, 30000, Number.NaN] }, 44100)
  assert.equal(p.bands, 8)
  assert.equal(p.maxFirSize, 2)
  assert.deepEqual(p.crossoversHz.slice(0, 4), [0, 22050, 0, 8000])
  assert.equal(clampBandSplitter({ ...bandSplitterDefaults, bands: 1 }, 48000).bands, 2)
})

test('reads the factory presets', () => {
  const presets = BAND_SPLITTER_FACTORY_PRESETS.map(parseBandSplitterPreset)
  assert.deepEqual(
    presets.map((p) => p.name),
    ['3-Band - Pop/Rock 1', '4-Band - Pop/Rock 2', '4-Band - Sub/Mid Control', '5-Band - Broadcast '],
  )
  assert.deepEqual(presets[3].settings, {
    bands: 5,
    maxFirSize: 320,
    crossoversHz: [40, 120, 3200, 7500, 9000, 10000, 11000],
  })
})

test('rejects a bad preset string', () => {
  assert.throws(() => parseBandSplitterPreset('x,3,3'), /Bad Frequency Band Splitter preset/)
  assert.throws(() => parseBandSplitterPreset('x,3,3,320,200,a,1,1,1,1,1,1'), /Bad Frequency Band Splitter preset/)
})
