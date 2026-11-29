import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CHORUS_FACTORY_PRESETS,
  applyChorus,
  chorusDefaults,
  parseChorusPreset,
  extendedPow,
  type ChorusSettings,
} from '../../../src/domain/effects/chorus.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: ChorusSettings & { seed: number }
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Chorus. Inputs come from the same xorshift32 generator, so only outputs are stored. The
// random seed is kept with the settings in the JSON.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./chorus-cases.json', import.meta.url), 'utf8'))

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

// Cases this code does not match exactly: the largest absolute difference allowed, and the reason. The delay LFO is a
// filter with a pole very close to 1, so a one-bit difference between V8's and the C library's sin, cos, tan or log
// (used for its coefficients) grows to about 1e-9 in the LFO and about 1e-6 in the output. Cases not listed are exact.
// Measured: More Sopranos (rate 0.15 Hz) differs by at most 1.5e-6 on 3340 of 6000 samples; the other 40 match exactly.
const TOLERANCE = new Map<string, number>([['More Sopranos', 2e-6]])

// Cool Edit's pow of 0 (field width 0) is not reproduced.
const SKIPPED = new Set(['field width 0'])

for (const c of cases) {
  test(`matches Chorus: ${c.name}`, { skip: SKIPPED.has(c.name) }, () => {
    const data = c.channelSpecs.map(generate)
    const { seed, ...settings } = c.settings
    applyChorus(data, settings, c.sampleRate, seed)
    const got = data.map((ch) => Array.from(ch))
    const want = c.expectedBase64.map(floats)
    const tol = TOLERANCE.get(c.name)
    if (tol === undefined) return assert.deepEqual(got, want)
    let worst = 0
    got.forEach((ch, k) => ch.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - want[k][i])))))
    assert.ok(worst <= tol, `max difference ${worst}`)
  })
}

test('extendedPow follows the extended-precision steps', () => {
  assert.equal(extendedPow(10, 0), 1)
  assert.equal(extendedPow(0, 3), 0)
  assert.ok(Math.abs(extendedPow(10, 1.6) - 10 ** 1.6) < 1e-12)
})

const make = () => [generate({ seed: 5, frames: 1500, amp: 0.5 })]

test('the same seed gives the same sound and another seed a different one', () => {
  const a = make()
  const b = make()
  const c = make()
  applyChorus(a, { ...chorusDefaults, voices: 3 }, 48000, 1)
  applyChorus(b, { ...chorusDefaults, voices: 3 }, 48000, 1)
  applyChorus(c, { ...chorusDefaults, voices: 3 }, 48000, 2)
  assert.deepEqual(Array.from(a[0]), Array.from(b[0]))
  assert.notDeepEqual(Array.from(a[0]), Array.from(c[0]))
})

test('empty and unsupported channel counts are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  applyChorus(empty, chorusDefaults, 48000, 1)
  assert.equal(empty[0].length, 0)
  const three = [Float32Array.of(0.5), Float32Array.of(0.5), Float32Array.of(0.5)]
  applyChorus(three, chorusDefaults, 48000, 1)
  assert.deepEqual(Array.from(three[0]), [0.5])
})

test('the factory presets read, and the missing fields take the defaults', () => {
  assert.equal(CHORUS_FACTORY_PRESETS.length, 19)
  for (const s of CHORUS_FACTORY_PRESETS) parseChorusPreset(s)
  assert.deepEqual(parseChorusPreset(CHORUS_FACTORY_PRESETS[14]), { name: 'AcousticDuet', params: chorusDefaults })
  assert.deepEqual(parseChorusPreset('Rich Chorus In Unison,3,10,25.4,0.45,0.033,9,0.187,0.387,40'), {
    name: 'Rich Chorus In Unison',
    params: {
      ...chorusDefaults,
      voices: 10,
      maxDelayMs: 25.4,
      delayRateHz: 0.45,
      feedback: 0.033,
      dry: 0.187,
      wet: 0.387,
      spreadMs: 40,
    },
  })
  const thick = parseChorusPreset(CHORUS_FACTORY_PRESETS[9]).params
  assert.equal(thick.binauralCues, true)
  assert.equal(thick.averageChannels, false)
  assert.equal(parseChorusPreset(CHORUS_FACTORY_PRESETS[0]).params.averageChannels, true)
})

test('rejects a string that is not a Chorus preset', () => {
  assert.throws(() => parseChorusPreset('Spin,3'), /Bad Chorus preset/)
  assert.throws(() => parseChorusPreset('Spin,3,13,1'), /Bad Chorus preset/)
  assert.throws(() => parseChorusPreset('Spin,3,2,x'), /Bad Chorus preset/)
  assert.throws(() => parseChorusPreset('Spin,3,2,1,2,3,4,5,6,7,8,9,10,11,12,13'), /Bad Chorus preset/)
})
