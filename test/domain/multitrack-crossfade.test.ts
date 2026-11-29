import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crossfadeEnvelopes, type CrossfadeKind } from '../../src/domain/multitrack-crossfade.ts'
import { createBlock, type EnvelopePoint } from '../../src/domain/multitrack.ts'

// Block A (track 0) fills frames 0..99 and block B (track 1) frames 50..149. The time range is frames 50..99, so A
// ends at its end and B starts at its start. Over the 50 frames, A fades out and B fades in. At 48 kHz the overlap
// of 49 frames gives the minimum of 8 segments for the curves.
const A = createBlock('a', 0, 100)
const B = createBlock('b', 50, 100)
const RATE = 48000

/** The fade out's level at segment `i` of 8: a half cosine from 1 to 0. */
const fadeOutLevel = (i: number) => (Math.cos((Math.PI * i) / 8) + 1) / 2

function run(kind: CrossfadeKind, a = A, b = B) {
  const out = crossfadeEnvelopes(
    [
      { track: 0, block: a },
      { track: 1, block: b },
    ],
    50,
    100,
    kind,
    RATE,
  )
  return { a: out.get(a), b: out.get(b) }
}

const near = (actual: EnvelopePoint[] | undefined, expected: [number, number][]) => {
  assert.ok(actual)
  assert.equal(actual.length, expected.length)
  actual.forEach((p, i) => {
    assert.equal(p.frame, expected[i][0], `frame ${i}`)
    assert.ok(Math.abs(p.y - expected[i][1]) < 1e-12, `y ${i}: ${p.y} vs ${expected[i][1]}`)
  })
}

test('linear: the block that ends in the range fades out and the one that starts in it fades in', () => {
  const { a, b } = run('linear')
  near(a, [
    [0, 1],
    [50, 1],
    [99, 0],
  ])
  near(b, [
    [0, 0],
    [49, 1],
    [99, 1],
  ])
})

test('sinusoidal: nine points along a half cosine, spaced over the overlap', () => {
  const { a, b } = run('sine')
  const xs = [50, 56, 62, 68, 74, 80, 86, 92, 99]
  near(a, [[0, 1], ...xs.map((x, i): [number, number] => [x, fadeOutLevel(i)])])
  const inXs = [0, 6, 12, 18, 24, 30, 36, 42, 49]
  near(b, inXs.map((x, i): [number, number] => [x, 1 - fadeOutLevel(i)]).concat([[99, 1]]))
  assert.ok(Math.abs((a?.[5].y ?? 0) - 0.5) < 1e-12)
  assert.ok(Math.abs((b?.[4].y ?? 0) - 0.5) < 1e-12)
})

test('logarithmic in: the fade in rises 40 dB to full, and the fade out is its power complement', () => {
  const { a, b } = run('log-in')
  assert.ok(a && b)
  // Fade in: 10^(2 (u - 1)), starting from silence at the first point of a fade that starts at the range start.
  assert.deepEqual(
    b.slice(0, 9).map((p) => p.frame),
    [0, 6, 12, 18, 24, 30, 36, 42, 49],
  )
  assert.equal(b[0].y, 0)
  assert.ok(Math.abs(b[1].y - 10 ** -1.75) < 1e-12)
  assert.ok(Math.abs(b[4].y - 0.1) < 1e-12)
  assert.equal(b[8].y, 1)
  // Fade out: sqrt(1 - fade in squared), placed from the frame the fade starts at.
  assert.deepEqual(
    a.slice(1, 10).map((p) => p.frame),
    [50, 56, 62, 68, 74, 80, 86, 92, 99],
  )
  assert.equal(a[1].y, 1)
  assert.ok(Math.abs(a[5].y - Math.sqrt(0.99)) < 1e-12)
  assert.equal(a[9].y, 0)
})

test('logarithmic out: the fade out falls 40 dB to silence, and the fade in is its power complement', () => {
  const { a, b } = run('log-out')
  assert.ok(a && b)
  assert.deepEqual(
    a.slice(1, 10).map((p) => p.frame),
    [50, 56, 62, 68, 74, 80, 86, 92, 99],
  )
  assert.equal(a[1].y, 1)
  assert.ok(Math.abs(a[2].y - 10 ** -0.25) < 1e-12)
  assert.ok(Math.abs(a[5].y - 0.1) < 1e-12)
  assert.equal(a[9].y, 0)
  assert.equal(b[0].y, 0)
  assert.ok(Math.abs(b[4].y - Math.sqrt(0.99)) < 1e-12)
  assert.equal(b[8].y, 1)
})

test('a curve has 15 segments a second of overlap, from 8 to 30, and a point at each end of them', () => {
  const long = createBlock('a', 0, 48000 * 3)
  const sine = (end: number) => crossfadeEnvelopes([{ track: 0, block: long }], 0, end, 'sine', RATE).get(long)
  assert.equal(sine(48000 * 3)?.length, 31)
  // 14 segments over a second, and the block's own end point past the range.
  assert.equal(sine(48000)?.length, 15 + 1)
  assert.equal(sine(1000)?.length, 9 + 1)
})

test('a fade in is scaled by the envelope at its last overlapping frame, a fade out at its first', () => {
  const half = [
    { frame: 0, y: 0.5 },
    { frame: 99, y: 0.5 },
  ]
  const { a, b } = run('linear', { ...A, volumeEnvelope: half }, { ...B, volumeEnvelope: half })
  near(a, [
    [0, 0.5],
    [50, 0.5],
    [99, 0],
  ])
  near(b, [
    [0, 0],
    [49, 0.5],
    [99, 0.5],
  ])
})

test('points inside the faded span go, the ones outside stay', () => {
  const shaped = [
    { frame: 0, y: 1 },
    { frame: 20, y: 0.4 },
    { frame: 60, y: 0.7 },
    { frame: 99, y: 1 },
  ]
  const { a } = run('linear', { ...A, volumeEnvelope: shaped })
  // The fade scales by the envelope where it starts: 0.4 + 30 / 40 * 0.3.
  near(a, [
    [0, 1],
    [20, 0.4],
    [50, 0.625],
    [99, 0],
  ])
})

test('a block that spans the range fades by the edge the range is nearer, and keeps its end point', () => {
  const long = createBlock('a', 0, 200)
  const out = crossfadeEnvelopes([{ track: 0, block: long }], 50, 100, 'linear', RATE)
  // The range starts 50 frames from the block's start and ends 100 from its end, so the block fades in.
  near(out.get(long), [
    [0, 1],
    [50, 0],
    [99, 1],
    [199, 1],
  ])
})

test('blocks the range does not touch are left out, and no range or one frame gives nothing', () => {
  const far = createBlock('c', 300, 50)
  assert.equal(crossfadeEnvelopes([{ track: 2, block: far }], 50, 100, 'linear', RATE).size, 0)
  assert.equal(crossfadeEnvelopes([{ track: 0, block: A }], 50, 51, 'linear', RATE).size, 0)
  assert.equal(crossfadeEnvelopes([], 50, 100, 'linear', RATE).size, 0)
})

test('blocks on one track share a direction: this pair is nearer the range end, so both fade out', () => {
  const first = createBlock('a', 0, 60)
  const second = createBlock('b', 60, 60)
  const out = crossfadeEnvelopes(
    [
      { track: 0, block: first },
      { track: 0, block: second },
    ],
    50,
    100,
    'linear',
    RATE,
  )
  // Their span is frames 0..119: the range start is 50 from its start and the range end 20 from its end, so both
  // fade out.
  assert.equal(out.get(first)?.at(-1)?.y, 1 - 9 / 49)
  assert.equal(out.get(second)?.[0].y, 1 - 10 / 50)
})

test('the input blocks and their envelopes are left alone', () => {
  const block = { ...A, volumeEnvelope: [{ frame: 0, y: 1 }] }
  run('sine', block)
  assert.deepEqual(block.volumeEnvelope, [{ frame: 0, y: 1 }])
})
