import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { directConvolve } from '../../../src/domain/convolve.ts'
import {
  FULL_REVERB_FACTORY_PRESETS,
  applyFullReverb,
  buildFullReverbImpulses,
  colorationDb,
  fullReverbRoom,
  fullReverbDefaults,
  parseFullReverbPreset,
  type FullReverbSettings,
} from '../../../src/domain/effects/full-reverb.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface CaseSettings {
  totalMs: number
  attackMs: number
  diffusion: number
  dryPercent: number
  wetPercent: number
  perception: number
  lowHz: number
  midHz: number
  highHz: number
  lowDb: number
  midDb: number
  highDb: number
  midQ: number
  earlyPercent: number
  roomSizeM3: number
  dimension: number
  leftRightPercent: number
  includeDirect: number
  colorationMs: number
  highPassHz: number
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
  impulseBase64: string
}

// Reference output of Full Reverb, with the impulse Cool Edit hands its convolver, cut to its first 3000 frames
// (all a 3000-frame input can reach). Cool Edit seeds its generator with a timer value, which the reference run fixed to
// the seed kept with the settings.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./fullverb-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

const toSettings = (s: CaseSettings): FullReverbSettings => ({
  totalLengthMs: s.totalMs,
  attackTimeMs: s.attackMs,
  // The cases name the settings by their place in Cool Edit's block, where the dialog's Diffusion is the second.
  diffusion: s.perception,
  perception: s.diffusion,
  roomSizeM3: s.roomSizeM3,
  dimension: s.dimension,
  leftRightPercent: s.leftRightPercent,
  highPassHz: s.highPassHz,
  lowShelfHz: s.lowHz,
  lowShelfDb: s.lowDb,
  midBandHz: s.midHz,
  midBandDb: s.midDb,
  midBandQ: s.midQ,
  highShelfHz: s.highHz,
  highShelfDb: s.highDb,
  colorationMs: s.colorationMs,
  dryPercent: s.dryPercent,
  earlyPercent: s.earlyPercent,
  wetPercent: s.wetPercent,
  includeDirect: s.includeDirect !== 0,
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

const worst = (got: ArrayLike<number>, want: ArrayLike<number>) => {
  let w = 0
  for (let i = 0; i < want.length; i++) w = Math.max(w, Math.abs(got[i] - want[i]))
  return w
}

// Cool Edit keeps its EQ, high-pass and tail sums in extended precision and rounds each tap to float32; this code
// works in float64. A tap can land one float32 step away. Measured: at most 3e-8 (Gymnasium), and flat EQ is exact.
const IMPULSE_TOLERANCE = 5e-8

// Cool Edit convolves by FFT in float32 blocks, while the test convolves directly in float64 and rounds once.
// Measured: at most 2.4e-7, a few float32 steps at levels near 2.
const OUTPUT_TOLERANCE = 5e-7

for (const c of cases) {
  const { seed } = c.settings
  const settings = toSettings(c.settings)
  const channels = c.channelSpecs.length
  test(`builds Full Reverb's impulse: ${c.name}`, () => {
    const imp = buildFullReverbImpulses(settings, c.sampleRate, seed, channels)
    const want = floats(c.impulseBase64)
    assert.equal(imp.count, c.impulseChannels)
    assert.equal(imp.interleaved.length, c.impulseLength * imp.count)
    const w = worst(imp.interleaved, want)
    assert.ok(w <= IMPULSE_TOLERANCE, `max difference ${w}`)
  })
  test(`matches Full Reverb: ${c.name}`, async () => {
    const got = await applyFullReverb(c.channelSpecs.map(generate), settings, c.sampleRate, seed, directConvolve)
    const want = c.expectedBase64.map(floats)
    const w = Math.max(...got.map((ch, k) => worst(ch, want[k])))
    assert.ok(w <= OUTPUT_TOLERANCE, `max difference ${w}`)
  })
}

const short = { ...fullReverbDefaults, totalLengthMs: 300, roomSizeM3: 100 }

test('the seed changes the tail', () => {
  const a = buildFullReverbImpulses(short, 48000, 1, 1)
  const b = buildFullReverbImpulses(short, 48000, 2, 1)
  assert.notDeepEqual(Array.from(a.interleaved), Array.from(b.interleaved))
})

test('a coloration time of 0 still builds', () => {
  const imp = buildFullReverbImpulses({ ...short, colorationMs: 0 }, 48000, 1, 1)
  assert.ok(imp.interleaved.every(Number.isFinite))
})

test('reads every factory preset', () => {
  assert.equal(FULL_REVERB_FACTORY_PRESETS.length, 27)
  for (const text of FULL_REVERB_FACTORY_PRESETS) parseFullReverbPreset(text)
})

test('the defaults are Medium Concert Hall (open)', () => {
  const { name, params } = parseFullReverbPreset(FULL_REVERB_FACTORY_PRESETS[19])
  assert.equal(name, 'Medium Concert Hall (open)')
  assert.deepEqual(params, fullReverbDefaults)
})

test('a preset keeps the trailing space out of its name and reads Include Direct', () => {
  assert.equal(parseFullReverbPreset(FULL_REVERB_FACTORY_PRESETS[26]).name, 'FurnishedLivingRoom')
  const { name, params } = parseFullReverbPreset(FULL_REVERB_FACTORY_PRESETS[14])
  assert.equal(name, 'Martian Echo')
  assert.equal(params.includeDirect, false)
  assert.equal(params.colorationMs, 230)
  assert.equal(params.highPassHz, 20)
})

test('rejects a bad preset', () => {
  assert.throws(() => parseFullReverbPreset('Room,3,1,2'), /not a Cool Edit preset/)
  assert.throws(() => parseFullReverbPreset(FULL_REVERB_FACTORY_PRESETS[0].replace('2509', 'x')), /every field/)
})

test('the room is the volume split by the height rule and the width over depth', () => {
  const r = fullReverbRoom(52351, 0.815)
  assert.ok(
    Math.abs(r.width - 41.855) < 1e-3 && Math.abs(r.depth - 51.356) < 1e-3 && Math.abs(r.height - 24.355) < 1e-3,
  )
  assert.ok(Math.abs((r.width * r.depth * r.height) / 52351 - 1) < 1e-12)
  assert.equal(fullReverbRoom(1000, 0).width, fullReverbRoom(1000, 0.001).width)
})

test('the coloration response is flat at 0 dB gains and reaches the shelves at the ends', () => {
  const flat = { ...fullReverbDefaults, lowShelfDb: 0, midBandDb: 0, highShelfDb: 0 }
  for (const hz of [20, 1000, 20000]) assert.ok(Math.abs(colorationDb(flat, 48000, hz)) < 1e-9)
  const high = { ...flat, highShelfDb: -12 }
  assert.ok(Math.abs(colorationDb(high, 48000, 23900) + 12) < 0.5)
  assert.ok(Math.abs(colorationDb(high, 48000, 50)) < 0.1)
  const mid = { ...flat, midBandDb: 6 }
  assert.ok(Math.abs(colorationDb(mid, 48000, mid.midBandHz) - 6) < 0.1)
})
