import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DELAY_FLAT_Y,
  FEEDBACK_FLAT_Y,
  MIX_PERCENT,
  STEREO_MS,
  addGraphPoint,
  delayMsAt,
  delayTickYs,
  delayYForMs,
  feedbackPercentAt,
  flatGraph,
  graphSeconds,
  hzFromCycles,
  hzFromPeriod,
  loopCycles,
  loopPeriod,
  mixShares,
  moveGraphPoint,
  removeGraphPoint,
} from '../../../src/presentation/dialogs/dyndelay.ts'

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('the delay graph runs from 2 samples at y 0 to the top ms at y 10000, on a log scale', () => {
  near(delayMsAt(0, 50, 48000), 2000 / 48000)
  near(delayMsAt(10000, 50, 48000), 50)
  near(delayMsAt(5000, 50, 48000), (2 * Math.sqrt(1200)) / 48)
  near(delayMsAt(10000, 80, 48000), 50)
  near(delayMsAt(10000, 20, 44100), 20)
})

test('delayYForMs inverts delayMsAt, and the ticks fall inside the graph', () => {
  near(delayYForMs(delayMsAt(3210, 50, 48000), 50, 48000), 3210, 1e-6)
  const ys = delayTickYs(50, 48000)
  assert.ok(ys.length > 0)
  for (const t of ys) assert.ok(t.y >= 0 && t.y <= 10000)
  assert.ok(ys.some((t) => t.ms === 10))
})

test('feedback is y / 100 percent, and the Flat buttons use 4414 and 5000', () => {
  assert.equal(feedbackPercentAt(6036), 60.36)
  assert.equal(DELAY_FLAT_Y, 4414)
  assert.equal(FEEDBACK_FLAT_Y, 5000)
  assert.deepEqual(flatGraph(4414), [
    { x: 0, y: 4414 },
    { x: 10000, y: 4414 },
  ])
})

test('the mix is the delayed share and the original takes the rest', () => {
  assert.deepEqual([MIX_PERCENT.min, MIX_PERCENT.max], [0, 100])
  assert.deepEqual(mixShares(30), { original: '70 %', delayed: '30 %' })
  assert.ok(STEREO_MS.min < 0 && STEREO_MS.max > 0)
})

test('Period and Total Cycles convert to and from the loop frequency', () => {
  assert.equal(loopPeriod(0.1), 10)
  near(loopCycles(0.1, 25), 2.5)
  assert.equal(hzFromPeriod(4), 0.25)
  assert.equal(hzFromCycles(5, 10), 0.5)
  assert.equal(hzFromPeriod(0), null)
  assert.equal(hzFromCycles(-1, 10), null)
  assert.equal(hzFromCycles(1, 0), null)
})

test('the graph spans the selection, or one period when looping', () => {
  assert.equal(graphSeconds(false, 0.5, 12), 12)
  assert.equal(graphSeconds(true, 0.5, 12), 2)
})

test('points stay whole graph units, ends keep their x, and two points remain', () => {
  const pts = flatGraph(5000)
  const added = addGraphPoint(pts, { x: 2500.4, y: 12000 })
  assert.deepEqual(added.points[1], { x: 2500, y: 10000 })
  assert.equal(addGraphPoint(pts, { x: 0, y: 10 }).index, -1)
  const moved = moveGraphPoint(added.points, 0, { x: 300, y: -5 })
  assert.deepEqual(moved.points[0], { x: 0, y: 0 })
  assert.deepEqual(removeGraphPoint(added.points, 0), added.points)
  assert.equal(removeGraphPoint(added.points, 1).length, 2)
})
