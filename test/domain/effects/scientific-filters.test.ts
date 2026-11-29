import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SCIENTIFIC_FILTERS_FACTORY_PRESETS,
  applyScientificFilters,
  designScientificFilter,
  parseScientificFiltersPreset,
  scientificFilterResponse,
  scientificFiltersDefaults,
  type ScientificFiltersSettings,
} from '../../../src/domain/effects/scientific-filters.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: ScientificFiltersSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Scientific Filters. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./scientific-filters-cases.json', import.meta.url), 'utf8'),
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

// Cool Edit runs each filter step in extended precision, so its products and sums aren't rounded to double per
// operation. These cases first differ hundreds of samples in, by one float32 step or less, and the gap stays that size:
// precision, not a logic gap.
const tolerances: Record<string, number> = {
  'Leave the Bass (10Hz to 400 Hz)': 2e-8,
  'Notch around 1kHz by 6dB': 1e-8,
  'Strictly 1kHz': 1e-8,
  'chebyshev2 bandPass, order 4': 1e-11,
  'chebyshev2 bandPass, transition bandwidth': 1e-13,
  'butterworth bandStop, order 50': 2e-13,
  'chebyshev2 bandStop, order 40': 1e-10,
}

for (const c of cases) {
  test(`matches Scientific Filters: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyScientificFilters(data, c.settings, c.sampleRate)
    const expected = c.expectedBase64.map(floats)
    const tolerance = tolerances[c.name]
    if (tolerance === undefined) {
      assert.deepEqual(
        data.map((ch) => Array.from(ch)),
        expected,
      )
      return
    }
    data.forEach((ch, k) =>
      ch.forEach((v, i) => assert.ok(Math.abs(v - expected[k][i]) <= tolerance, `${c.name} ch ${k} @ ${i}`)),
    )
  })
}

test('empty audio stays empty', () => {
  const data = [new Float32Array(0), new Float32Array(0)]
  applyScientificFilters(data, scientificFiltersDefaults, 48000)
  assert.equal(data[0].length, 0)
})

test('the design caps the order and reports the ripple it reached', () => {
  const p = { ...scientificFiltersDefaults }
  assert.equal(designScientificFilter({ ...p, type: 'bessel', order: 9 }).order, 6)
  assert.equal(designScientificFilter({ ...p, order: 80 }).order, 66)
  assert.equal(designScientificFilter({ ...p, mode: 'bandStop', order: 50 }).order, 40)
  assert.equal(designScientificFilter({ ...p, type: 'chebyshev1', order: 25 }).order, 18)
  assert.equal(designScientificFilter({ ...p, type: 'chebyshev1', order: 5, passRippleDb: 0 }).actualRippleDb, 0.01)
  const t = designScientificFilter({ ...p, fixedOrder: false, stopAttenuationDb: 40 })
  assert.equal(t.order, Math.ceil(4 / Math.log10(Math.tan(Math.PI * 0.04) / Math.tan(Math.PI * 0.03))))
})

test('a cutoff at or past half the sample rate is refused', () => {
  const p = { ...scientificFiltersDefaults, edgeFractions: [0.6, 0.7, 0.8, 0.9] as [number, number, number, number] }
  assert.throws(() => applyScientificFilters([Float32Array.of(0.5)], p, 48000), /Scientific Filters/)
})

test('a filter that blows up stops with Filter section overflow', () => {
  const data = [new Float32Array(4000).fill(1e9)]
  assert.throws(
    () => applyScientificFilters(data, { ...scientificFiltersDefaults, gainLeft: 100 }, 48000),
    /Filter section overflow/,
  )
})

test('settings that give no finite filter are refused, and never write NaN', () => {
  const bad: Partial<ScientificFiltersSettings>[] = [
    { type: 'butterworth', fixedOrder: false, edgeFractions: [0.03, 0.03, 0.05, 0.06] },
    { type: 'chebyshev1', fixedOrder: true, passRippleDb: 1e6 },
    { type: 'chebyshev2', fixedOrder: true, stopAttenuationDb: 1e6 },
  ]
  for (const p of bad) {
    const s = { ...scientificFiltersDefaults, ...p }
    assert.throws(() => designScientificFilter(s), /Scientific Filters: /)
    const x = [Float32Array.from({ length: 64 }, (_, i) => Math.sin(i))]
    assert.throws(() => applyScientificFilters(x, s, 48000), /Scientific Filters: /)
  }
})

test('reads the factory preset strings', () => {
  assert.equal(SCIENTIFIC_FILTERS_FACTORY_PRESETS.length, 7)
  const hum = parseScientificFiltersPreset(SCIENTIFIC_FILTERS_FACTORY_PRESETS[1])
  assert.equal(hum.name, '60Hz Hum Notch Filter')
  assert.deepEqual(hum.params, {
    type: 'bessel',
    mode: 'bandStop',
    order: 2,
    fixedOrder: true,
    stopAttenuationDb: 10,
    edgeFractions: [0.00133787, 0.0015051, 0.00121032, 0.00138322],
    passRippleDb: 0,
    gainLeft: 1,
    gainRight: 1,
    graphFloorDb: -50,
    showDelay: true,
  })
  const k = parseScientificFiltersPreset(SCIENTIFIC_FILTERS_FACTORY_PRESETS[5]).params
  assert.equal(k.type, 'butterworth')
  assert.equal(k.mode, 'bandPass')
  assert.equal(k.fixedOrder, false)
})

test('rejects a string that is not a Scientific Filters preset', () => {
  assert.throws(() => parseScientificFiltersPreset('Hum,3,2,1'), /Bad Scientific Filters preset/)
  assert.throws(
    () => parseScientificFiltersPreset('Hum,3,2,1,10,0.1,0.2,0.3,0.4,0,1,1,5,4,-50,1'),
    /Bad Scientific Filters preset/,
  )
  assert.throws(
    () => parseScientificFiltersPreset('Hum,3,2,1,10,x,0.2,0.3,0.4,0,1,1,0,4,-50,1'),
    /Bad Scientific Filters preset/,
  )
})

const respond = (over: Partial<ScientificFiltersSettings>, fraction: number) =>
  scientificFilterResponse(designScientificFilter({ ...scientificFiltersDefaults, ...over }), fraction, 48000)

test('the response of a Butterworth low pass is 0 dB at DC and -3.01 dB at its cutoff', () => {
  const at = { type: 'butterworth', mode: 'lowPass', order: 6 } as const
  assert.ok(Math.abs(respond(at, 0).db) < 1e-9)
  assert.ok(Math.abs(respond(at, 0.03).db + 3.0103) < 0.01)
  assert.ok(respond(at, 0.1).db < -40)
  assert.ok(respond(at, 0.01).delayMs > 0)
})

test('the response of a band stop is deep at its center', () => {
  const r = respond({ type: 'butterworth', mode: 'bandStop', order: 6 }, Math.sqrt(0.03 * 0.06))
  assert.ok(r.db < -60, `${r.db}`)
  assert.ok(Math.abs(respond({ type: 'butterworth', mode: 'bandStop', order: 6 }, 0.001).db) < 0.01)
})

test('the response of a direct-form Bessel low pass is 0 dB with no phase at DC', () => {
  const r = respond({ type: 'bessel', mode: 'lowPass', order: 4 }, 0)
  assert.ok(Math.abs(r.db) < 1e-6)
  assert.ok(Math.abs(r.phaseDeg) < 1e-9)
  assert.ok(Math.abs(r.phaseDeg) <= 180)
})
