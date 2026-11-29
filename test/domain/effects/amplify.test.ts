import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  AMPLIFY_FACTORY_PRESETS,
  amplifyChannels,
  amplifyDbToGain,
  amplifyDefaults,
  amplifyPeakGains,
  amplifyZeroDc,
  parseAmplifyPreset,
  type AmplifySettings,
} from '../../../src/domain/effects/amplify.ts'
import { processChain } from '../../../src/domain/dsp.ts'

interface Spec {
  kind: 'sine' | 'const'
  hz: number
  amp: number
  dc: number
  value: number
  n: number
  sampleRate: number
}

interface Case {
  name: string
  sampleRate: number
  settings: {
    initL: number
    initR: number
    finalL: number
    finalR: number
    lock: number
    dcOn: number
    dcL: number
    dcR: number
    log: number
    dcMode: number
  }
  channels?: number[][]
  expected?: number[][]
  channelSpecs?: Spec[]
  expectedBase64?: string[]
  length?: number
  sampleIndices?: number[]
  expectedAt?: number[][]
  preset?: { name: string; string: string }
}

const cases: Case[] = JSON.parse(readFileSync(new URL('./amplify-cases.json', import.meta.url), 'utf8'))

const settingsOf = (s: Case['settings']): AmplifySettings => ({
  mode: s.initL !== s.finalL || s.initR !== s.finalR ? 'fade' : 'constant',
  initialLeft: s.initL,
  initialRight: s.initR,
  finalLeft: s.finalL,
  finalRight: s.finalR,
  lock: s.lock !== 0,
  fadeKind: s.log ? 'logarithmic' : 'linear',
  dcAdjust: s.dcOn !== 0,
  dcMode: s.dcMode === 1 ? 'differential' : 'absolute',
  dcLeft: s.dcL,
  dcRight: s.dcR,
})

const decode = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const generate = (s: Spec) =>
  Float32Array.from({ length: s.n }, (_, i) =>
    s.kind === 'const' ? s.value : s.amp * Math.sin((2 * Math.PI * s.hz * i) / s.sampleRate) + s.dc,
  )

// Without DC adjust the output is one multiply per sample with an accumulated double gain, so it matches exactly
// (the sign of a zero is ignored). With DC adjust the tolerances are the measured worst cases, rounded up:
// Differential with a constant gain differs by 1.2e-7. Absolute differs by up to 4.1e-6 because its filter state is
// about 20 times the signal and the reference rounds it differently. Differential with a fade differs by up to
// 7.3e-6 because the reference's gain ramp drifts by 9e-6 relative with DC on, which float32 accumulation reproduces.
const tolerance = (c: Case) => {
  if (!c.settings.dcOn) return 0
  if (c.settings.dcMode === 0) return 5e-6
  return c.settings.initL !== c.settings.finalL || c.settings.initR !== c.settings.finalR ? 8e-6 : 2e-7
}

const check = (c: Case, actual: number, expected: number, where: string) => {
  assert.ok(Math.abs(actual - expected) <= tolerance(c), `${c.name} ${where}: ${actual} vs ${expected}`)
}

for (const c of cases) {
  test(`amplify matches Cool Edit: ${c.name}`, async () => {
    const input = c.channels ? c.channels.map((ch) => Float32Array.from(ch)) : (c.channelSpecs ?? []).map(generate)
    const out = await processChain(input, c.sampleRate, [{ effect: 'amplify', params: settingsOf(c.settings) }], () => {
      throw new Error('amplify needs no convolver')
    })
    assert.equal(out.length, input.length)
    out.forEach((ch, k) => {
      if (c.sampleIndices) {
        assert.equal(ch.length, c.length)
        c.sampleIndices.forEach((idx, j) => check(c, ch[idx], c.expectedAt![k][j], `ch${k}[${idx}]`))
      } else {
        const expected = c.expected ? Float32Array.from(c.expected[k]) : decode(c.expectedBase64![k])
        assert.equal(ch.length, expected.length)
        expected.forEach((v, i) => check(c, ch[i], v, `ch${k}[${i}]`))
      }
    })
  })
}

test('the inputs of processChain are not changed', async () => {
  const input = [Float32Array.from([0.5, 0.5])]
  await processChain(input, 44100, [{ effect: 'amplify', params: { ...amplifyDefaults, initialLeft: 2 } }], () => {
    throw new Error('no convolver')
  })
  assert.deepEqual([...input[0]], [0.5, 0.5])
})

test('Cool Edit converts dB to gain with its own constant', () => {
  assert.equal(amplifyDbToGain(0), 1)
  assert.ok(Math.abs(amplifyDbToGain(6.0206) - 1.99999726) < 1e-8)
})

test('amplify with no channels or no samples does nothing', () => {
  assert.deepEqual(amplifyChannels([], amplifyDefaults), [])
  assert.equal(amplifyChannels([new Float32Array(0)], amplifyDefaults)[0].length, 0)
})

// The reference cases that came from factory preset strings.
for (const c of cases.filter((x) => x.preset)) {
  test(`the preset string of ${c.preset!.name} reads as the reference settings`, () => {
    const { name, params } = parseAmplifyPreset(c.preset!.string)
    assert.equal(name, c.preset!.name)
    assert.deepEqual(params, { ...settingsOf(c.settings), dcMode: 'absolute' })
  })
}

test('every factory preset string reads', () => {
  const names = AMPLIFY_FACTORY_PRESETS.map((s) => parseAmplifyPreset(s).name)
  assert.equal(names.length, 17)
  assert.equal(new Set(names).size, 17)
})

test('a preset string with a different left and right keeps them apart and turns Lock off', () => {
  const { params } = parseAmplifyPreset('10dB Cut,3,31.6228,31.6593,31.6228,31.6593,1,0,0')
  assert.equal(params.initialLeft, 31.6228 * 0.01)
  assert.equal(params.initialRight, 31.6593 * 0.01)
  assert.equal(params.lock, false)
  assert.equal(params.mode, 'constant')
})

test('bad preset strings are refused', () => {
  assert.throws(() => parseAmplifyPreset(''), /not a Cool Edit preset string/)
  assert.throws(() => parseAmplifyPreset('Name,3,100,100'), /not a Cool Edit preset string/)
  assert.throws(() => parseAmplifyPreset('Name,3,100,100,100,abc,0,0,0'), /final right must be a number/)
  assert.throws(() => parseAmplifyPreset('Name,1.5,100,100,100,100,0,0,0'), /version must be a whole number/)
})

test('Calculate Now gives the gain that brings each channel peak to the target', () => {
  const l = Float32Array.from([0.1, -0.25, 0.5])
  const r = Float32Array.from([0.25, -0.125, 0])
  assert.deepEqual(amplifyPeakGains([l, r], 1, false), { left: 2, right: 4 })
  assert.deepEqual(amplifyPeakGains([l, r], 1, true), { left: 2, right: 2 })
  assert.deepEqual(amplifyPeakGains([Float32Array.from([-0.5, 0.25])], 0.5, false), { left: 1, right: 1 })
})

test('Calculate Now counts a silent channel as a peak of 0.1', () => {
  const silent = new Float32Array(4)
  assert.deepEqual(amplifyPeakGains([silent, silent], 1, false), { left: 10, right: 10 })
  assert.deepEqual(amplifyPeakGains([], 1, true), { left: 10, right: 10 })
})

test('Find Zero Now gives minus the mean, rounded to 0.01 %', () => {
  const x = Float32Array.from([0.123456, 0.123456])
  const [dc] = [amplifyZeroDc([x], 1, 1, false)]
  assert.ok(Math.abs(dc.left + 0.1235) < 1e-12)
  assert.equal(dc.right, dc.left)
})

test('Find Zero Now with equal stereo means ignores the gains', () => {
  const x = Float32Array.from([0.5, 0.5])
  assert.deepEqual(amplifyZeroDc([x, x], 2, 3, false), { left: -0.5, right: -0.5 })
})

test('Find Zero Now with different stereo means scales by the initial gains when unlocked', () => {
  const l = Float32Array.from([0.25, 0.25])
  const r = Float32Array.from([0.5, 0.5])
  assert.deepEqual(amplifyZeroDc([l, r], 2, 0.5, false), { left: -0.5, right: -0.25 })
})

test('Find Zero Now with different stereo means averages them when locked', () => {
  const l = Float32Array.from([0.25, 0.25])
  const r = Float32Array.from([0.5, 0.5])
  assert.deepEqual(amplifyZeroDc([l, r], 2, 2, true), { left: -0.375, right: -0.375 })
})
