import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  addConvolutionEcho,
  addConvolutionSelection,
  applyConvolution,
  clampConvolution,
  convolverBlockFrames,
  convolutionDefaults,
  defaultConvolutionImpulse,
  emptyImpulse,
  encodeImpulseFile,
  impulseFrames,
  parseImpulseFile,
  setImpulseChannels,
  type ConvolutionImpulse,
} from '../../../src/domain/effects/convolution.ts'

interface Spec {
  seed: number
  frames: number
  amp: number
}
interface ImpulseSpec extends Spec {
  channels: 1 | 2
  decay: boolean
}
interface ApplyCase {
  name: string
  sampleRate: number
  settings: { volumePercent: number; shiftMs: number }
  channelSpecs: Spec[]
  expectedBase64: string[]
  impulse: ImpulseSpec
}
type Op =
  | ['echo', number, number, number, number, number, number]
  | ['sel', number, number, number, number, number, number]
  | ['channels', 1 | 2]
interface BuildCase {
  name: string
  sampleRate: number
  channels: number
  impulseChannels: 1 | 2
  ops: Op[]
  dataSpecs: Spec[]
  resultChannels: 1 | 2
  resultFrames: number
  impulseBase64: string
}
interface DefaultCase {
  name: string
  sampleRate: number
  resultChannels: 1 | 2
  resultFrames: number
  impulseBase64: string
}

// Reference output of Convolution: Cool Edit's convolver for the runs, and its Add Echo, Add Sel. and
// Mono/Stereo code for the impulses.
const cases: { apply: ApplyCase[]; build: BuildCase[]; defaults: DefaultCase[] } = JSON.parse(
  readFileSync(new URL('./convolution-cases.json', import.meta.url), 'utf8'),
)

const bytes = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}
const floats = (b64: string) => new Float32Array(bytes(b64))
const doubles = (b64: string) => new Float64Array(bytes(b64))

function noise({ seed, frames, amp }: Spec): Float32Array {
  const out = new Float32Array(frames)
  let x = seed >>> 0
  for (let i = 0; i < frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    out[i] = (((x >>> 16) - 32768) / 32768) * amp
  }
  return out
}

function impulseOf(spec: ImpulseSpec): ConvolutionImpulse {
  const samples = new Float64Array(spec.frames * spec.channels)
  for (let c = 0; c < spec.channels; c++) {
    const n = noise({ ...spec, seed: spec.seed + c })
    for (let i = 0; i < spec.frames; i++) {
      const v = spec.decay ? Math.fround(n[i] * 2 ** -Math.floor((i * 16) / spec.frames)) : n[i]
      samples[i * spec.channels + c] = v
    }
  }
  return { channels: spec.channels, samples }
}

/** Full direct convolution in float64, sliced from `latency`, as the app's convolvers return it. */
const direct = async (x: Float32Array, h: Float32Array, latency: number) => {
  const out = new Float32Array(x.length)
  for (let p = 0; p < x.length; p++) {
    let s = 0
    const t = p + latency
    for (let k = Math.max(0, t - x.length + 1); k <= Math.min(t, h.length - 1); k++) s += h[k] * x[t - k]
    out[p] = s
  }
  return out
}

const maxErr = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]))
  return m
}

// A negative Shift writes each block's output ahead of the frames still to be read, in place, so later blocks
// convolve frames that are already wet. The cases hold that feedback.
for (const c of cases.apply) {
  test(`applyConvolution matches Convolution: ${c.name}`, async () => {
    const data = c.channelSpecs.map(noise)
    const out = await applyConvolution(data, c.settings, impulseOf(c.impulse), c.sampleRate, direct)
    out.forEach((ch, i) => {
      const want = floats(c.expectedBase64[i])
      assert.equal(ch.length, want.length)
      // Cool Edit convolves in float32 FFT blocks, so each output sample can sit a few float32 steps of the
      // block's level away from the exact sum. A negative Shift feeds that error back through later blocks.
      const peak = maxErr(want, new Float32Array(want.length))
      const tolerance = c.settings.shiftMs < 0 ? 4e-6 : 1e-6
      assert.ok(maxErr(ch, want) < tolerance * peak, `channel ${i}: ${maxErr(ch, want) / peak}`)
    })
  })
}

for (const c of cases.build) {
  test(`impulse builders match Convolution: ${c.name}`, () => {
    const data = c.dataSpecs.map((s) => noise(s))
    let imp = emptyImpulse(c.impulseChannels)
    for (const op of c.ops) {
      if (op[0] === 'echo') {
        const [, delayFrames, firSize, minHz, maxHz, left, right] = op
        imp = addConvolutionEcho(imp, { delayFrames, firSize, minHz, maxHz, left, right }, c.sampleRate)
      } else if (op[0] === 'sel') {
        const [, d, scale, l, r, a, b] = op
        imp = addConvolutionSelection(
          imp,
          data.slice(0, c.channels).map((ch) => ch.slice(a, b + 1)),
          d,
          scale,
          l,
          r,
        )
      } else imp = setImpulseChannels(imp, op[1])
    }
    const want = doubles(c.impulseBase64)
    assert.equal(imp.channels, c.resultChannels)
    assert.equal(impulseFrames(imp), c.resultFrames)
    // Cool Edit runs the window in extended precision and the host FFT rounds to float32, so echo taps land within float32 steps.
    assert.ok(maxErr(imp.samples, want) < 1e-7, `${maxErr(imp.samples, want)}`)
  })
}

for (const c of cases.defaults) {
  test(`defaultConvolutionImpulse matches Convolution: ${c.name}`, () => {
    const imp = defaultConvolutionImpulse(c.sampleRate, c.resultChannels)
    assert.equal(impulseFrames(imp), c.resultFrames)
    // As for Add Echo: extended-precision window and float32 host FFT.
    assert.ok(maxErr(imp.samples, doubles(c.impulseBase64)) < 1e-7)
  })
}

test('applyConvolution with a negative Shift leaves the first frames dry', async () => {
  const c = cases.apply.find((a) => a.settings.shiftMs < 0)
  assert.ok(c)
  const x = noise(c.channelSpecs[0])
  const [out] = await applyConvolution([x], c.settings, impulseOf(c.impulse), c.sampleRate, direct)
  const shift = Math.trunc((c.sampleRate * -c.settings.shiftMs) / 1000)
  assert.deepEqual(Array.from(out.subarray(0, shift)), Array.from(x.subarray(0, shift)))
})

// Block sizes recorded from a run of Cool Edit's convolver.
test('convolverBlockFrames matches the block Cool Edit reads', () => {
  const traced: [number, number][] = [
    [1, 255],
    [100, 156],
    [200, 56],
    [255, 1],
    [256, 768],
    [465, 559],
    [466, 1582],
    [500, 1548],
    [700, 1348],
    [930, 1118],
    [931, 3165],
    [1861, 2235],
    [1862, 6330],
    [3000, 5192],
  ]
  for (const [frames, block] of traced) assert.equal(convolverBlockFrames(frames), block, `${frames} frames`)
})

test('clampConvolution replaces values that are not finite', () => {
  assert.deepEqual(clampConvolution({ volumePercent: NaN, shiftMs: Infinity }), convolutionDefaults)
})

test('applyConvolution leaves audio alone without an impulse', async () => {
  const data = [new Float32Array([0.5, -0.5])]
  assert.equal(await applyConvolution(data, convolutionDefaults, null, 48000, direct), data)
})

test('impulse files round-trip with one extra zero frame', () => {
  const imp: ConvolutionImpulse = { channels: 2, samples: new Float64Array(40).map((_, i) => i / 40 - 0.5) }
  const back = parseImpulseFile(encodeImpulseFile(imp))
  assert.ok(back)
  assert.equal(back.channels, 2)
  assert.equal(impulseFrames(back), 21)
  assert.deepEqual(Array.from(back.samples.subarray(0, 40)), Array.from(imp.samples))
  assert.equal(back.samples[40], 0)
  assert.equal(parseImpulseFile(new Uint8Array([1, 2, 3, 4])), null)
})

test('an impulse file with a value that is not finite, or over 1e9, is refused', () => {
  for (const bad of [Number.NaN, Infinity, -Infinity, 1e300, -2e9]) {
    const imp: ConvolutionImpulse = { channels: 1, samples: Float64Array.from([0.5, bad, 0.25]) }
    assert.equal(parseImpulseFile(encodeImpulseFile(imp)), null, String(bad))
  }
  const edge: ConvolutionImpulse = { channels: 1, samples: Float64Array.from([1e9, -1e9]) }
  assert.ok(parseImpulseFile(encodeImpulseFile(edge)))
})
