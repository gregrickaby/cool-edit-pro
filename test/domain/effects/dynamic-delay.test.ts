import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DYNAMIC_DELAY_FACTORY_PRESETS,
  applyDynamicDelay,
  dynamicDelayDefaults,
  parseDynamicDelayPreset,
  type DynamicDelaySettings,
} from '../../../src/domain/effects/dynamic-delay.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: DynamicDelaySettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Dynamic Delay. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./dyndelay-cases.json', import.meta.url), 'utf8'))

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

// Cool Edit sums the 16 interpolation taps and maps the spline graph in extended precision. Doubles round one sum
// differently in Splined & Fine: sample 2932 is 1 float step (1.5e-8) off. The other 28 cases match exactly.
const TOLERANCE = new Map<string, number>([['Splined & Fine', 2e-8]])

for (const c of cases) {
  test(`matches Dynamic Delay: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyDynamicDelay(data, c.settings, c.sampleRate)
    const got = data.map((ch) => Array.from(ch))
    const want = c.expectedBase64.map(floats)
    const tol = TOLERANCE.get(c.name)
    if (tol === undefined) return assert.deepEqual(got, want)
    let worst = 0
    got.forEach((ch, k) => ch.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - want[k][i])))))
    assert.ok(worst <= tol, `max difference ${worst}`)
  })
}

test('the defaults match the reference case', () => {
  assert.deepEqual(dynamicDelayDefaults, cases.find((c) => c.name === 'defaults')?.settings)
})

test('empty audio and three channels are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  assert.equal(applyDynamicDelay(empty, dynamicDelayDefaults, 48000), empty)
  const three = [Float32Array.of(0.5, -0.25), Float32Array.of(0.1, 0.2), Float32Array.of(0.3, 0.4)]
  applyDynamicDelay(three, dynamicDelayDefaults, 48000)
  assert.deepEqual(
    three.map((ch) => Array.from(ch)),
    [
      [0.5, -0.25],
      [Math.fround(0.1), Math.fround(0.2)],
      [Math.fround(0.3), Math.fround(0.4)],
    ],
  )
})

test('reads the factory preset strings', () => {
  assert.equal(DYNAMIC_DELAY_FACTORY_PRESETS.length, 7)
  assert.deepEqual(
    parseDynamicDelayPreset(
      'Echoes,3,2,0,8198,10000,1981,2,0,1441,10000,9189,0.0001,0.007,0,2,0.25,1,0.2,6,1,0,1,0,1,20,-3',
    ),
    {
      name: 'Echoes',
      params: {
        delayPoints: [
          { x: 0, y: 8198 },
          { x: 10000, y: 1981 },
        ],
        feedbackPoints: [
          { x: 0, y: 1441 },
          { x: 10000, y: 9189 },
        ],
        delaySpline: true,
        feedbackSpline: false,
        loop: true,
        loopHz: 2,
        mixPercent: 25,
        invert: true,
        maxDelayMs: 20,
        stereoOffsetMs: -3,
      },
    },
  )
})

test('the presets match the reference cases', () => {
  for (const text of DYNAMIC_DELAY_FACTORY_PRESETS) {
    const { name, params } = parseDynamicDelayPreset(text)
    assert.deepEqual(params, cases.find((c) => c.name === name)?.settings)
  }
})

test('rejects a string that is not a Dynamic Delay preset', () => {
  const good = 'Echoes,3,2,0,8198,10000,1981,2,0,1441,10000,9189,0.0001,0.007,0,2,0.25,1,0.2,6,1,0,1,0,1,20,-3'
  assert.doesNotThrow(() => parseDynamicDelayPreset(good))
  assert.throws(() => parseDynamicDelayPreset(good.replace(/,-3$/, '')), /Bad Dynamic Delay preset/)
  assert.throws(() => parseDynamicDelayPreset(good.replace('8198', 'x')), /Bad Dynamic Delay preset/)
  assert.throws(() => parseDynamicDelayPreset(good.replace('Echoes', '')), /Bad Dynamic Delay preset/)
  assert.throws(() => parseDynamicDelayPreset('Echoes,3,1,0,8198,2,0,1441,10000,9189'), /Bad Dynamic Delay preset/)
})

test('reads the head before the selection and the tail after it, as the frames around it in the file', () => {
  // The shortest delay, 2 frames, reads 7 frames past each frame. With flat graphs and no feedback, a run on the middle
  // of a file matches the middle of a run over the whole file.
  const flat: DynamicDelaySettings = {
    ...dynamicDelayDefaults,
    delayPoints: [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
    ],
    feedbackPoints: [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
    ],
  }
  const rate = 48000
  const whole = [0, 1].map((c) => Float32Array.from({ length: 3000 }, (_, i) => 0.5 * Math.sin(i * (0.07 + c * 0.02))))
  const full = applyDynamicDelay(
    whole.map((ch) => ch.slice()),
    flat,
    rate,
  )
  const [a, b] = [1200, 1800]
  const part = applyDynamicDelay(
    whole.map((ch) => ch.slice(a, b)),
    flat,
    rate,
    whole.map((ch) => ch.slice(0, a)),
    whole.map((ch) => ch.slice(b)),
  )
  for (let c = 0; c < 2; c++) assert.deepEqual(Array.from(part[c]), Array.from(full[c].slice(a, b)))
  const bare = applyDynamicDelay(
    whole.map((ch) => ch.slice(a, b)),
    flat,
    rate,
  )
  assert.notDeepEqual(Array.from(bare[0].slice(0, 8)), Array.from(full[0].slice(a, a + 8)))
  assert.notDeepEqual(Array.from(bare[0].slice(-8)), Array.from(full[0].slice(b - 8, b)))
})

test('every factory preset stays finite at 192 kHz, mono and stereo', () => {
  const presets = [dynamicDelayDefaults, ...DYNAMIC_DELAY_FACTORY_PRESETS.map((p) => parseDynamicDelayPreset(p).params)]
  for (const params of presets) {
    for (const ch of [1, 2]) {
      const data = Array.from({ length: ch }, () =>
        Float32Array.from({ length: 20000 }, (_, i) => 0.5 * Math.sin(i * 0.05)),
      )
      applyDynamicDelay(data, { ...params, maxDelayMs: 50 }, 192000)
      for (const c of data) assert.ok(c.every(Number.isFinite), `${ch} channels`)
    }
  }
})
