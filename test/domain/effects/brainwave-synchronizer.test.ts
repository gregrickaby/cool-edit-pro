import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyBrainwaveSynchronizer,
  brainwaveSynchronizerEndPhase,
  brainwaveSynchronizerDefaults,
  clampBrainwaveSynchronizer,
  type BrainwaveSynchronizerSettings,
} from '../../../src/domain/effects/brainwave-synchronizer.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: BrainwaveSynchronizerSettings & { startPhase: number }
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
  /** The phase Cool Edit writes back after the run. */
  endPhase: number
}

// Reference output of Brainwave Synchronizer. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./brainwave-synchronizer-cases.json', import.meta.url), 'utf8'),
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
  test(`matches Brainwave Synchronizer: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    const { startPhase, ...settings } = c.settings
    applyBrainwaveSynchronizer(data, settings, c.sampleRate, startPhase)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })

  test(`ends on Brainwave Synchronizer's phase: ${c.name}`, () => {
    const { startPhase, ...settings } = c.settings
    const frames = c.channelSpecs[0].frames
    const end = brainwaveSynchronizerEndPhase(settings, c.sampleRate, c.channelSpecs.length, frames, startPhase)
    // Cool Edit's extended-precision sums land up to a few ulps from V8's on some runs; the output is still exact.
    assert.ok(Math.abs(end - c.endPhase) < 1e-13, `${end} vs ${c.endPhase}`)
  })
}

test('a run of the end phase continues the sine', () => {
  const p = { ...brainwaveSynchronizerDefaults, highFrequencyHz: 5, lowFrequencyHz: 5 }
  const end = brainwaveSynchronizerEndPhase(p, 48000, 2, 4800, 1)
  assert.ok(Math.abs(end - (1 + (2 * Math.PI * 5 * 4800) / 48000)) < 1e-6)
})

test('the reference cases cover changed audio and the spline', () => {
  const byName = new Map(cases.map((c) => [c.name, c.expectedBase64]))
  const sweep = cases.find((c) => c.name === 'sweep')
  assert.ok(sweep)
  assert.notDeepEqual(floats(sweep.expectedBase64[0]), Array.from(generate(sweep.channelSpecs[0])))
  assert.notDeepEqual(byName.get('curve, straight'), byName.get('curve, spline'))
})

test('mono, empty and one-frame audio are left alone', () => {
  const mono = [Float32Array.of(0.5, -0.25)]
  applyBrainwaveSynchronizer(mono, brainwaveSynchronizerDefaults, 48000)
  assert.deepEqual(Array.from(mono[0]), [0.5, -0.25])
  const empty = [new Float32Array(0), new Float32Array(0)]
  applyBrainwaveSynchronizer(empty, brainwaveSynchronizerDefaults, 48000)
  assert.equal(empty[0].length, 0)
  const one = [Float32Array.of(0.5), Float32Array.of(-0.5)]
  applyBrainwaveSynchronizer(one, brainwaveSynchronizerDefaults, 48000)
  assert.deepEqual(
    one.map((c) => Array.from(c)),
    [[0.5], [-0.5]],
  )
})

test('clamps to the dialog limits', () => {
  const p = clampBrainwaveSynchronizer({
    ...brainwaveSynchronizerDefaults,
    points: [
      { x: -5, y: 120 },
      { x: 1200, y: -3 },
    ],
    highFrequencyHz: 0,
    lowFrequencyHz: 45,
    highIntensity: -1,
    lowIntensity: 150,
    highCentering: -130,
    lowCentering: 101,
  })
  assert.deepEqual(p.points, [
    { x: 0, y: 100 },
    { x: 1000, y: 0 },
  ])
  assert.equal(p.highFrequencyHz, 0.01)
  assert.equal(p.lowFrequencyHz, 30)
  assert.equal(p.highIntensity, 0)
  assert.equal(p.lowIntensity, 100)
  assert.equal(p.highCentering, -100)
  assert.equal(p.lowCentering, 100)
  assert.deepEqual(clampBrainwaveSynchronizer(brainwaveSynchronizerDefaults), brainwaveSynchronizerDefaults)
})

test('settings past the dialog limits are clamped, so the output stays finite', () => {
  const data = [new Float32Array(4000).fill(0.5), new Float32Array(4000).fill(-0.5)]
  applyBrainwaveSynchronizer(data, { ...brainwaveSynchronizerDefaults, highIntensity: 1e6, lowIntensity: 1e6 }, 192000)
  assert.ok(data.every((ch) => ch.every(Number.isFinite)))
})
