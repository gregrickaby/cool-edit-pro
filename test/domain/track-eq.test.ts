import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  createTrackEqState,
  defaultTrackEq,
  designTrackEq,
  holdTrackEq,
  isFlatTrackEq,
  processTrackEq,
  trackEqResponseDb,
  type TrackEq,
  type TrackEqSection,
} from '../../src/domain/track-eq.ts'

interface Case {
  name: string
  rate: number
  eq: TrackEq
  splits: number[]
  /** Each band's a1, a2, b0, b1, b2: low, mid, high. */
  coefficients: number[]
  flags: number
  used: Pick<TrackEq, 'lowHz' | 'highHz' | 'midHz' | 'midQ' | 'lowQ' | 'highQ'>
  output: string[]
}

// Reference output of Cool Edit's Track EQ.
const doc: { inputs: Record<string, string[]>; cases: Case[] } = JSON.parse(
  readFileSync(new URL('./track-eq-cases.json', import.meta.url), 'utf8'),
)

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const sectionArray = (s: TrackEqSection) => [s.a1, s.a2, s.b0, s.b1, s.b2]

for (const c of doc.cases) {
  test(`Track EQ matches Cool Edit: ${c.name}`, () => {
    const design = designTrackEq(c.eq, c.rate)
    assert.deepEqual(
      [...sectionArray(design.low), ...sectionArray(design.mid), ...sectionArray(design.high)],
      c.coefficients,
    )
    const flags =
      (design.low.on ? 1 : 0) |
      (design.mid.on ? 2 : 0) |
      (design.high.on ? 4 : 0) |
      (design.low.secondOrder ? 8 : 0) |
      (design.high.secondOrder ? 16 : 0)
    assert.equal(flags, c.flags)
    const [inL, inR] = doc.inputs[String(c.rate)].map(floats)
    const left = inL.slice()
    const right = inR.slice()
    const state = createTrackEqState()
    let from = 0
    for (const n of c.splits) {
      processTrackEq(design, state, left, right, from, from + n)
      from += n
    }
    const [wantL, wantR] = c.output.map(floats)
    assert.deepEqual(Array.from(left), Array.from(wantL))
    assert.deepEqual(Array.from(right), Array.from(wantR))
  })
}

test('defaultTrackEq has Cool Edit’s defaults and is flat', () => {
  const eq = defaultTrackEq()
  assert.deepEqual(eq, {
    lowHz: 160,
    lowGainDb: 0,
    lowQ: 1,
    lowBand: false,
    midHz: 2500,
    midGainDb: 0,
    midQ: 0.33,
    highHz: 7000,
    highGainDb: 0,
    highQ: 1,
    highBand: false,
  })
  assert.equal(isFlatTrackEq(eq), true)
  assert.equal(isFlatTrackEq({ ...eq, lowGainDb: 5e-7, midGainDb: -9e-7 }), true)
  assert.equal(isFlatTrackEq({ ...eq, highGainDb: 0.5 }), false)
})

test('designTrackEq does not change the settings it is given', () => {
  const eq = { ...defaultTrackEq(), midGainDb: 6, midQ: 0, lowGainDb: 3e-7 }
  designTrackEq(eq, 44100)
  assert.equal(eq.midQ, 0)
  assert.equal(eq.lowGainDb, 3e-7)
})

test('a split run stays close to one run', () => {
  const eq = { ...defaultTrackEq(), lowGainDb: 4, midGainDb: -6, highGainDb: 8, lowBand: true }
  const design = designTrackEq(eq, 48000)
  const [inL, inR] = doc.inputs['48000'].map(floats)
  const oneL = inL.slice()
  const oneR = inR.slice()
  processTrackEq(design, createTrackEqState(), oneL, oneR)
  const l = inL.slice()
  const r = inR.slice()
  const state = createTrackEqState()
  processTrackEq(design, state, l, r, 0, 1000)
  processTrackEq(design, state, l, r, 1000, 3000)
  for (let i = 0; i < l.length; i++) {
    // Cool Edit stores each band's state as float32 between calls, where one run keeps the left channel's in a
    // register. The 160 Hz low band's poles sit near z = 1 and turn that rounding into a few 1e-4 here; the
    // reference cases above match Cool Edit's own split run exactly.
    assert.ok(Math.abs(l[i] - oneL[i]) < 5e-4 && Math.abs(r[i] - oneR[i]) < 5e-4, `frame ${i}`)
  }
})

test('trackEqResponseDb gives the band gains at their frequencies', () => {
  const flat = defaultTrackEq()
  assert.equal(trackEqResponseDb(flat, 44100, 1000), 0)
  const mid = { ...flat, midGainDb: 12, midQ: 2, midHz: 1000 }
  assert.ok(Math.abs(trackEqResponseDb(mid, 44100, 1000) - 12) < 0.01)
  assert.ok(Math.abs(trackEqResponseDb(mid, 44100, 20)) < 0.1)
  const low = { ...flat, lowGainDb: -9 }
  assert.ok(Math.abs(trackEqResponseDb(low, 48000, 5) + 9) < 0.05)
  assert.ok(Math.abs(trackEqResponseDb(low, 48000, 160) + 4.5) < 0.1)
  const high = { ...flat, highGainDb: 6 }
  assert.ok(Math.abs(trackEqResponseDb(high, 48000, 23900) - 6) < 0.1)
})

test('holdTrackEq holds gains to ±32 dB, frequencies to 20 Hz..0.49 × rate and Q to 0.01..100', () => {
  const eq = holdTrackEq(
    {
      ...defaultTrackEq(),
      lowGainDb: -50,
      highGainDb: 40,
      lowHz: 5,
      highHz: 30000,
      midQ: 0,
      highQ: 500,
      lowBand: true,
    },
    44100,
  )
  assert.equal(eq.lowGainDb, -32)
  assert.equal(eq.highGainDb, 32)
  assert.equal(eq.lowHz, 20)
  assert.equal(eq.highHz, 44100 * 0.49)
  assert.equal(eq.midQ, 0.01)
  assert.equal(eq.highQ, 100)
  assert.equal(eq.lowBand, true)
})

test('holdTrackEq reads a value that is not a finite number as the default', () => {
  const eq = holdTrackEq({ ...defaultTrackEq(), lowHz: Number.NaN, midGainDb: Infinity }, 48000)
  assert.deepEqual(eq, defaultTrackEq())
})
