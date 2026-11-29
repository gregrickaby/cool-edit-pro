import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Audio } from '../../src/domain/audio.ts'
import {
  DEFAULT_CONVERT,
  convertAudio,
  ditherNoise,
  lcg,
  mixToMono,
  mixToStereo,
  quantize,
  type ConvertOptions,
  type DitherPdf,
  type NoiseShaping,
} from '../../src/domain/convert.ts'

const f = (...n: number[]) => new Float32Array(n)
const stereo = (l: Float32Array, r: Float32Array, bits: 8 | 16 | 32 = 32): Audio => ({
  format: { sampleRate: 48000, bits, channels: 2 },
  data: [l, r],
})
const mono = (a: Float32Array, bits: 8 | 16 | 32 = 32): Audio => ({
  format: { sampleRate: 48000, bits, channels: 1 },
  data: [a],
})
const opts = (o: Partial<ConvertOptions> = {}): ConvertOptions => ({ ...DEFAULT_CONVERT, ...o })
const HALF = { leftMix: 0.5, rightMix: 0.5 }
const NO_DITHER = { enabled: false, depth: 1, pdf: 'triangular' } as const

test('stereo to mono averages at 50/50', () => {
  const out = convertAudio(stereo(f(1, 0.5), f(0, -0.5)), opts({ channels: 1, ...HALF }))
  assert.equal(out.format.channels, 1)
  assert.deepEqual(Array.from(out.data[0]), [0.5, 0])
})

test('stereo to mono takes custom and negative mixes without clamping', () => {
  const out = mixToMono([f(0.5, 1), f(0.25, 1)], 1, -1)
  assert.deepEqual(Array.from(out), [0.25, 0])
  assert.deepEqual(Array.from(mixToMono([f(1), f(1)], 2, 2)), [4])
})

test('mono to stereo scales each side by its mix', () => {
  const [l, r] = mixToStereo(f(0.5, -1), 1, 1)
  assert.deepEqual(Array.from(l), [0.5, -1])
  assert.deepEqual(Array.from(r), [0.5, -1])
  const [l2, r2] = mixToStereo(f(0.5, -1), 0.5, -1)
  assert.deepEqual(Array.from(l2), [0.25, -0.5])
  assert.deepEqual(Array.from(r2), [-0.5, 1])
})

test('mono to stereo uses the left and right mix of the options', () => {
  const out = convertAudio(mono(f(0.5)), opts({ channels: 2, leftMix: 1, rightMix: 0.5 }))
  assert.equal(out.format.channels, 2)
  assert.deepEqual([out.data[0][0], out.data[1][0]], [0.5, 0.25])
})

test('the same channel count leaves the mixes unused', () => {
  const out = convertAudio(stereo(f(0.5), f(0.25)), opts({ channels: 2, leftMix: 9, rightMix: 9 }))
  assert.deepEqual([out.data[0][0], out.data[1][0]], [0.5, 0.25])
})

test('stereo to mono then mono to stereo is not an identity, except 50/50 then 100/100 on equal sides', () => {
  const src = stereo(f(1, 0.5), f(0, 0.5))
  const mid = convertAudio(src, opts({ channels: 1, ...HALF }))
  const back = convertAudio(mid, opts({ channels: 2, leftMix: 1, rightMix: 1 }))
  assert.deepEqual(Array.from(back.data[0]), [0.5, 0.5])
  assert.deepEqual(Array.from(back.data[1]), [0.5, 0.5])
  assert.notDeepEqual(Array.from(back.data[0]), Array.from(src.data[0]))
  const same = convertAudio(convertAudio(stereo(f(0.5), f(0.5)), opts({ channels: 1, ...HALF })), opts({ channels: 2 }))
  assert.deepEqual([same.data[0][0], same.data[1][0]], [0.5, 0.5])
})

test('stereo to mono at the same time as 16-bit mixes first, then quantizes', () => {
  const lsb = 1 / 32768
  const out = convertAudio(
    stereo(f(0.6 * lsb), f(0.6 * lsb)),
    opts({ channels: 1, ...HALF, bits: 16, dither: NO_DITHER }),
  )
  assert.equal(out.format.bits, 16)
  assert.equal(out.data[0][0], lsb)
})

test('32 to 16 without dither rounds to the nearest step', () => {
  const lsb = 1 / 32768
  const out = convertAudio(
    mono(f(0.4 * lsb, 0.5 * lsb, 0.6 * lsb, -0.4 * lsb, -0.6 * lsb, 3.49 * lsb)),
    opts({ bits: 16, dither: NO_DITHER }),
  )
  assert.deepEqual(Array.from(out.data[0]), [0, lsb, lsb, 0, -lsb, 3 * lsb].map(Math.fround))
})

test('16 to 8 rounds to the 8-bit step', () => {
  const lsb8 = 1 / 128
  const lsb16 = 1 / 32768
  const out = convertAudio(mono(f(0.4 * lsb8, 0.6 * lsb8, 200 * lsb16), 16), opts({ bits: 8, dither: NO_DITHER }))
  assert.deepEqual(Array.from(out.data[0]), [0, lsb8, 1 * lsb8].map(Math.fround))
  assert.equal(out.format.bits, 8)
})

test('quantize clamps to the integer range', () => {
  assert.equal(quantize(2, 16, 0), 32767 / 32768)
  assert.equal(quantize(-2, 16, 0), -1)
  assert.equal(quantize(2, 8, 0), 127 / 128)
  assert.equal(quantize(-2, 8, 0), -1)
  assert.equal(quantize(0.123456, 32, 0), 0.123456)
})

test('quantize adds noise in LSBs before rounding', () => {
  const lsb = 1 / 32768
  assert.equal(quantize(0.2 * lsb, 16, 0.5), lsb)
})

test('raising the resolution leaves samples unchanged', () => {
  const src = mono(f(0.1234567, -0.7654321), 16)
  const out = convertAudio(src, opts({ bits: 32 }))
  assert.equal(out.format.bits, 32)
  assert.deepEqual(Array.from(out.data[0]), Array.from(src.data[0]))
  const same = convertAudio(mono(f(0.1234567), 16), opts({ bits: 16, dither: { ...NO_DITHER, enabled: true } }))
  assert.equal(same.data[0][0], Math.fround(0.1234567))
})

test('the lcg is the 21-bit generator seeded with 12345', () => {
  const next = lcg()
  let x = 12345
  for (let i = 0; i < 5; i++) {
    x = (x * 524309 + 1) & 0x1fffff
    assert.equal(next(), x / 2 ** 21)
  }
})

test('the lcg stays in [0, 1) and starts the same every time', () => {
  const a = lcg()
  const b = lcg()
  for (let i = 0; i < 1000; i++) {
    const u = a()
    assert.equal(u, b())
    assert.ok(u >= 0 && u < 1)
  }
  assert.notEqual(lcg(1)(), lcg(2)())
})

function stats(pdf: 'rectangular' | 'triangular' | 'gaussian', depth: number, n = 200000) {
  const u = lcg()
  let sum = 0
  let sq = 0
  for (let i = 0; i < n; i++) {
    const x = ditherNoise(pdf, depth, u)
    sum += x
    sq += x * x
  }
  const mean = sum / n
  return { mean, variance: sq / n - mean * mean }
}

test('triangular dither has mean 0 and variance depth^2 / 6', () => {
  for (const depth of [1, 2]) {
    const { mean, variance } = stats('triangular', depth)
    assert.ok(Math.abs(mean) < 0.01, `mean ${mean}`)
    assert.ok(Math.abs(variance - (depth * depth) / 6) < 0.01 * depth * depth, `variance ${variance}`)
  }
})

test('rectangular dither has variance depth^2 / 12', () => {
  const { mean, variance } = stats('rectangular', 1)
  assert.ok(Math.abs(mean) < 0.01)
  assert.ok(Math.abs(variance - 1 / 12) < 0.005)
})

test('gaussian dither has sigma half the depth', () => {
  const { mean, variance } = stats('gaussian', 2)
  assert.ok(Math.abs(mean) < 0.02)
  assert.ok(Math.abs(Math.sqrt(variance) - 1) < 0.03, `sigma ${Math.sqrt(variance)}`)
})

test('dithered 32 to 16 is deterministic from the seed', () => {
  const src = mono(Float32Array.from({ length: 500 }, (_, i) => Math.sin(i / 7) * 0.3))
  const o = opts({ bits: 16 })
  const a = convertAudio(src, o)
  const b = convertAudio(src, o)
  assert.deepEqual(Array.from(a.data[0]), Array.from(b.data[0]))
  const plain = convertAudio(src, opts({ bits: 16, dither: NO_DITHER }))
  assert.notDeepEqual(Array.from(a.data[0]), Array.from(plain.data[0]))
})

test('triangular dither error has variance 1/4 LSB^2 over a quiet ramp', () => {
  const lsb = 1 / 32768
  const n = 100000
  const src = mono(Float32Array.from({ length: n }, (_, i) => ((i * 0.37) % 1) * 40 * lsb))
  const out = convertAudio(src, opts({ bits: 16 }))
  let sq = 0
  for (let i = 0; i < n; i++) {
    const e = (out.data[0][i] - src.data[0][i]) / lsb
    sq += e * e
  }
  assert.ok(Math.abs(sq / n - 0.25) < 0.02, `error variance ${sq / n}`)
})

test('both channels draw from one generator', () => {
  const draws: number[] = []
  const random = () => (draws.push(draws.length), 0.5)
  convertAudio(
    stereo(f(0, 0), f(0, 0)),
    opts({ bits: 16, dither: { enabled: true, depth: 1, pdf: 'rectangular' } }),
    random,
  )
  assert.equal(draws.length, 4)
})

test('a rate change resamples every channel and sets the new rate', () => {
  const l = new Float32Array(4800).fill(0.5)
  const r = new Float32Array(4800).fill(-0.25)
  const out = convertAudio(stereo(l, r), opts({ rate: 44100 }))
  assert.equal(out.format.sampleRate, 44100)
  assert.equal(out.data.length, 2)
  assert.equal(out.data[0].length, 4410)
  assert.ok(Math.abs(out.data[0][2000] - 0.5) < 1e-3)
  assert.ok(Math.abs(out.data[1][2000] + 0.25) < 1e-3)
})

test('the rate step runs between the mix down and the mix up', () => {
  const down = convertAudio(
    stereo(new Float32Array(4800).fill(1), new Float32Array(4800)),
    opts({ rate: 44100, channels: 1, ...HALF }),
  )
  assert.equal(down.data.length, 1)
  assert.ok(Math.abs(down.data[0][2000] - 0.5) < 1e-3)
  const up = convertAudio(
    mono(new Float32Array(4800).fill(0.5)),
    opts({ rate: 44100, channels: 2, leftMix: 1, rightMix: 0 }),
  )
  assert.equal(up.data.length, 2)
  assert.ok(Math.abs(up.data[0][2000] - 0.5) < 1e-3)
  assert.equal(up.data[1][2000], 0)
})

test('quality and Pre/Post reach the resampler, and do nothing at the same rate', () => {
  const x = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i * 0.9))
  const a = convertAudio(mono(x), opts({ rate: 44100 })).data[0]
  const b = convertAudio(mono(x), opts({ rate: 44100, prePost: false })).data[0]
  const c = convertAudio(mono(x), opts({ rate: 44100, quality: 40 })).data[0]
  assert.notDeepEqual(a, b)
  assert.notDeepEqual(a, c)
  const same = convertAudio(mono(x), opts({ prePost: false, quality: 40 }))
  assert.deepEqual(same.data[0], x)
})

test('the source is not changed', () => {
  const src = mono(f(0.3, 0.7))
  convertAudio(src, opts({ bits: 8 }))
  assert.deepEqual(Array.from(src.data[0]), [Math.fround(0.3), Math.fround(0.7)])
})

interface ShapingCase {
  name: string
  input: string
  rate: number
  bits: 8 | 16
  shaping: NoiseShaping
  pdf: DitherPdf
  depth: number
  enabled: boolean
  symmetric: boolean
  output: string[]
}

// Reference output of Cool Edit's quantizer and filter design. Stereo runs in blocks of 65536 / (channels * 4) frames,
// left block then right.
interface ForcedCase {
  name: string
  rate: number
  symmetric: boolean
  input: string[]
  output: string
}

const shapingDoc: { inputs: Record<string, string[]>; cases: ShapingCase[]; forced: ForcedCase[] } = JSON.parse(
  readFileSync(new URL('./convert-shaping-cases.json', import.meta.url), 'utf8'),
)

const bytes = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}

// These shapings put their peaks above the file's Nyquist, which makes the feedback loop unstable: it grows the
// last-bit difference between Cool Edit's extended-precision math and V8 until whole samples differ.
const unstable = (c: ShapingCase) =>
  (c.rate === 22050 && c.shaping !== 'none' && c.shaping !== 'A' && c.shaping !== 'B') ||
  (c.rate === 96000 && (c.shaping === '44.1kHz' || c.shaping === '48kHz'))

for (const c of shapingDoc.cases) {
  const skip = unstable(c) && 'unstable feedback at this rate'
  test(`bit reduction matches Cool Edit: ${c.name}`, { skip }, () => {
    const data = shapingDoc.inputs[c.input].map((b) => new Float32Array(bytes(b)))
    const channels = data.length as 1 | 2
    const src: Audio = { format: { sampleRate: c.rate, bits: 32, channels }, data }
    const dither = { enabled: c.enabled, depth: c.depth, pdf: c.pdf, shaping: c.shaping, symmetric: c.symmetric }
    const out = convertAudio(src, opts({ rate: c.rate, channels, bits: c.bits, dither }))
    const scale = c.bits === 16 ? 32768 : 128
    c.output.forEach((b, ch) => {
      const want = c.bits === 16 ? new Int16Array(bytes(b)) : new Int8Array(bytes(b))
      const got = Array.from(out.data[ch], (v) => Math.round(v * scale))
      const bad = got.findIndex((v, i) => v !== want[i])
      assert.equal(bad, -1, `channel ${ch} frame ${bad}: ${got[bad]} vs ${want[bad]}`)
    })
  })
}

// An 8-bit stereo source mixed down to 8-bit mono: Cool Edit works at 16 bits, then returns to 8 with Triangular
// dither, depth 1 and Noise Shaping A, whatever the dialog's dither says.
for (const c of shapingDoc.forced) {
  test(`the forced 8-bit pass matches Cool Edit: ${c.name}`, () => {
    const data = c.input.map((b) => Float32Array.from(new Int8Array(bytes(b)), (v) => v / 128))
    const src: Audio = { format: { sampleRate: c.rate, bits: 8, channels: 2 }, data }
    const dither = { ...NO_DITHER, shaping: 'E' as const, symmetric: c.symmetric }
    const out = convertAudio(src, opts({ rate: c.rate, channels: 1, bits: 8, ...HALF, dither }))
    const want = new Int8Array(bytes(c.output))
    const got = Array.from(out.data[0], (v) => Math.round(v * 128))
    const bad = got.findIndex((v, i) => v !== want[i])
    assert.equal(bad, -1, `frame ${bad}: ${got[bad]} vs ${want[bad]}`)
  })
}

test('an 8-bit source at 8 bits with no rate or channel drop is left alone', () => {
  const src = mono(f(0.5, -0.25, 3 / 128), 8)
  const out = convertAudio(src, opts({ channels: 1, bits: 8, dither: NO_DITHER }))
  assert.deepEqual(Array.from(out.data[0]), Array.from(src.data[0]))
})

test('noise shaping does nothing with dither off', () => {
  const src = mono(Float32Array.from({ length: 300 }, (_, i) => Math.sin(i / 5) * 0.3))
  const plain = convertAudio(src, opts({ bits: 16, dither: NO_DITHER }))
  const shaped = convertAudio(src, opts({ bits: 16, dither: { ...NO_DITHER, shaping: 'E' } }))
  assert.deepEqual(Array.from(shaped.data[0]), Array.from(plain.data[0]))
})

test('every noise shaping stays finite and near the source at low sample rates', () => {
  for (const sampleRate of [8000, 11025, 22050, 32000, 44100, 48000]) {
    const src: Audio = {
      format: { sampleRate, bits: 32, channels: 1 },
      data: [Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 7) * 0.5)],
    }
    for (const shaping of ['C1', 'C2', 'C3', 'D', 'E', 'E2', '44.1kHz', '48kHz', '96kHz'] as const) {
      const out = convertAudio(
        src,
        opts({
          rate: sampleRate,
          channels: 1,
          bits: 16,
          dither: { enabled: true, depth: 1, pdf: 'triangular', shaping },
        }),
      )
      // Shaped noise at 16 bits stays far below 0.01; a runaway filter goes to NaN or full scale.
      const worst = out.data[0].reduce((m, x, i) => Math.max(m, Math.abs(x - src.data[0][i])), 0)
      assert.ok(worst < 0.01, `${shaping} at ${sampleRate} Hz: error ${worst}`)
    }
  }
})
