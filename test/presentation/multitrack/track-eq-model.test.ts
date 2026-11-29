import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultTrackEq } from '../../../src/domain/track-eq.ts'
import { controlKind } from '../../../src/presentation/dialog-layout.ts'
import {
  TRACK_EQ_ID as ID,
  TRACK_EQ_TEMPLATE,
  eqText,
  gainBar,
  gainFromBar,
  graphX,
  graphY,
  hzBar,
  hzFromBar,
  hzMax,
  responseCurve,
} from '../../../src/presentation/multitrack/track-eq-model.ts'

const kind = (id: number) => controlKind(TRACK_EQ_TEMPLATE.controls.find((c) => c[1] === id)!)

test('the template holds each control once, with a graph, six bars and a Flat button', () => {
  const ids = TRACK_EQ_TEMPLATE.controls.map((c) => c[1]).filter((id) => id !== 65535)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(kind(ID.graph), 'frame')
  for (const b of [ID.low, ID.mid, ID.high]) {
    assert.equal(kind(b.gainBar), 'scroll')
    assert.equal(kind(b.hzBar), 'scroll')
    assert.equal(kind(b.gain), 'edit')
    assert.equal(kind(b.hz), 'edit')
    assert.equal(kind(b.q), 'edit')
  }
  assert.equal(kind(ID.low.band), 'check')
  assert.equal(kind(ID.high.band), 'check')
  assert.equal(kind(ID.flat), 'push')
  for (const c of TRACK_EQ_TEMPLATE.controls) {
    assert.ok(c[2] + c[4] <= TRACK_EQ_TEMPLATE.w && c[3] + c[5] <= TRACK_EQ_TEMPLATE.h, String(c[1]))
  }
})

test('the gain bar counts tenths of a dB from -32 to 32', () => {
  assert.equal(gainBar(0), 0)
  assert.equal(gainBar(-6.54), -65)
  assert.equal(gainBar(99), 320)
  assert.equal(gainBar(-99), -320)
  assert.equal(gainFromBar(-65), -6.5)
})

test('the frequency bar is a log scale from 20 Hz to 0.49 times the rate', () => {
  assert.equal(hzMax(48000), 23520)
  assert.equal(hzBar(20, 48000), 0)
  assert.equal(hzBar(1, 48000), 0)
  assert.equal(hzBar(23520, 48000), 1000)
  assert.equal(hzBar(99999, 48000), 1000)
  assert.equal(hzFromBar(0, 48000), 20)
  assert.equal(hzFromBar(1000, 48000), 23520)
  assert.equal(hzFromBar(2000, 48000), 23520)
  const mid = hzFromBar(500, 48000)
  assert.ok(Math.abs(mid - Math.sqrt(20 * 23520)) < 0.1)
  assert.equal(hzBar(mid, 48000), 500)
})

test('eqText shows up to two decimals', () => {
  assert.equal(eqText(0.33), '0.33')
  assert.equal(eqText(160), '160')
  assert.equal(eqText(13.637), '13.64')
  assert.equal(eqText(-0), '0')
})

test('the graph maps 20 Hz and +36 dB to its top left, and holds values inside the box', () => {
  assert.equal(graphX(20, 48000, 200), 0)
  assert.equal(graphX(23520, 48000, 200), 199)
  assert.equal(graphX(5, 48000, 200), 0)
  assert.equal(graphY(36, 101), 0)
  assert.equal(graphY(0, 101), 50)
  assert.equal(graphY(-90, 101), 100)
})

test('responseCurve is flat for a flat EQ and follows the bands', () => {
  assert.deepEqual(responseCurve(defaultTrackEq(), 48000, 4), [0, 0, 0, 0])
  const curve = responseCurve({ ...defaultTrackEq(), lowGainDb: 12, highGainDb: -12 }, 48000, 100)
  assert.equal(curve.length, 100)
  assert.ok(curve[0] > 11 && curve[99] < -11)
  assert.deepEqual(responseCurve(defaultTrackEq(), 48000, 1), [0])
})
