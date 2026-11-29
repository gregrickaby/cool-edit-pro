import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeChannels, type NormalizeSettings } from '../../../src/domain/effects/normalize.ts'

interface Spec {
  hz: number
  amp: number
  dc: number
  n: number
  sampleRate: number
}

interface Case {
  name: string
  settings: { equalChannels: boolean; dcAdjust: boolean; dcTarget: number; level: number; normalizeTo: boolean }
  channels?: number[][]
  expected?: number[][]
  channelSpecs?: Spec[]
  length?: number
  expectedPeak?: number[]
  sampleIndices?: number[]
  expectedAt?: number[][]
}

const cases: Case[] = JSON.parse(readFileSync(new URL('./normal-cases.json', import.meta.url), 'utf8'))

const settingsOf = (s: Case['settings']): NormalizeSettings => ({
  peakFraction: s.level,
  equalChannels: s.equalChannels,
  dcAdjust: s.dcAdjust,
  dcTarget: s.dcTarget,
  normalizeTo: s.normalizeTo,
})

const sine = (s: Spec) =>
  Float32Array.from({ length: s.n }, (_, i) => s.amp * Math.sin((2 * Math.PI * s.hz * i) / s.sampleRate) + s.dc)

// Without DC adjust the output is one float32 multiply per sample, so it must match exactly. With DC adjust the
// reference runs the filter in float32 and extended-precision arithmetic. Its state is about 16 times the signal, so each
// rounding step is up to 2e-6 at the output, and the double math here lands within that. Short cases stay under
// 5e-7. The long sine cases get 4e-6.
const check = (c: Case, actual: number, expected: number, where: string) => {
  if (!c.settings.dcAdjust) assert.equal(actual, expected, `${c.name} ${where}`)
  else {
    const tolerance = c.channelSpecs ? 4e-6 : 5e-7
    assert.ok(Math.abs(actual - expected) <= tolerance, `${c.name} ${where}: ${actual} vs ${expected}`)
  }
}

for (const c of cases) {
  test(`normalize matches Cool Edit: ${c.name}`, () => {
    const input = c.channels ? c.channels.map((ch) => Float32Array.from(ch)) : (c.channelSpecs ?? []).map(sine)
    const out = normalizeChannels(input, settingsOf(c.settings))
    if (c.expected) {
      out.forEach((ch, k) => ch.forEach((v, i) => check(c, v, c.expected![k][i], `ch${k}[${i}]`)))
      return
    }
    const peaks = out.map((ch) => ch.reduce((m, v) => Math.max(m, Math.abs(v)), 0))
    out.forEach((ch, k) => {
      assert.equal(ch.length, c.length)
      c.sampleIndices!.forEach((idx, j) => check(c, ch[idx], c.expectedAt![k][j], `ch${k}[${idx}]`))
      check(c, peaks[k], c.expectedPeak![k], `peak ch${k}`)
    })
  })
}

test('normalize with no channels or no samples does nothing', () => {
  assert.deepEqual(normalizeChannels([], { ...settingsOfDefault() }), [])
  assert.equal(normalizeChannels([new Float32Array(0)], settingsOfDefault())[0].length, 0)
})

function settingsOfDefault(): NormalizeSettings {
  return { peakFraction: 1, equalChannels: true, dcAdjust: true, dcTarget: 0, normalizeTo: true }
}
