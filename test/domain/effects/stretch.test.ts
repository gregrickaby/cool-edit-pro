import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STRETCH_FACTORY_PRESETS,
  applyStretch,
  clampStretch,
  parseStretchPreset,
  stretchDefaults,
  stretchedFrames,
  type StretchSettings,
} from '../../../src/domain/effects/stretch.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  startFrame: number
  settings: Omit<StretchSettings, 'autoDefaults'>
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Stretch, written through a separate write callback because the length changes. Inputs come
// from the same xorshift32 generator, handed to Cool Edit at 16-bit scale as its host does. The rand() LCG starts
// at seed 1 for each case, the default here. Where Cool Edit returns before writing (fewer than two grains, or a grain
// longer than the accumulator), the expected output is the input, as Cool Edit leaves the selection alone. The boundary
// cases sit on each side of both checks.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./stretch-cases.json', import.meta.url), 'utf8'))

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
  test(`matches Stretch: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    const r = applyStretch(data, { ...c.settings, autoDefaults: false }, c.sampleRate, c.startFrame)
    const expected = c.expectedBase64.map(floats)
    assert.equal(r.frames, expected[0].length)
    assert.deepEqual(
      r.channels.map((ch) => Array.from(ch)),
      expected,
    )
  })
}

test('empty audio comes back unchanged', () => {
  assert.equal(applyStretch([new Float32Array(0)], stretchDefaults, 48000).frames, 0)
})

test('time stretch leaves a selection too short to splice unchanged', () => {
  const x = new Float32Array(500).map((_, i) => Math.sin(i / 7) * 0.5)
  for (const precision of ['low', 'medium', 'high'] as const) {
    const r = applyStretch([x], { ...stretchDefaults, precision }, 48000)
    assert.equal(r.frames, 500)
    assert.deepEqual(r.channels[0], x)
  }
})

test('time stretch seeds its random window from the seed', () => {
  const x = generate({ seed: 99, frames: 12000, amp: 0.5 })
  const a = applyStretch([x], stretchDefaults, 48000, 0, 1).channels[0]
  assert.deepEqual(applyStretch([x], stretchDefaults, 48000, 0, 1).channels[0], a)
  assert.notDeepEqual(applyStretch([x], stretchDefaults, 48000, 0, 100).channels[0], a)
})

test('pitch shift keeps about the length', () => {
  const x = generate({ seed: 7, frames: 12000, amp: 0.5 })
  for (const initialRatio of [0.7, 1.4]) {
    const r = applyStretch([x], { ...stretchDefaults, mode: 'pitch', initialRatio, finalRatio: initialRatio }, 48000)
    assert.ok(Math.abs(r.frames - 12000) < 10, `${initialRatio}: ${r.frames}`)
  }
})

test('pitch shift leaves a selection too short to splice unchanged', () => {
  const x = new Float32Array(300).map((_, i) => Math.sin(i / 7) * 0.5)
  const r = applyStretch([x], { ...stretchDefaults, mode: 'pitch', initialRatio: 0.8, finalRatio: 0.8 }, 48000)
  assert.deepEqual(r.channels[0], x)
})

test('clamps to the dialog limits', () => {
  const p = clampStretch({ ...stretchDefaults, initialRatio: 0.001, finalRatio: 99, spliceHz: 1, overlap: -1 })
  assert.equal(p.initialRatio, 0.02)
  assert.equal(p.finalRatio, 0.02)
  assert.equal(p.spliceHz, 5)
  assert.equal(p.overlap, 0)
  assert.equal(clampStretch({ ...stretchDefaults, gliding: true, finalRatio: 99 }).finalRatio, 50)
})

test('reads every factory preset', () => {
  const all = STRETCH_FACTORY_PRESETS.map(parseStretchPreset)
  assert.equal(all.length, 11)
  const cut = all.find((x) => x.name === 'Cutting Power')
  assert.deepEqual(cut?.params, {
    initialRatio: 1,
    finalRatio: 5,
    gliding: true,
    mode: 'resample',
    precision: 'high',
    spliceHz: 25,
    overlap: 0.8,
    autoDefaults: false,
  })
  assert.equal(all.find((x) => x.name === 'Alvin Simon 2003')?.params.precision, 'low')
  assert.throws(() => parseStretchPreset('Bad,3,1'))
})

test('stretchedFrames matches the length applyStretch gives', () => {
  const x = generate({ seed: 3, frames: 9000, amp: 0.5 })
  for (const mode of ['time', 'pitch', 'resample'] as const)
    for (const precision of ['low', 'medium', 'high'] as const)
      for (const [initialRatio, finalRatio, gliding] of [
        [0.67, 0.67, false],
        [2.2, 2.2, false],
        [1.3, 0.8, true],
        [0.5, 1.7, true],
      ] as const) {
        const p: StretchSettings = { ...stretchDefaults, mode, precision, initialRatio, finalRatio, gliding }
        const want = applyStretch([x], p, 48000).frames
        const got = stretchedFrames(9000, p)
        // A pitch shift keeps about the length: a glide can land a frame or two off.
        if (mode === 'pitch') assert.ok(Math.abs(got - want) <= 2, `${precision} ${initialRatio}: ${got} vs ${want}`)
        else assert.equal(got, want, `${mode} ${precision} ${initialRatio}`)
      }
  assert.equal(stretchedFrames(0, stretchDefaults), 0)
})
