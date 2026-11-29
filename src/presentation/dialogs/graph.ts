// A graph drawn on a template's STATIC frame canvas: grid, curve, control points, and dragging.
// The math is in `graph-math.ts`. Colors come from the `--graph-*` and `--axis-*` tokens.

import { nearestIndex, pxToValue, valueToPx } from './graph-math.ts'
import type { Axis, Pt } from './graph-math.ts'

export interface Gutter {
  left: number
  right: number
  top: number
  bottom: number
}

export interface GraphOptions {
  x: Axis
  y: Axis
  /** Grid line values. */
  xTicks: () => number[]
  yTicks: () => number[]
  xLabel?: (v: number) => string
  yLabel?: (v: number) => string
  /** Space around the plot for tick labels, in px. */
  gutter?: Partial<Gutter>
}

export interface Scene {
  /** The curve, in value space. Drawn as a line. */
  curve?: readonly Pt[]
  /** A dotted guide line, in value space. */
  guide?: readonly Pt[]
  /** Control points, in value space. */
  points?: readonly Pt[]
}

/** What dragging does. The caller keeps the points and returns them from `points()`. */
export interface GraphInteraction {
  points(): readonly Pt[]
  /** Moves a point and returns its index afterwards, which changes when the points are re-sorted. */
  move(index: number, to: Pt): number
  /** Adds a point where the user pressed on empty graph. Returns its index, or -1 to refuse. */
  add?(at: Pt): number
  remove?(index: number): void
  /** The user pressed on an existing point. */
  press?(index: number): void
  /** The value under the pointer, or null once it leaves. */
  hover?(at: Pt | null): void
}

const HIT_RADIUS_PX = 7
const POINT_PX = 5

function token(el: Element, name: string, fallback: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback
}

export class GraphCanvas {
  #canvas: HTMLCanvasElement
  #o: GraphOptions
  #w: number
  #h: number
  #scene: Scene = {}

  constructor(canvas: HTMLCanvasElement, o: GraphOptions) {
    this.#canvas = canvas
    this.#o = o
    // The template sets the canvas attributes to the frame's size in CSS px. The CSS keeps that size.
    this.#w = canvas.width
    this.#h = canvas.height
    canvas.style.touchAction = 'none'
  }

  /** Changes the axes, ticks, or labels. Call `draw` after. */
  configure(o: Partial<GraphOptions>): void {
    this.#o = { ...this.#o, ...o }
  }

  get axes(): { x: Axis; y: Axis } {
    return { x: this.#o.x, y: this.#o.y }
  }

  /** The plot area inside the gutters, in CSS px. */
  get plot(): { x: number; y: number; w: number; h: number } {
    const g = { left: 0, right: 0, top: 0, bottom: 0, ...this.#o.gutter }
    return { x: g.left, y: g.top, w: this.#w - g.left - g.right, h: this.#h - g.top - g.bottom }
  }

  toPx(p: Pt): Pt {
    const r = this.plot
    return { x: valueToPx(this.#o.x, p.x, r.x, r.w), y: valueToPx(this.#o.y, p.y, r.y, r.h, true) }
  }

  toValue(px: Pt): Pt {
    const r = this.plot
    return { x: pxToValue(this.#o.x, px.x, r.x, r.w), y: pxToValue(this.#o.y, px.y, r.y, r.h, true) }
  }

  draw(scene: Scene = this.#scene): void {
    this.#scene = scene
    const c = this.#canvas
    const dpr = Math.max(1, (c.ownerDocument?.defaultView ?? window).devicePixelRatio || 1)
    const bw = Math.round(this.#w * dpr)
    const bh = Math.round(this.#h * dpr)
    if (c.width !== bw || c.height !== bh) {
      c.width = bw
      c.height = bh
    }
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const r = this.plot
    const bg = token(c, '--graph-bg', '#000')
    const grid = token(c, '--graph-grid', '#0a6a0a')
    const curve = token(c, '--graph-curve', '#3a8cff')
    const dot = token(c, '--graph-point', '#fff')
    const gutterBg = token(c, '--axis-bg', '#394349')
    const ink = token(c, '--axis-ink', '#dee5de')
    ctx.fillStyle = gutterBg
    ctx.fillRect(0, 0, this.#w, this.#h)
    ctx.fillStyle = bg
    ctx.fillRect(r.x, r.y, r.w, r.h)

    ctx.save()
    ctx.beginPath()
    ctx.rect(r.x, r.y, r.w, r.h)
    ctx.clip()
    ctx.lineWidth = 1
    ctx.strokeStyle = grid
    ctx.beginPath()
    for (const v of this.#o.xTicks()) {
      const x = Math.round(valueToPx(this.#o.x, v, r.x, r.w)) + 0.5
      ctx.moveTo(x, r.y)
      ctx.lineTo(x, r.y + r.h)
    }
    for (const v of this.#o.yTicks()) {
      const y = Math.round(valueToPx(this.#o.y, v, r.y, r.h, true)) + 0.5
      ctx.moveTo(r.x, y)
      ctx.lineTo(r.x + r.w, y)
    }
    ctx.stroke()
    if (scene.guide?.length) this.#line(ctx, scene.guide, '#808080', [2, 3])
    if (scene.curve?.length) this.#line(ctx, scene.curve, curve, [])
    ctx.fillStyle = dot
    for (const p of scene.points ?? []) {
      const q = this.toPx(p)
      ctx.fillRect(Math.round(q.x - POINT_PX / 2), Math.round(q.y - POINT_PX / 2), POINT_PX, POINT_PX)
    }
    ctx.restore()

    ctx.fillStyle = ink
    ctx.font = token(c, '--axis-font', '11px sans-serif')
    ctx.textBaseline = 'middle'
    if (this.#o.xLabel && (this.#o.gutter?.bottom ?? 0) > 0) {
      ctx.textAlign = 'center'
      for (const v of this.#o.xTicks()) {
        const x = valueToPx(this.#o.x, v, r.x, r.w)
        if (x > 8 && x < this.#w - 8) ctx.fillText(this.#o.xLabel(v), x, r.y + r.h + (this.#o.gutter?.bottom ?? 0) / 2)
      }
    }
    if (this.#o.yLabel && (this.#o.gutter?.right ?? 0) > 0) {
      ctx.textAlign = 'center'
      for (const v of this.#o.yTicks()) {
        const y = valueToPx(this.#o.y, v, r.y, r.h, true)
        if (y > 5 && y < r.y + r.h - 5) ctx.fillText(this.#o.yLabel(v), r.x + r.w + (this.#o.gutter?.right ?? 0) / 2, y)
      }
    }
  }

  #line(ctx: CanvasRenderingContext2D, pts: readonly Pt[], color: string, dash: number[]): void {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.25
    ctx.setLineDash(dash)
    ctx.beginPath()
    pts.forEach((p, i) => {
      const q = this.toPx(p)
      if (i === 0) ctx.moveTo(q.x, q.y)
      else ctx.lineTo(q.x, q.y)
    })
    ctx.stroke()
    ctx.setLineDash([])
  }

  #local(e: PointerEvent | MouseEvent): Pt {
    const b = this.#canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - b.left) * this.#w) / (b.width || this.#w),
      y: ((e.clientY - b.top) * this.#h) / (b.height || this.#h),
    }
  }

  /** Lets the user press, drag, add (press on empty graph), and remove (double-click) points. Returns an undo function. */
  interact(it: GraphInteraction): () => void {
    const c = this.#canvas
    let active = -1
    const hit = (p: Pt) =>
      nearestIndex(
        it.points().map((q) => this.toPx(q)),
        p.x,
        p.y,
        HIT_RADIUS_PX,
      )
    const inPlot = (p: Pt) => {
      const r = this.plot
      return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      const p = this.#local(e)
      let i = hit(p)
      if (i >= 0) it.press?.(i)
      else if (it.add && inPlot(p)) i = it.add(this.toValue(p))
      if (i < 0) return
      active = i
      c.setPointerCapture(e.pointerId)
      e.preventDefault()
    }
    const move = (e: PointerEvent) => {
      const p = this.#local(e)
      it.hover?.(inPlot(p) ? this.toValue(p) : null)
      if (active < 0) return
      active = it.move(active, this.toValue(p))
    }
    const up = () => {
      active = -1
    }
    const leave = () => it.hover?.(null)
    const dbl = (e: MouseEvent) => {
      const i = hit(this.#local(e))
      if (i >= 0) it.remove?.(i)
    }
    c.style.pointerEvents = 'auto'
    c.style.touchAction = 'none'
    c.addEventListener('pointerdown', down)
    c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('pointerleave', leave)
    c.addEventListener('dblclick', dbl)
    return () => {
      c.removeEventListener('pointerdown', down)
      c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up)
      c.removeEventListener('pointercancel', up)
      c.removeEventListener('pointerleave', leave)
      c.removeEventListener('dblclick', dbl)
    }
  }
}
