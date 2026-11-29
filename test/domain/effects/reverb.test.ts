import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { directConvolve } from '../../../src/domain/convolve.ts'
import {
  REVERB_FACTORY_PRESETS,
  applyReverb,
  buildReverbImpulses,
  parseReverbPreset,
  reverbDefaults,
  type ReverbSettings,
} from '../../../src/domain/effects/reverb.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface CaseSettings {
  totalMs: number
  attackMs: number
  perception: number
  dryPercent: number
  wetPercent: number
  hfAbsorptionMs: number
  combine: boolean
  seed: number
}

interface Case {
  name: string
  sampleRate: number
  settings: CaseSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
  impulseChannels: number
  impulseLength: number
  impulseHeadBase64: string
  impulseTailBase64: string
}

// Reference output of Cool Edit's Reverb, with the impulse Cool Edit hands its convolver: its first 3000 and last 1000
// frames. Cool Edit seeds its rand with a timer value, which the reference run fixed to the seed kept with the
// settings.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./reverb-cases.json', import.meta.url), 'utf8'))

const doubles = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

const toSettings = (s: CaseSettings): ReverbSettings => ({
  totalLengthMs: s.totalMs,
  attackTimeMs: s.attackMs,
  hfAbsorptionMs: s.hfAbsorptionMs,
  perception: s.perception,
  dryPercent: s.dryPercent,
  wetPercent: s.wetPercent,
  combine: s.combine,
})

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

/** Direct convolution in float64, cut to the input's length. */

/** The largest difference relative to the reference's peak. */
const relative = (got: ArrayLike<number>, want: ArrayLike<number>) => {
  let w = 0
  let peak = 0
  for (let i = 0; i < want.length; i++) {
    w = Math.max(w, Math.abs(got[i] - want[i]))
    peak = Math.max(peak, Math.abs(want[i]))
  }
  return peak === 0 ? w : w / peak
}

const worst = (got: ArrayLike<number>, want: ArrayLike<number>) => {
  let w = 0
  for (let i = 0; i < want.length; i++) w = Math.max(w, Math.abs(got[i] - want[i]))
  return w
}

// Cool Edit raises each table value to 1, 1.3 and 1.8 in extended precision, which keeps the logarithm wider than a double;
// this code uses float64 Math.log2 and 2 ** x. About 7 % of the taps differ in their last bits, and the absorption
// filter carries that along the tail. Measured against the peak of each stored part: at most 4.5e-15 at the head
// and 1.8e-14 in the faded tail. The random draws and every integer step match exactly.
const IMPULSE_TOLERANCE = 2e-14

// Cool Edit convolves by FFT in float32 blocks, while the test convolves directly in float64 and rounds once.
// Measured: at most 3.6e-7, a few float32 steps.
const OUTPUT_TOLERANCE = 5e-7

for (const c of cases) {
  const { seed } = c.settings
  const settings = toSettings(c.settings)
  const channels = c.channelSpecs.length
  test(`builds Reverb's impulse: ${c.name}`, () => {
    const imp = buildReverbImpulses(settings, c.sampleRate, seed, channels)
    const k = imp.count
    assert.equal(k, c.impulseChannels)
    assert.equal(imp.interleaved.length, c.impulseLength * k)
    const head = doubles(c.impulseHeadBase64)
    const tail = doubles(c.impulseTailBase64)
    const w = Math.max(
      relative(imp.interleaved.subarray(0, head.length), head),
      relative(imp.interleaved.subarray(imp.interleaved.length - tail.length), tail),
    )
    assert.ok(w <= IMPULSE_TOLERANCE, `max relative difference ${w}`)
  })
  test(`matches Reverb: ${c.name}`, async () => {
    const got = await applyReverb(c.channelSpecs.map(generate), settings, c.sampleRate, seed, directConvolve)
    const want = c.expectedBase64.map(floats)
    const w = Math.max(...got.map((ch, k) => worst(ch, want[k])))
    assert.ok(w <= OUTPUT_TOLERANCE, `max difference ${w}`)
  })
}

test('the seed changes the tail', () => {
  const short = { ...reverbDefaults, totalLengthMs: 60 }
  const a = buildReverbImpulses(short, 48000, 1, 1)
  const b = buildReverbImpulses(short, 48000, 2, 1)
  assert.notDeepEqual(Array.from(a.interleaved), Array.from(b.interleaved))
})

test('reads every factory preset', () => {
  assert.equal(REVERB_FACTORY_PRESETS.length, 15)
  for (const text of REVERB_FACTORY_PRESETS) parseReverbPreset(text)
})

test('the defaults are Tight and Close with Combine on', () => {
  const { name, params } = parseReverbPreset(REVERB_FACTORY_PRESETS[12])
  assert.equal(name, 'Tight and Close')
  assert.deepEqual(params, reverbDefaults)
})

test('reads a preset in the field order of the string', () => {
  const { params } = parseReverbPreset('Shower,3,626,18,45,42,179,2000')
  assert.deepEqual(params, {
    totalLengthMs: 626,
    attackTimeMs: 18,
    perception: 45,
    dryPercent: 42,
    wetPercent: 179,
    hfAbsorptionMs: 2000,
    combine: true,
  })
})

test('rejects a bad preset', () => {
  assert.throws(() => parseReverbPreset('Room,3,1,2'), /Bad Reverb preset/)
  assert.throws(() => parseReverbPreset('Room,3,700,10,x,100,35,1812'), /Bad Reverb preset/)
})
