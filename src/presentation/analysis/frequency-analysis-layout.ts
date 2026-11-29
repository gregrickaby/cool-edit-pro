// Where the Frequency Analysis window puts its controls at a given size. This follows Cool Edit's resize rules: the
// hold buttons, Linear View and Advanced keep to the top and bottom edges, the rows under the graph move with the
// bottom edge, and the graph takes what is left.

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export const FA_ID = {
  linear: 3059,
  holdLabel: 3101,
  holds: [3588, 3589, 3590, 3591],
  hover: 1017,
  peak: 2011,
  view: 3286,
  fftLabel: 3281,
  fftSize: 3089,
  window: 2021,
  refLabel: 3100,
  reference: 3525,
  dbfs: 3099,
  copy: 3593,
  scan: 2040,
  advanced: 3587,
  graph: 308,
  note: 3686,
} as const

/** The sizes the controls have in the template, in pixels. */
export interface FaBase {
  linear: { w: number; h: number }
  holdLabel: { w: number }
  advanced: { w: number; h: number }
  view: { w: number }
  fftLabel: { w: number }
  fftSize: { w: number }
  refLabel: { w: number }
  reference: { w: number }
  dbfs: { w: number }
}

export interface FaInput {
  /** The client size in pixels. */
  width: number
  height: number
  advanced: boolean
  /** Show Big Notes, Cool Edit's flag at +0x298. */
  bigNotes: boolean
  base: FaBase
}

export interface FaLayout {
  /** The controls to place. A control not listed here and not in `hidden` keeps its place. */
  rects: Map<number, Box>
  hidden: Set<number>
  graph: Box
  /** The ruler along the bottom (Hz) and the one on the right (dB). */
  rulerX: Box
  rulerY: Box
  /** The sunken frame round the graph and both rulers, and those round the two readouts. */
  frame: Box
  hoverFrame: Box
  peakFrame: Box
}

/** A closed combo box is this tall. */
export const FA_COMBO_H = 21
/** The thickness of the ruler along the bottom and of the one on the right. */
export const FA_RULER_X_H = 17
export const FA_RULER_Y_W = 35
/** The smallest client size the app keeps. Cool Edit's docking frame sets its own. */
export const FA_MIN_WIDTH = 150
export const FA_MIN_HEIGHT = 140

interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

const box = (left: number, top: number, w: number, h: number): Box => ({ x: left, y: top, w, h })

export function frequencyAnalysisLayout(input: FaInput): FaLayout {
  const { width: w, height: h, advanced, base } = input
  const W = w - 4
  const H = h - 4
  const cbH = base.linear.h
  const rects = new Map<number, Box>()
  const hidden = new Set<number>()
  const put = (id: number, b: Box) => {
    rects.set(id, b)
  }

  // Linear View, the four Hold buttons from the right edge, and the Hold label to their left.
  put(FA_ID.linear, box(4, 4, base.linear.w, cbH))
  let holdLeft = W - 14
  put(FA_ID.holds[3], box(holdLeft, 4, 14, cbH))
  for (const id of [FA_ID.holds[2], FA_ID.holds[1], FA_ID.holds[0]]) {
    holdLeft -= 16
    put(id, box(holdLeft, 4, 14, cbH))
  }
  put(FA_ID.holdLabel, box(holdLeft - 6 - base.holdLabel.w, 6, base.holdLabel.w, cbH))

  // Advanced at the bottom right corner, Scan to its left.
  const adv = box(W - base.advanced.w, H - base.advanced.h, base.advanced.w, base.advanced.h)
  put(FA_ID.advanced, adv)
  const scanTop = adv.y
  let scan = box(adv.x - 64, scanTop, 60, base.advanced.h)
  put(FA_ID.scan, scan)
  const scanLeft0 = scan.x
  let rowBottom = H
  let fftLabelFrame: Edges | null = null

  const r: Edges = { left: scan.x, top: scanTop, right: adv.x - 4, bottom: H }
  const setScanWidth = (width: number) => {
    scan = box(scan.x + scan.w - width, scan.y, width, scan.h)
    put(FA_ID.scan, scan)
  }

  if (!advanced) {
    for (const id of [
      FA_ID.fftLabel,
      FA_ID.fftSize,
      FA_ID.window,
      FA_ID.refLabel,
      FA_ID.reference,
      FA_ID.dbfs,
      FA_ID.copy,
    ])
      hidden.add(id)
  } else {
    let narrowCopy = false
    if (r.left < 145) {
      r.right = scanLeft0 - 4
      r.left = 4
      if (scanLeft0 - 8 < 94) {
        let scanW = scanLeft0 - 42
        r.right = 98
        if (scanW < 37) {
          r.right = scanLeft0 + 19
          scanW = 37
        }
        setScanWidth(scanW)
      }
      put(FA_ID.copy, box(4, r.top, r.right - 4, r.bottom - r.top))
      narrowCopy = true
      r.bottom = r.top - 4
      rowBottom = r.top - 30
      r.top -= 26
    }
    const rowH = r.bottom - r.top
    put(FA_ID.refLabel, box(4, r.top, base.refLabel.w, rowH))
    const editLeft = 4 + base.refLabel.w + 4
    put(FA_ID.reference, box(editLeft, r.top, base.reference.w, rowH))
    const dbfsLeft = editLeft + base.reference.w + 4
    put(FA_ID.dbfs, box(dbfsLeft, r.top + 2, base.dbfs.w, rowH))
    const refEnd = dbfsLeft + base.dbfs.w
    if (!narrowCopy) {
      const copyLeft = refEnd + 4
      let copyRight = scanLeft0 - 4
      if (copyRight - copyLeft > 100) copyRight = refEnd + 104
      if (copyRight - copyLeft < 94) {
        const cw = copyRight - copyLeft
        copyRight = refEnd + 98
        let scanW = 60 - 94 + cw
        if (scanW < 37) {
          copyRight = refEnd + 61 + scanW
          scanW = 37
        }
        setScanWidth(scanW)
      }
      put(FA_ID.copy, box(copyLeft, r.top, copyRight - copyLeft, rowH))
      rowBottom = r.top - 4
    }

    // FFT Size and the window list, on their own row.
    const room = W - 4
    const left0 = room > 374 ? 150 : 4
    const top = rowBottom - 22
    let fftRight: number
    if (base.fftSize.w + 108 + base.fftLabel.w < room) {
      put(FA_ID.fftLabel, box(left0, top + 3, base.fftLabel.w, 22))
      fftLabelFrame = { left: left0, top, right: left0 + base.fftLabel.w, bottom: rowBottom }
      fftRight = left0 + base.fftLabel.w
    } else {
      hidden.add(FA_ID.fftLabel)
      fftRight = left0 - 4
    }
    const fftLeft = fftRight + 4
    put(FA_ID.fftSize, box(fftLeft, top, base.fftSize.w, FA_COMBO_H))
    const winLeft = fftLeft + base.fftSize.w + 4
    const winRight = Math.min(fftLeft + base.fftSize.w + 139, W)
    put(FA_ID.window, box(winLeft, top, winRight - winLeft, FA_COMBO_H))
    if (room <= 374) rowBottom = top - 4
  }

  // The big note, centred above the graph, when there is room.
  const mid = Math.floor(w / 2)
  let noteShown = false
  if (w >= 292) {
    put(FA_ID.note, box(mid - 50, 1, 100, cbH + 5))
    noteShown = true
  }
  if (!noteShown || !input.bigNotes) hidden.add(FA_ID.note)

  // The view list and the two readouts.
  let readTop: number
  const hoverBox: { v: Box } = { v: box(0, 0, 0, 0) }
  const peakBox: { v: Box } = { v: box(0, 0, 0, 0) }
  if (W - 4 < 681 || advanced) {
    rowBottom -= 22
    const y0 = rowBottom
    let viewRight = base.view.w + 4
    if (fftLabelFrame && fftLabelFrame.top === y0 && fftLabelFrame.left !== 0 && fftLabelFrame.left < viewRight)
      viewRight = fftLabelFrame.left - 1
    put(FA_ID.view, box(4, y0, viewRight - 4, FA_COMBO_H))
    if (W - 4 < 300) {
      hoverBox.v = box(6, y0 - 42, W - 8, 14)
      peakBox.v = box(6, y0 - 20, W - 8, 14)
      readTop = y0 - 44
    } else {
      hoverBox.v = box(6, y0 - 20, mid - 10, 14)
      peakBox.v = box(mid + 4, y0 - 20, W - mid - 6, 14)
      readTop = y0 - 22
    }
  } else {
    const viewLeft = scan.x - 4 - base.view.w
    put(FA_ID.view, box(viewLeft, scan.y - 2, base.view.w, FA_COMBO_H))
    const half = Math.floor((viewLeft - 8) / 2)
    hoverBox.v = box(5, H - 17, half - 5, 15)
    peakBox.v = box(half + 7, H - 17, viewLeft - 4 - (half + 6) - 2, 16)
    readTop = H - 18
  }
  if (!advanced && base.view.w + 8 > scanLeft0) hidden.add(FA_ID.view)
  put(FA_ID.hover, hoverBox.v)
  put(FA_ID.peak, peakBox.v)

  // The graph, with the dB ruler on its right and the Hz ruler under it.
  const top = cbH + 7
  const graph = box(5, top, w - 45, readTop - 22 - top)
  put(FA_ID.graph, graph)
  const grow = (b: Box, d: number): Box => box(b.x - d, b.y - d, b.w + 2 * d, b.h + 2 * d)
  return {
    rects,
    hidden,
    graph,
    rulerX: box(graph.x, graph.y + graph.h, graph.w, FA_RULER_X_H),
    rulerY: box(graph.x + graph.w, graph.y, FA_RULER_Y_W, graph.h),
    frame: box(graph.x - 1, graph.y - 1, graph.w + 38, graph.h + 20),
    hoverFrame: grow(hoverBox.v, 2),
    peakFrame: grow(peakBox.v, 2),
  }
}
