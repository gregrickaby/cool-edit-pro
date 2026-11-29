import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  QUICKVERB_FACTORY_PRESETS,
  applyQuickverb,
  parseQuickverbPreset,
  quickverbDefaults,
  type QuickverbSettings,
} from '../../../src/domain/effects/quickverb.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: QuickverbSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Quickverb. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./litverb-cases.json', import.meta.url), 'utf8'))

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

/**
 * Cool Edit designs its filters and its decay gain in extended precision, so they differ from V8's in the last bit.
 * The filters round to float32 at each step, so the output then differs by about one float32 step, at most 1.5e-6.
 */
const TOLERANCE = 2e-6

for (const c of cases) {
  test(`matches Quickverb: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyQuickverb(data, c.settings, c.sampleRate)
    c.expectedBase64.map(floats).forEach((want, ch) => {
      assert.equal(data[ch].length, want.length)
      want.forEach((v, i) => {
        if (Math.abs(data[ch][i] - v) > TOLERANCE) assert.fail(`channel ${ch}, sample ${i}: ${data[ch][i]} != ${v}`)
      })
    })
  })
}

test('empty audio is left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  applyQuickverb(empty, quickverbDefaults, 48000)
  assert.equal(empty[0].length, 0)
})

test('the defaults are Smooth Plate', () => {
  const plate = QUICKVERB_FACTORY_PRESETS.map(parseQuickverbPreset).find((p) => p.name === 'Smooth Plate')
  assert.deepEqual(plate?.params, quickverbDefaults)
})

test('reads every factory preset', () => {
  assert.equal(QUICKVERB_FACTORY_PRESETS.length, 9)
  assert.deepEqual(parseQuickverbPreset(QUICKVERB_FACTORY_PRESETS[0]), {
    name: 'Vocal Chamber',
    params: {
      lowCutHz: 200,
      highCutHz: 6300,
      roomSize: 80,
      decayMs: 3000,
      diffusionPercent: 85,
      dryPercent: 72,
      wetPercent: 28,
    },
  })
})

test('rejects a bad preset string', () => {
  assert.throws(() => parseQuickverbPreset('Short,3,1,2'), /Bad QuickVerb preset/)
  assert.throws(() => parseQuickverbPreset('Bad,3,a,6000,48,2800,100,80,25'), /Bad QuickVerb preset/)
  assert.throws(() => parseQuickverbPreset(',3,500,6000,48,2800,100,80,25'), /Bad QuickVerb preset/)
})
