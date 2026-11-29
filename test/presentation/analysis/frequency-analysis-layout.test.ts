import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FA_ID, frequencyAnalysisLayout } from '../../../src/presentation/analysis/frequency-analysis-layout.ts'
import type { FaBase } from '../../../src/presentation/analysis/frequency-analysis-layout.ts'

const base: FaBase = {
  linear: { w: 80, h: 16 },
  holdLabel: { w: 30 },
  advanced: { w: 60, h: 16 },
  view: { w: 120 },
  fftLabel: { w: 44 },
  fftSize: { w: 63 },
  refLabel: { w: 51 },
  reference: { w: 35 },
  dbfs: { w: 27 },
}
const at = (width: number, height: number, advanced: boolean, bigNotes = true) =>
  frequencyAnalysisLayout({ width, height, advanced, bigNotes, base })

test('the hold buttons, Advanced and Scan keep to the top and bottom right', () => {
  const l = at(453, 315, false)
  assert.deepEqual(l.rects.get(FA_ID.holds[3]), { x: 435, y: 4, w: 14, h: 16 })
  assert.deepEqual(l.rects.get(FA_ID.holds[0]), { x: 387, y: 4, w: 14, h: 16 })
  assert.deepEqual(l.rects.get(FA_ID.advanced), { x: 389, y: 295, w: 60, h: 16 })
  assert.deepEqual(l.rects.get(FA_ID.scan), { x: 325, y: 295, w: 60, h: 16 })
  const bigger = at(753, 515, false)
  assert.equal(bigger.rects.get(FA_ID.advanced)?.x, 689)
  assert.equal(bigger.rects.get(FA_ID.advanced)?.y, 495)
})

test('without Advanced the view list and the readouts sit under the graph', () => {
  const l = at(453, 315, false)
  assert.deepEqual(l.rects.get(FA_ID.view), { x: 4, y: 289, w: 120, h: 21 })
  assert.deepEqual(l.rects.get(FA_ID.hover), { x: 6, y: 269, w: 216, h: 14 })
  assert.deepEqual(l.rects.get(FA_ID.peak), { x: 230, y: 269, w: 217, h: 14 })
  assert.deepEqual(l.graph, { x: 5, y: 23, w: 408, h: 222 })
  assert.deepEqual(l.rulerY, { x: 413, y: 23, w: 35, h: 222 })
  assert.deepEqual(l.rulerX, { x: 5, y: 245, w: 408, h: 17 })
  for (const id of [FA_ID.fftSize, FA_ID.window, FA_ID.reference, FA_ID.copy]) assert.ok(l.hidden.has(id))
})

test('the graph grows with the window', () => {
  const a = at(453, 315, false)
  const b = at(653, 515, false)
  assert.equal(b.graph.w - a.graph.w, 200)
  assert.equal(b.graph.h - a.graph.h, 200)
})

test('a very wide window puts the readouts and the view list on the Scan row', () => {
  const l = at(900, 400, false)
  assert.equal(l.rects.get(FA_ID.view)?.y, l.rects.get(FA_ID.scan)!.y - 2)
  assert.equal(l.rects.get(FA_ID.hover)?.y, 400 - 4 - 17)
  assert.equal(l.graph.y + l.graph.h + 22, 400 - 4 - 18)
})

test('Advanced adds the reference row and the FFT row above the view list', () => {
  const l = at(453, 315, true)
  assert.deepEqual(l.rects.get(FA_ID.refLabel), { x: 4, y: 295, w: 51, h: 16 })
  assert.deepEqual(l.rects.get(FA_ID.reference), { x: 59, y: 295, w: 35, h: 16 })
  assert.deepEqual(l.rects.get(FA_ID.dbfs), { x: 98, y: 297, w: 27, h: 16 })
  assert.deepEqual(l.rects.get(FA_ID.copy), { x: 129, y: 295, w: 100, h: 16 })
  assert.equal(l.rects.get(FA_ID.fftSize)?.y, 269)
  assert.deepEqual(l.rects.get(FA_ID.fftLabel), { x: 150, y: 272, w: 44, h: 22 })
  assert.deepEqual(l.rects.get(FA_ID.view), { x: 4, y: 269, w: 120, h: 21 })
  assert.equal(l.hidden.has(FA_ID.fftSize), false)
})

test('the note label centres above the graph and hides in a narrow window or without Show Big Notes', () => {
  const l = at(453, 315, false)
  assert.deepEqual(l.rects.get(FA_ID.note), { x: 176, y: 1, w: 100, h: 21 })
  assert.equal(l.hidden.has(FA_ID.note), false)
  assert.equal(at(280, 315, false).hidden.has(FA_ID.note), true)
  assert.equal(at(453, 315, false, false).hidden.has(FA_ID.note), true)
})

test('a narrow window stacks the readouts and moves Copy next to Scan', () => {
  const l = at(260, 315, true)
  const hover = l.rects.get(FA_ID.hover)!
  const peak = l.rects.get(FA_ID.peak)!
  assert.ok(hover.y < peak.y)
  assert.equal(hover.w, 256 - 8)
  assert.equal(l.rects.get(FA_ID.copy)?.x, 4)
})

test('every control stays inside the client area at the smallest sizes', () => {
  for (const advanced of [false, true]) {
    for (const [w, h] of [
      [150, 140],
      [300, 200],
      [453, 315],
      [800, 600],
    ]) {
      const l = at(w, h, advanced)
      assert.ok(l.graph.w > 0, `graph width at ${w}x${h}`)
      for (const [id, b] of l.rects) {
        if (id === FA_ID.graph || b.w <= 0) continue
        assert.ok(b.x >= 0 && b.x + b.w <= w + 1, `control ${id} x at ${w}x${h}`)
      }
    }
  }
})
