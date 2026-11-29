// Draws one of the analysis windows' rulers (Cool Edit's RulerCtrlClass) on a canvas: the face, dotted tick marks,
// labels and the caption at both ends. The ticks come from `ruler-model.ts`.

import { logRulerTicks, rulerTicks } from './ruler-model.ts'
import type { RulerKind, RulerTick } from './ruler-model.ts'

/** The ruler font, Arial at 9 pixels as Cool Edit's. */
export const RULER_FONT = '9px Arial, Helvetica, sans-serif'
const LINE_HEIGHT = 11

/** A box in the dialog body's pixels. */
export interface PlacedBox {
  x: number
  y: number
  w: number
  h: number
}

/** Moves and sizes an element of the dialog body, and a canvas's pixels with it. */
export function placeBox(el: HTMLElement, b: PlacedBox): void {
  el.style.left = `${b.x}px`
  el.style.top = `${b.y}px`
  el.style.width = `${b.w}px`
  el.style.height = `${b.h}px`
  if (el instanceof HTMLCanvasElement) {
    el.width = Math.max(1, b.w)
    el.height = Math.max(1, b.h)
  }
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** The ruler colours from the page's tokens. */
export function rulerColours(): RulerColours {
  return { face: css('--face'), ink: css('--ink'), light: css('--face-hi'), shadow: css('--face-shadow') }
}

export interface RulerView {
  start: number
  end: number
  kind: RulerKind
  caption: string
}

export interface RulerColours {
  face: string
  ink: string
  light: string
  shadow: string
}

/** The ticks of a ruler at the canvas's length, measuring text with its own context. */
export function rulerTicksFor(
  ctx: CanvasRenderingContext2D,
  view: RulerView,
  vertical: boolean,
  length: number,
): RulerTick[] {
  ctx.font = RULER_FONT
  const spec = {
    ...view,
    length,
    vertical,
    measure: (text: string) => (vertical ? LINE_HEIGHT : ctx.measureText(text).width),
  }
  return view.kind === 'log' ? logRulerTicks(spec) : rulerTicks(spec)
}

/** Strokes a ruler into its canvas. Returns the ticks so the graph can draw its grid on the same lines. */
export function drawRuler(
  canvas: HTMLCanvasElement,
  view: RulerView,
  vertical: boolean,
  colours: RulerColours,
): RulerTick[] {
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  const w = canvas.width
  const h = canvas.height
  const ticks = rulerTicksFor(ctx, view, vertical, vertical ? h : w)
  ctx.fillStyle = colours.face
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = colours.shadow
  ctx.beginPath()
  if (vertical) {
    ctx.moveTo(w - 0.5, 0)
    ctx.lineTo(w - 0.5, h)
    ctx.moveTo(0, h - 0.5)
    ctx.lineTo(w, h - 0.5)
  } else {
    ctx.moveTo(0, h - 0.5)
    ctx.lineTo(w, h - 0.5)
    ctx.moveTo(w - 0.5, 0)
    ctx.lineTo(w - 0.5, h)
  }
  ctx.stroke()
  ctx.strokeStyle = colours.light
  ctx.beginPath()
  ctx.moveTo(0.5, 0)
  ctx.lineTo(0.5, h)
  ctx.moveTo(0, 0.5)
  ctx.lineTo(w, 0.5)
  ctx.stroke()
  ctx.font = RULER_FONT
  ctx.fillStyle = colours.ink
  ctx.strokeStyle = colours.ink
  ctx.setLineDash([])
  ctx.beginPath()
  for (const t of ticks) {
    const p = Math.round(t.pos) + 0.5
    const len = t.major ? 6 : 3
    if (vertical) {
      ctx.moveTo(1, p)
      ctx.lineTo(1 + len, p)
    } else {
      ctx.moveTo(p, 1)
      ctx.lineTo(p, 1 + len)
    }
  }
  ctx.stroke()
  ctx.textBaseline = 'middle'
  for (const t of ticks) {
    if (t.label === null) continue
    if (vertical) {
      ctx.textAlign = 'left'
      ctx.fillText(t.label, 9, t.pos)
    } else {
      ctx.textAlign = 'center'
      ctx.fillText(t.label, t.pos, 11)
    }
  }
  if (view.caption) {
    if (vertical) {
      ctx.textAlign = 'left'
      ctx.fillText(view.caption, 9, LINE_HEIGHT / 2 + 1)
      ctx.fillText(view.caption, 9, h - LINE_HEIGHT / 2 - 1)
    } else {
      ctx.textAlign = 'left'
      ctx.fillText(view.caption, 3, 11)
      ctx.textAlign = 'right'
      ctx.fillText(view.caption, w - 3, 11)
    }
  }
  return ticks
}
