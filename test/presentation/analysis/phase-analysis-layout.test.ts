import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PA_ID, phaseAnalysisLayout } from '../../../src/presentation/analysis/phase-analysis-layout.ts'

const base = { samplesLabel: { w: 42 }, samples: { w: 66 } }
const at = (width: number, height: number, showDraw = false) => phaseAnalysisLayout({ width, height, showDraw, base })

test('the plot takes the window less the rulers and the bottom row', () => {
  const l = at(393, 289)
  assert.deepEqual(l.graph, { x: 5, y: 5, w: 348, h: 234 })
  assert.deepEqual(l.rulerY, { x: 353, y: 5, w: 35, h: 234 })
  assert.deepEqual(l.rulerX, { x: 5, y: 239, w: 348, h: 17 })
  assert.deepEqual(l.frame, { x: 4, y: 4, w: 385, h: 255 })
  const bigger = at(693, 589)
  assert.equal(bigger.graph.w - l.graph.w, 300)
  assert.equal(bigger.graph.h - l.graph.h, 300)
})

test('the Samples label and list keep to the bottom right', () => {
  const l = at(393, 289)
  assert.deepEqual(l.rects.get(PA_ID.samples), { x: 323, y: 263, w: 66, h: 21 })
  assert.deepEqual(l.rects.get(PA_ID.samplesLabel), { x: 276, y: 265, w: 42, h: 21 })
  assert.equal(at(593, 289).rects.get(PA_ID.samples)?.x, 523)
})

test('Normalize and the mode list fill the bottom row from the left up to their widest', () => {
  const l = at(393, 289)
  assert.deepEqual(l.rects.get(PA_ID.normalize), { x: 5, y: 264, w: 62, h: 19 })
  assert.deepEqual(l.rects.get(PA_ID.mode), { x: 71, y: 263, w: 80, h: 21 })
  assert.equal(l.hidden.has(PA_ID.draw), true)
  const draw = at(393, 289, true).rects.get(PA_ID.draw)
  assert.deepEqual(draw, { x: 155, y: 264, w: 38, h: 19 })
})

test('a narrow window drops the mode list and then Normalize', () => {
  const narrow = at(200, 200)
  assert.equal(narrow.hidden.has(PA_ID.normalize), false)
  assert.equal(narrow.hidden.has(PA_ID.mode), true)
  const tiny = at(130, 200)
  assert.equal(tiny.hidden.has(PA_ID.normalize), true)
})
