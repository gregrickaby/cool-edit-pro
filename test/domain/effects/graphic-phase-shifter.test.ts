import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS,
  applyGraphicPhaseShifter,
  graphicPhaseShifterDefaults,
  parseGraphicPhaseShifterPreset,
  type GraphicPhaseShifterSettings,
} from '../../../src/domain/effects/graphic-phase-shifter.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: GraphicPhaseShifterSettings
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Graphic Phase Shifter with its graph and FFT code. Inputs come from the same xorshift32 generator,
// so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./shifter-cases.json', import.meta.url), 'utf8'))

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

// Cool Edit runs its FFTs in float32 through its FFT library, and this code runs them in doubles. The worst
// sample over every case is 2.4e-7 off (2 float32 steps near 1), with no growth across FFT sizes 1024 to 262144.
const TOLERANCE = 3e-7

for (const c of cases) {
  test(`matches Graphic Phase Shifter: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    applyGraphicPhaseShifter(data, c.settings, c.sampleRate)
    c.expectedBase64.forEach((b64, ch) => {
      const want = floats(b64)
      assert.equal(data[ch].length, want.length)
      let worst = 0
      let at = -1
      for (let i = 0; i < want.length; i++) {
        const d = Math.abs(data[ch][i] - want[i])
        if (!(d <= worst)) {
          worst = d
          at = i
        }
      }
      assert.ok(worst <= TOLERANCE, `channel ${ch}: off by ${worst} at sample ${at}`)
    })
  })
}

test('an empty selection stays empty', () => {
  const data = [new Float32Array(0), new Float32Array(0)]
  applyGraphicPhaseShifter(data, { ...graphicPhaseShifterDefaults, channel: 'both' }, 48000)
  assert.equal(data[0].length, 0)
})

test('Left Only leaves the right channel alone', () => {
  const right = Float32Array.from({ length: 500 }, (_, i) => Math.sin(i / 7) * 0.5)
  const data = [Float32Array.from(right), Float32Array.from(right)]
  const p = parseGraphicPhaseShifterPreset(GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS[0]).params
  applyGraphicPhaseShifter(data, { ...p, channel: 'left' }, 48000)
  assert.deepEqual(data[1], right)
  assert.notDeepEqual(data[0], right)
})

test('the output stays finite at the ends of the range', () => {
  const data = [Float32Array.from({ length: 3000 }, (_, i) => (i % 2 ? 1 : -1))]
  const points = [
    { x: 0, y: 3600 },
    { x: 4096, y: 0 },
  ]
  applyGraphicPhaseShifter(data, { ...graphicPhaseShifterDefaults, fftSize: 1024, points }, 48000)
  assert.ok(data[0].every(Number.isFinite))
})

test('reads every factory preset', () => {
  assert.equal(GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS.length, 6)
  for (const text of GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS) parseGraphicPhaseShifterPreset(text)
  const mono = parseGraphicPhaseShifterPreset(GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS[5])
  assert.equal(mono.name, 'Mono to Stereo')
  assert.equal(mono.params.fftSize, 32768)
  assert.equal(mono.params.points.length, 30)
  assert.equal(mono.params.channel, 'right')
  assert.equal(mono.params.logScale, true)
  assert.equal(mono.params.spline, true)
  assert.deepEqual(parseGraphicPhaseShifterPreset(GRAPHIC_PHASE_SHIFTER_FACTORY_PRESETS[0]).params, {
    fftSize: 16384,
    points: [
      { x: 0, y: 2700 },
      { x: 4096, y: 2700 },
    ],
    logScale: true,
    spline: false,
    minDegrees: -180,
    maxDegrees: 180,
    channel: 'both',
  })
})

test('rejects bad preset strings', () => {
  for (const text of [
    '',
    'x',
    'x,3,16384,2,0,2700,4096,2700,1,0,-180,180',
    'x,3,1000,2,0,2700,4096,2700,1,0,-180,180,3',
    'x,3,16384,1,0,2700,1,0,-180,180,3',
    'x,3,16384,2,0,2700,4096,2700,1,0,-180,180,4',
    'x,3,16384,2,0,2700,4096,abc,1,0,-180,180,3',
  ]) {
    assert.throws(() => parseGraphicPhaseShifterPreset(text), /Bad Graphic Phase Shifter preset/, text)
  }
})
