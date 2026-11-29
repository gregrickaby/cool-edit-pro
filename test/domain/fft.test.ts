import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { hostFft, mixedRadixFft } from '../../src/domain/fft.ts'

interface Case {
  n: number
  direction: 1 | -1
  re: string
  im: string
  bins?: number
}

// Reference output of Cool Edit's FFT, at every size Click/Pop Eliminator picks, both directions.
const doc: { sizes: number[]; cases: Case[] } = JSON.parse(
  readFileSync(new URL('./fft-cases.json', import.meta.url), 'utf8'),
)

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

/** xorshift32 seeded with n: n real parts, then n imaginary parts, each in -1..1 and exact in float32. */
function generate(n: number): { re: Float64Array; im: Float64Array } {
  const v = new Float64Array(2 * n)
  let x = n >>> 0
  for (let i = 0; i < 2 * n; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    v[i] = Math.fround((x / 4294967296) * 2 - 1)
  }
  return { re: v.slice(0, n), im: v.slice(n) }
}

// Cool Edit's FFT runs in extended precision, which keeps some temporaries at 53 bits and rounds others to
// float32. Here the FFT computes in double and rounds only the output, so a bin can differ
// by Cool Edit's own rounding error. Against an exact DFT that error measured at most 8.7 * 2^-24 * ||x||; the bound
// allows 16.
const TOLERANCE = 16 * 2 ** -24

test('covers every size the Click/Pop filler can ask for', () => {
  assert.equal(doc.sizes.length, 220)
  assert.equal(doc.cases.length, 440)
})

for (const c of doc.cases) {
  test(`matches the host FFT, n = ${c.n}, direction ${c.direction}`, () => {
    const { re, im } = generate(c.n)
    let energy = 0
    for (let i = 0; i < c.n; i++) energy += re[i] * re[i] + im[i] * im[i]
    const limit = TOLERANCE * Math.sqrt(energy)
    hostFft(re, im, c.direction)
    const wantRe = floats(c.re)
    const wantIm = floats(c.im)
    for (let j = 0; j < wantRe.length; j++) {
      const k = c.bins === undefined ? j : Math.floor((j * c.n) / c.bins)
      assert.equal(Math.fround(re[k]), re[k], `bin ${k} is not a float32`)
      const err = Math.hypot(re[k] - wantRe[j], im[k] - wantIm[j])
      assert.ok(err <= limit, `bin ${k}: off by ${err}, limit ${limit}`)
    }
  })
}

test('direction 1 is the forward transform, e^(-2 pi i jk / n)', () => {
  const re = new Float64Array(12)
  const im = new Float64Array(12)
  re[1] = 1
  hostFft(re, im, 1)
  assert.equal(re[1], Math.fround(Math.cos((2 * Math.PI) / 12)))
  assert.equal(im[1], -0.5)
})

test('direction -1 is not scaled, so a round trip gives n times the input', () => {
  const re = new Float64Array([1, 2, 3, 4, 5, 6])
  const im = new Float64Array([0, -1, 0.5, 0, 0, 2])
  const want = [...re]
  hostFft(re, im, 1)
  hostFft(re, im, -1)
  for (let i = 0; i < 6; i++) assert.ok(Math.abs(re[i] - 6 * want[i]) < 1e-5)
})

test('rounds the input to float32 first', () => {
  const a = { re: new Float64Array([0.1, 0, 0, 0]), im: new Float64Array(4) }
  hostFft(a.re, a.im, 1)
  assert.equal(a.re[2], Math.fround(0.1))
})

test('a size with a prime factor above 16 still gives the DFT', () => {
  const n = 34
  const { re, im } = generate(n)
  const want = Array.from({ length: n }, (_, k) => {
    let a = 0
    let b = 0
    for (let j = 0; j < n; j++) {
      const t = (-2 * Math.PI * j * k) / n
      a += re[j] * Math.cos(t) - im[j] * Math.sin(t)
      b += re[j] * Math.sin(t) + im[j] * Math.cos(t)
    }
    return [a, b]
  })
  hostFft(re, im, 1)
  for (let k = 0; k < n; k++) assert.ok(Math.hypot(re[k] - want[k][0], im[k] - want[k][1]) < 1e-5, `bin ${k}`)
})

test('one point is left as it is, rounded to float32', () => {
  const re = new Float64Array([0.1])
  const im = new Float64Array([0])
  hostFft(re, im, 1)
  assert.equal(re[0], Math.fround(0.1))
})

/** mulberry32: a small seeded generator, so the pinned hashes never depend on Math.random. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** n real and imaginary parts in -1..1, from a generator seeded with `seed` (n by default). */
function seeded(n: number, seed = n): { re: Float64Array; im: Float64Array } {
  const next = mulberry32(seed)
  const re = new Float64Array(n)
  const im = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    re[i] = (next() + 1e-3) * 2 - 1.002
    im[i] = (next() + 1e-3) * 2 - 1.002
  }
  return { re, im }
}

/** sha-256 of the output with zeros normalized, since the sign of a zero is not part of the result. */
function outputHash(n: number, direction: 1 | -1): string {
  const { re, im } = seeded(n)
  hostFft(re, im, direction)
  const out = new Float64Array(2 * n)
  for (let i = 0; i < n; i++) {
    out[i] = re[i] === 0 ? 0 : re[i]
    out[n + i] = im[i] === 0 ? 0 : im[i]
  }
  return createHash('sha256').update(new Uint8Array(out.buffer)).digest('hex')
}

// Hashes of the output at every power of two, from the generic mixed-radix path before the radix-2 path existed.
// Any change to the arithmetic order shows up here, which the effect tests' tolerances would not catch.
const GOLDEN: Record<string, string> = {
  '1/1': '03be86138cea3aeac66d161f98749efaaf4d850930851b8cb17e3bd750b0ba78',
  '1/-1': '03be86138cea3aeac66d161f98749efaaf4d850930851b8cb17e3bd750b0ba78',
  '2/1': '646796eb31997c704a10f28e8285d4288e62b359a8a22562231f89a85b4d2cf8',
  '2/-1': 'c6a5b501088e061375e4b94b0e2e766de7cee56909e6cdc106904e1a9ca3cc94',
  '4/1': 'a6a29d38f0364921270aff293be70a5006cb1b28fd15450f2feca05cbce075e9',
  '4/-1': 'bb54c37041796f80973436b09311046e769593d92a4526b54b43734da646f92d',
  '8/1': 'b965244f9439bc990c4eadbeb7844498739f14bea88f79a20b95a58ce6b21c1c',
  '8/-1': '23088d50c8ca894a3321e7e9f33810c3815a994a0ec8e673043f06008737832d',
  '16/1': '04f03fdf8dff6ae5e6b67f71037c46c2fbc7d7ca445a3a5d23e7653a34409d2c',
  '16/-1': '2d5e74720152f7d3bac8979332530de40df6880eb8611944a42ea6b25a5a8307',
  '32/1': '161915436dccbe79c86e3df8cd5d15e5cf207d9e27238fb1460f2c2d7c897bc5',
  '32/-1': '543e5593da3dc17b3668d3d35b98fdc107b9b644dfc0727d2f43e8d06803b2b2',
  '64/1': 'a4cbbc3295c3183e271c7b041f5bdf10ad8380e50bf9a422e69c470d0a439c60',
  '64/-1': '08f8e2331185b088a9f7714458809230fd72505e6f27a7bdba7a7763178dee7d',
  '128/1': '9ad4fe3315c639cd0315663926d228be1a447afa094a378d26263110e05050fe',
  '128/-1': '6b23391316a8de27dc0d037a18eeb7d98715c181dab84599ada40308e15804f3',
  '256/1': 'f0a6fda78be23fe614d1c90048e0026cca2f2c1fac075dbd53369be0fac16840',
  '256/-1': 'c1afd0e6f4a5e622324cdb997a4b02eb062544769e39babd189f0e796c2a1b84',
  '512/1': '512339ad8695b00c330e7047340bb477c4fc3f949a8e41fd1bc6cbd8baa6590f',
  '512/-1': '08dccf69f576fdab6a591ac9a4bf655ceb0bb3a677db37805dd5984a8f590676',
  '1024/1': '42f9143ac2950c50793ffac5e7f81d3a1f17f37b9342b4505ab2877c1a7ce41c',
  '1024/-1': 'd3d36c2f74fadefa2ac98013c6133d8dc32ba26d4f2d94a115e128409378c679',
  '2048/1': 'f3ad5d07aca2e1fe4863645108a39ceb34497a33dc97136c0b68f0da30020b22',
  '2048/-1': '12d0354aadee7f836a6c7283e66db226fef14cd8e505a1605e0ea61a15c0cae4',
  '4096/1': 'b593e57d7d0ca077e692c52af18e0f1f1b0709e1bfcb0ca4e071dc8b60004bef',
  '4096/-1': 'e6279b1092693b3f73392c96d52e8c68d866eac33e25589804699c8728709acc',
  '8192/1': '1b22ec450952ea04ec03a67a0740b9209975c0d7259df536c7a312e205242271',
  '8192/-1': 'c8f1ab56daa85bcc5cab0bda639b77aefecb09abbe86889f3c5cecd991400a2f',
  '16384/1': 'd00490aded0d2430803cfe49496a60c35a0228feca14bd32c3b3bf13fec0774a',
  '16384/-1': '720ae1d8eb1c7a026b626ef21c3adec4a8e0e29a52a110adca515befeadf0770',
  '32768/1': '12b1ed732ee340205cdc61d4d68097e62da43c587a95cea69b0c5e79edeade54',
  '32768/-1': '0045ec2af40379aea63488f4c3341b62ca64d1872ef58f9cf82d66c8c9ea889e',
  '65536/1': '2139a30a0c4e666a7eccbe0ef682e098ed8934a11387d26b7c58706cd3eb7d88',
  '65536/-1': '34d4174245329b77fc61913c14dc8653dc9d7342be3eea2017e139700d0c4fad',
}

for (let n = 1; n <= 65536; n *= 2) {
  for (const direction of [1, -1] as const) {
    test(`output is bit-identical to the pinned hash, n = ${n}, direction ${direction}`, () => {
      assert.equal(outputHash(n, direction), GOLDEN[`${n}/${direction}`])
    })
  }
}

const normalized = (v: Float64Array) => Array.from(v, (x) => (x === 0 ? 0 : x))

for (let n = 2; n <= 4096; n *= 2) {
  test(`the radix-2 path gives the generic path's bits, n = ${n}`, () => {
    for (const seed of [1, 2, 3]) {
      for (const direction of [1, -1] as const) {
        const fast = seeded(n, seed * 7919 + n)
        const slow = seeded(n, seed * 7919 + n)
        hostFft(fast.re, fast.im, direction)
        mixedRadixFft(slow.re, slow.im, direction)
        assert.deepEqual(normalized(fast.re), normalized(slow.re))
        assert.deepEqual(normalized(fast.im), normalized(slow.im))
      }
    }
  })
}

test('a power of two matches the naive DFT, n = 8', () => {
  const n = 8
  const { re, im } = seeded(n)
  const want = Array.from({ length: n }, (_, k) => {
    let a = 0
    let b = 0
    for (let j = 0; j < n; j++) {
      const t = (-2 * Math.PI * j * k) / n
      a += Math.fround(re[j]) * Math.cos(t) - Math.fround(im[j]) * Math.sin(t)
      b += Math.fround(re[j]) * Math.sin(t) + Math.fround(im[j]) * Math.cos(t)
    }
    return [a, b]
  })
  hostFft(re, im, 1)
  // Output is rounded to float32 (relative error 2^-24), and the table's sin(pi) is about 1e-16, so 1e-6 is ample.
  for (let k = 0; k < n; k++) assert.ok(Math.hypot(re[k] - want[k][0], im[k] - want[k][1]) < 1e-6, `bin ${k}`)
})
