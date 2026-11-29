import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SWEEPING_PHASER_FACTORY_PRESETS,
  applySweepingPhaser,
  parseSweepingPhaserPreset,
  sweepingPhaserDefaults,
  type SweepingPhaserSettings,
} from '../../../src/domain/effects/sweeping-phaser.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: SweepingPhaserSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Sweeping Phaser. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./sweeper-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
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
  test(`matches Sweeping Phaser: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applySweepingPhaser(data, c.settings, c.sampleRate)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map((b) => Array.from(floats(b))),
    )
  })
}

test('empty audio and three channels are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  applySweepingPhaser(empty, sweepingPhaserDefaults, 48000)
  assert.equal(empty[0].length, 0)
  const three = [Float32Array.of(0.5), Float32Array.of(0.5), Float32Array.of(0.5)]
  applySweepingPhaser(three, sweepingPhaserDefaults, 48000)
  assert.deepEqual(
    three.map((c) => Array.from(c)),
    [[0.5], [0.5], [0.5]],
  )
})

test('reads all 31 factory presets', () => {
  assert.equal(SWEEPING_PHASER_FACTORY_PRESETS.length, 31)
  for (const p of SWEEPING_PHASER_FACTORY_PRESETS) parseSweepingPhaserPreset(p)
  const { name, params } = parseSweepingPhaserPreset(SWEEPING_PHASER_FACTORY_PRESETS[20])
  assert.equal(name, 'bright stereo flutter')
  assert.deepEqual(params, {
    sweepGainDb: 0,
    resonanceQ: 10,
    centerHz: 8000,
    depth: 7.5,
    rateHz: 25,
    masterGainDb: 0,
    sinusoidal: true,
    sweep: 'linear',
    lowPass: true,
    stepping: false,
    steppingHz: 12,
    stereoPhaseDegrees: 180,
  })
})

test('the sweep bits follow the dialog: linear over log over stepped log', () => {
  assert.equal(parseSweepingPhaserPreset('a,3,0,1,1000,1,1,0,3,12,0').params.sweep, 'linear')
  assert.equal(parseSweepingPhaserPreset('a,3,0,1,1000,1,1,0,5,12,0').params.sweep, 'log')
  assert.equal(parseSweepingPhaserPreset('a,3,0,1,1000,1,1,0,4,12,0').params.sweep, 'steppedLog')
  assert.equal(parseSweepingPhaserPreset('a,3,0,1,1000,1,1,0,0,12,0').params.sweep, 'log')
})

test('rejects bad preset strings', () => {
  assert.throws(() => parseSweepingPhaserPreset('nope'))
  assert.throws(() => parseSweepingPhaserPreset('a,3,0,1,1000,1,1,0,x,12,0'))
  assert.throws(() => parseSweepingPhaserPreset(',3,0,1,1000,1,1,0,9,12,0'))
})
