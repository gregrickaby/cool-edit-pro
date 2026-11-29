// Where the Phase Analysis window puts its controls at a given size, after Cool Edit's resize rules:
// the plot takes the window less a ruler on the right and one below, and the Samples label and list keep to the
// bottom right corner, with Normalize, the mode list and Draw filling the bottom row from the left as far as they fit.

import { FA_COMBO_H, FA_RULER_X_H, FA_RULER_Y_W } from './frequency-analysis-layout.ts'
import type { Box } from './frequency-analysis-layout.ts'

export const PA_ID = { samplesLabel: 3281, samples: 3089, graph: 308, normalize: 2040, draw: 3126, mode: 2021 } as const

/** The sizes the controls have in the template, in pixels. */
export interface PaBase {
  samplesLabel: { w: number }
  samples: { w: number }
}

export interface PaInput {
  width: number
  height: number
  /** Whether Allow Drawing shows the Draw button. */
  showDraw: boolean
  base: PaBase
}

export interface PaLayout {
  rects: Map<number, Box>
  hidden: Set<number>
  graph: Box
  rulerX: Box
  rulerY: Box
  frame: Box
}

/** The smallest client size the app keeps. */
export const PA_MIN_WIDTH = 200
export const PA_MIN_HEIGHT = 120

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h })

export function phaseAnalysisLayout(input: PaInput): PaLayout {
  const { width: w, height: h, base } = input
  const rects = new Map<number, Box>()
  const hidden = new Set<number>()
  const rowTop = h - FA_COMBO_H
  const graph = box(5, 5, w - 45, h - 55)
  rects.set(PA_ID.graph, graph)

  const samples = box(w - base.samples.w - 4, rowTop - 5, base.samples.w, FA_COMBO_H)
  rects.set(PA_ID.samples, samples)
  rects.set(
    PA_ID.samplesLabel,
    box(w - base.samples.w - base.samplesLabel.w - 9, rowTop - 3, base.samplesLabel.w, FA_COMBO_H),
  )

  let avail = w - base.samples.w - base.samplesLabel.w - 18
  let x = 0
  if (avail < 25) hidden.add(PA_ID.normalize)
  else {
    const nw = Math.min(avail, 62)
    rects.set(PA_ID.normalize, box(5, rowTop - 4, nw, FA_COMBO_H - 2))
    x = nw + 4
    avail -= 4 + nw
  }
  if (avail < 39) hidden.add(PA_ID.mode)
  else {
    const mw = Math.min(avail, 80)
    rects.set(PA_ID.mode, box(x + 5, rowTop - 5, mw, FA_COMBO_H))
    x += 4 + mw
    avail -= 4 + mw
  }
  if (avail < 25 || !input.showDraw) hidden.add(PA_ID.draw)
  else rects.set(PA_ID.draw, box(x + 5, rowTop - 4, Math.min(avail, 38), FA_COMBO_H - 2))

  return {
    rects,
    hidden,
    graph,
    rulerX: box(graph.x, graph.y + graph.h, graph.w, FA_RULER_X_H),
    rulerY: box(graph.x + graph.w, graph.y, FA_RULER_Y_W, graph.h),
    frame: box(4, 4, w - 8, h - 34),
  }
}
