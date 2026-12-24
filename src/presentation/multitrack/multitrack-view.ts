// The Multitrack View's wave area: the tracks and their blocks on a canvas, the time ruler under them, the overview
// bar above and the track ruler to the right. Left-click selects a block (Ctrl adds), right-drag moves one, Shift
// holds it to its time, and a double-click on an empty part of a track selects the track's blocks, as in Cool Edit.
// With envelope editing on, a left-press on a shown envelope grabs its nearest point, or adds one on the line, and a
// drag moves it; a point dragged off the block is removed.

import type { EnvelopeKind, Multitrack, RulerTargets } from '../../application/multitrack.ts'
import { FILE_DRAG_TYPE } from '../organizer/organizer-model.ts'
import {
  addEnvelopePoint,
  envelopeEnds,
  moveEnvelopePoint,
  removeEnvelopePoint,
} from '../../domain/multitrack-envelope.ts'
import {
  createBlock,
  DEFAULT_BLOCK_HUE,
  envelopeCurve,
  groupHue,
  sessionFrames,
  type BlockRef,
  type EnvelopePoint,
  type WaveBlock,
} from '../../domain/multitrack.ts'
import {
  trackPitch,
  TRACK_SEPARATOR,
  blockColors,
  blockLabel,
  blockRect,
  envelopePointAt,
  envelopePx,
  envelopeYAt,
  lanes,
  maxScroll,
  rulerTicksNear,
  sessionExtent,
  trackAt,
  trackTop,
  typedSelection,
} from './multitrack-view-model.ts'
import type { LiveTake } from '../edit-view/live-take.ts'
import { viewPeaks } from '../edit-view/peak-pyramid.ts'
import { liveBlockPeaks, liveBlocks, type LiveBlock } from './live-blocks.ts'
import {
  clampView,
  fitView,
  DEFAULT_CUSTOM_FPS,
  edgeView,
  formatTimeAs,
  type TimeFormat,
  overviewStartAt,
  overviewThumb,
  rulerLabel,
  sampleToX,
  drawPlayhead,
  sizeDiffers,
  type DrawnSize,
  timeTickOrigin,
  timeTickStepSamples,
  viewFromRange,
  type SelectionField,
  xToSample,
  zoomAt,
  type View,
} from '../waveform.ts'

export interface MultitrackViewElements {
  tracks: HTMLCanvasElement
  ruler: HTMLCanvasElement
  overview: HTMLCanvasElement
  /** The track ruler, with each track's number. */
  numbers: HTMLCanvasElement
  /** The transparent canvas over the tracks, with the playhead on it. */
  playhead: HTMLCanvasElement
}

/** A take being recorded: drawn as one growing block on each armed track. `takeRate` is the take's sample rate. */
export interface LiveSource {
  take: LiveTake
  takeRate: number
}

export interface MultitrackViewOptions {
  multitrack: Multitrack
  elements: MultitrackViewElements
  /** Called after the selection, the current track, the cursor, a block or the vertical scroll changes. */
  changed: () => void
  /** The session frame playing now, or null when stopped. */
  playhead?: () => number | null
  /** Called after each draw, to show the cursor, selection and view in the deck. */
  drawn?: () => void
  /** Called when a right-click on a block ends without moving it, to show the block menu there. */
  blockMenu?: (e: MouseEvent) => void
  /** Called on a right-click on the time ruler, to show its menu there. */
  rulerMenu?: (e: MouseEvent) => void
  /** The envelope toggles to start with. */
  envelopes?: EnvelopeDisplay
  /** Called when a file dragged from the Files tab is dropped on a track, with the frame under the pointer. */
  dropFile?: (id: string, track: number, frame: number) => void
  /** True while a take records. The tracks ignore presses then, even with live drawing off. */
  recording?: () => boolean
  /**
   * True while an effect, a mixdown or a converting insert holds the session. The tracks ignore presses and dropped
   * files then.
   */
  busy?: () => boolean
}

// While a take records, the view pages so the record point sits this far in from the left, as a share of the view.
const LIVE_PAGE_LEAD = 0.1

// A block snaps to another block's edge within this many pixels.
const SNAP_PX = 8
// A right-press moves the block once the pointer has gone this far. A left-drag selects a time range while the pointer
// is at least this far left or right of the press.
const DRAG_PX = 3
// Far above the float error of a pixel position that went to a frame and back, and far below a pixel.
const DRAG_TOLERANCE_PX = 0.001
// A press this close to an envelope point grabs it, or this close to the line adds one.
const ENVELOPE_HIT_PX = 3
// The side of the square drawn on each envelope point while editing.
const HANDLE_PX = 5
// An inner point dragged this far above the block's top or below its bottom is removed.
const REMOVE_PX = 35

/** Which envelopes show, and whether a left-press edits them. */
export interface EnvelopeDisplay {
  volume: boolean
  pan: boolean
  edit: boolean
}

const ENVELOPES: readonly { kind: EnvelopeKind; key: 'volumeEnvelope' | 'panEnvelope'; flat: number; color: string }[] =
  [
    { kind: 'volume', key: 'volumeEnvelope', flat: 1, color: '--mt-env-volume' },
    { kind: 'pan', key: 'panEnvelope', flat: 0.5, color: '--mt-env-pan' },
  ]

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

function sizeCanvas(c: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1
  const r = c.getBoundingClientRect()
  const w = Math.max(1, Math.round(r.width * dpr))
  const h = Math.max(1, Math.round(r.height * dpr))
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  }
  const g = c.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { g, w: r.width, h: r.height }
}

interface Drag {
  ref: BlockRef
  pointerId: number
  x0: number
  y0: number
  /** The block's start and track when the press began. */
  start: number
  track: number
  moving: boolean
}

interface EnvelopeDrag {
  block: WaveBlock
  kind: EnvelopeKind
  pointerId: number
  /** The points when the drag began, with the dragged one at `index`. */
  points: EnvelopePoint[]
  index: number
  /** The block's top and height on the canvas, without the scroll. */
  top: number
  height: number
  /** How far below the point the press was, so the point keeps that offset from the pointer. */
  grabDy: number
}

export class MultitrackView {
  readonly #m: Multitrack
  readonly #el: MultitrackViewElements
  readonly #changed: () => void
  readonly #playhead: () => number | null
  readonly #drawn: () => void
  readonly #blockMenu: (e: MouseEvent) => void
  readonly #rulerMenu: (e: MouseEvent) => void
  #timeFormat: TimeFormat = 'decimal'
  #customFps = DEFAULT_CUSTOM_FPS
  #view: View = { start: 0, spp: 1 }
  #fitted = false
  #scrollPx = 0
  #width = 1
  #height = 1
  #pitch = trackPitch(0)
  #drag: Drag | null = null
  #envDrag: EnvelopeDrag | null = null
  /** A left-drag selecting a time range from `anchor`. `pressFrame` is the frame under the press, before snapping. */
  #rangeDrag: { pointerId: number; anchor: number; pressFrame: number } | null = null
  #envelopes: EnvelopeDisplay = { volume: false, pan: false, edit: false }
  #frame = 0
  // The track canvas's size and the pixel ratio of the last full draw, or null before the first one.
  #lastDraw: DrawnSize | null = null
  #live: LiveSource | null = null
  #recording: () => boolean
  #busy: () => boolean
  // Frames of room past the take, fixed when it starts, so zooming out stays bounded.
  #liveRoom = 0
  // A scroll or zoom during the take stops the view following it.
  #liveHeld = false

  constructor(o: MultitrackViewOptions) {
    this.#m = o.multitrack
    this.#recording = o.recording ?? (() => false)
    this.#busy = o.busy ?? (() => false)
    this.#el = o.elements
    this.#changed = o.changed
    this.#drawn = o.drawn ?? (() => {})
    this.#blockMenu = o.blockMenu ?? (() => {})
    this.#rulerMenu = o.rulerMenu ?? (() => {})
    if (o.envelopes) this.#envelopes = { ...o.envelopes }
    this.#playhead = o.playhead ?? (() => null)
    const { tracks, overview, numbers } = this.#el
    tracks.addEventListener('pointerdown', (e) => this.#down(e))
    tracks.addEventListener('pointermove', (e) => this.#move(e))
    tracks.addEventListener('pointerup', (e) => this.#up(e))
    tracks.addEventListener('pointercancel', (e) => this.#up(e))
    tracks.addEventListener('dblclick', (e) => this.#double(e))
    tracks.addEventListener('contextmenu', (e) => e.preventDefault())
    const dropFile = o.dropFile
    if (dropFile) {
      tracks.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types.includes(FILE_DRAG_TYPE) || this.#hit(e).track < 0) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      })
      tracks.addEventListener('drop', (e) => {
        const id = e.dataTransfer?.getData(FILE_DRAG_TYPE)
        const { track, frame } = this.#hit(e)
        if (!id || track < 0) return
        e.preventDefault()
        dropFile(id, track, this.#snapped(frame))
      })
    }
    this.#el.ruler.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.#rulerMenu(e)
    })
    tracks.addEventListener('wheel', (e) => this.#wheel(e), { passive: false })
    numbers.addEventListener('wheel', (e) => this.#wheel(e), { passive: false })
    this.#bindDragScroll(overview, (dx) => this.#scrollToThumb(dx))
    this.#bindDragScroll(numbers, (_, dy) => this.scrollTracks(-dy))
    new ResizeObserver(() => this.render()).observe(tracks)
  }

  /** The tracks scrolled up by this many pixels, which the track controls follow. */
  /** A track's height with its separator, in px. */
  get pitch(): number {
    return this.#pitch
  }

  get scrollPx(): number {
    return this.#scrollPx
  }

  get #extent(): number {
    const base = sessionExtent(sessionFrames(this.#m.session), this.#m.session.sampleRate)
    const point = this.#recordPoint()
    return point === null ? base : Math.max(base, point + this.#liveRoom)
  }

  /** Draws a take as it records, as a block on each armed track, or stops with null. Nothing enters the session. */
  setLive(live: LiveSource | null): void {
    this.#live = live
    this.#liveHeld = false
    this.#liveRoom = live ? this.#view.spp * this.#width : 0
    this.render()
  }

  // The blocks the take will make, from the session as it is now.
  #liveBlocks(): LiveBlock[] {
    const live = this.#live
    if (!live) return []
    const { tracks, sampleRate } = this.#m.session
    return liveBlocks({ tracks, cursor: this.#m.cursor, range: this.#m.range, sampleRate }, live.take, live.takeRate)
  }

  // The frame the take has reached: the furthest end of its blocks, or null with no block.
  #recordPoint(): number | null {
    const blocks = this.#liveBlocks()
    return blocks.length ? Math.max(...blocks.map((b) => b.start + b.length)) : null
  }

  // Pages the view ahead when the record point leaves it, unless the user took the view.
  #followLive(w: number) {
    const point = this.#recordPoint()
    if (point === null || this.#liveHeld) return
    const v = this.#view
    if (point > v.start + w * v.spp || point < v.start)
      this.#view = { start: point - LIVE_PAGE_LEAD * w * v.spp, spp: v.spp }
  }

  get #taking(): boolean {
    return this.#live !== null || this.#recording()
  }

  #manualView() {
    if (this.#live) this.#liveHeld = true
  }

  /** Scrolls the tracks by `dy` pixels, held to the first and last track. */
  scrollTracks(dy: number): void {
    const max = maxScroll(this.#m.session.tracks.length, this.#pitch, this.#height)
    const next = Math.min(max, Math.max(0, this.#scrollPx + dy))
    if (next === this.#scrollPx) return
    this.#scrollPx = next
    this.render()
    this.#changed()
  }

  get envelopes(): EnvelopeDisplay {
    return { ...this.#envelopes }
  }

  /** Shows or hides the volume and pan envelopes, and turns envelope editing on or off. */
  setEnvelopes(d: Partial<EnvelopeDisplay>): void {
    this.#envelopes = { ...this.#envelopes, ...d }
    this.render()
  }

  /** The session frames on screen. */
  visible(): { start: number; end: number } {
    return { start: Math.round(this.#view.start), end: Math.round(this.#view.start + this.#width * this.#view.spp) }
  }

  /** Applies a time, in frames, typed into a Sel box (`sel`) or a View box (`view`). */
  typeTime(kind: 'sel' | 'view', field: SelectionField, frames: number): void {
    // A typed selection would move where the take lands.
    if (kind === 'sel' && this.#taking) return
    if (kind === 'view') this.#manualView()
    const m = this.#m
    if (kind === 'sel') {
      const next = typedSelection(field, frames, m.range, m.cursor)
      m.range = next.range
      m.cursor = next.cursor
      this.#changed()
    } else {
      const v = this.#view
      const begin = v.start
      const extent = this.#extent
      const next =
        field === 'begin'
          ? clampView({ start: frames, spp: v.spp }, extent, this.#width)
          : viewFromRange(begin, field === 'end' ? frames : begin + frames, this.#width, extent)
      if (next) this.#view = next
    }
    this.render()
  }

  /** Sets the time format the ruler's ticks, labels and snap steps use, and the frame rate Custom Frames counts. */
  setTimeFormat(format: TimeFormat, customFps: number): void {
    this.#timeFormat = format
    this.#customFps = customFps
    this.render()
  }

  /** Zooms by `factor` (below 1 zooms in) around the middle of the view. */
  zoom(factor: number): void {
    this.#manualView()
    this.#view = zoomAt(this.#view, factor, this.#width / 2, this.#extent, this.#width)
    this.render()
  }

  /** Shows the time range with a margin of 5% each side. */
  zoomToRange(): void {
    const r = this.#m.range
    if (!r) return
    this.#manualView()
    const pad = (r.end - r.start) * 0.05
    this.#view = clampView(
      { start: r.start - pad, spp: (r.end - r.start + 2 * pad) / this.#width },
      this.#extent,
      this.#width,
    )
    this.render()
  }

  /** Zooms in on the left or right edge of the time range. */
  zoomToEdge(edge: 'left' | 'right'): void {
    const r = this.#m.range
    if (!r) return
    this.#manualView()
    this.#view = edgeView(this.#view, edge === 'left' ? r.start : r.end, this.#extent, this.#width)
    this.render()
  }

  /** Shows the whole session. */
  fit(): void {
    this.#manualView()
    this.#view = fitView(this.#extent, this.#width)
    this.render()
  }

  /** Draws on the next animation frame. */
  render(): void {
    if (this.#frame) return
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0
      this.#draw()
    })
  }

  /**
   * Draws a playback frame: only the playhead line, at once. Asks for a full draw during a take, before the first one,
   * or once the tracks' size or the pixel ratio differs from the last one.
   */
  renderFrame(): void {
    const last = this.#lastDraw
    const tracks = this.#el.tracks
    if (this.#live || !last || sizeDiffers(tracks.getBoundingClientRect(), window.devicePixelRatio || 1, last))
      return this.render()
    this.#drawPlayhead()
  }

  #drawPlayhead() {
    const { g, w, h } = sizeCanvas(this.#el.playhead)
    drawPlayhead(g, w, h, this.#view, this.#playhead(), css('--play'))
  }

  #draw() {
    const { g, w, h } = sizeCanvas(this.#el.tracks)
    this.#width = w
    this.#height = h
    const pitch = trackPitch(h)
    if (pitch !== this.#pitch) {
      // The same track stays at the top when the tracks change height.
      this.#scrollPx = Math.round((this.#scrollPx / this.#pitch) * pitch)
      this.#pitch = pitch
    }
    if (!this.#fitted && w > 1) {
      this.#fitted = true
      this.#view = fitView(this.#extent, w)
    }
    this.#followLive(w)
    this.#view = clampView(this.#view, this.#extent, w)
    this.#scrollPx = Math.min(this.#scrollPx, maxScroll(this.#m.session.tracks.length, this.#pitch, h))
    this.#drawTracks(g, w, h)
    this.#drawRuler()
    this.#drawOverview()
    this.#drawNumbers()
    this.#drawPlayhead()
    const { width, height } = this.#el.tracks
    this.#lastDraw = { width, height, dpr: window.devicePixelRatio || 1 }
    this.#drawn()
  }

  #visibleTracks(h: number): number[] {
    const first = Math.max(0, Math.floor(this.#scrollPx / this.#pitch))
    const last = Math.min(this.#m.session.tracks.length - 1, Math.floor((this.#scrollPx + h) / this.#pitch))
    const out: number[] = []
    for (let t = first; t <= last; t++) out.push(t)
    return out
  }

  #drawTracks(g: CanvasRenderingContext2D, w: number, h: number) {
    const m = this.#m
    g.fillStyle = css('--mt-track')
    g.fillRect(0, 0, w, h)
    const area = this.#pitch - TRACK_SEPARATOR
    const live = new Map(this.#liveBlocks().map((b) => [b.track, b]))
    // Armed tracks share a take, so each take channel's peaks are worked out once a frame.
    const livePeaks = new Map<string, Float32Array>()
    for (const t of this.#visibleTracks(h)) {
      const top = trackTop(t, this.#scrollPx, this.#pitch)
      g.fillStyle = css(t === m.currentTrack ? '--mt-track-current' : '--mt-track')
      g.fillRect(0, top, w, area)
      g.fillStyle = css('--mt-sep-light')
      g.fillRect(0, top + area, w, 1)
      g.fillStyle = css('--mt-sep-dark')
      g.fillRect(0, top + this.#pitch - 1, w, 1)
      for (const b of m.session.tracks[t].blocks) this.#drawBlock(g, b, t, w)
      const taking = live.get(t)
      if (taking) this.#drawLiveBlock(g, taking, w, livePeaks)
    }
    if (m.range) {
      const x0 = Math.round(sampleToX(this.#view, m.range.start))
      const x1 = Math.round(sampleToX(this.#view, m.range.end))
      g.fillStyle = css('--mt-sel')
      g.fillRect(x0, 0, Math.max(1, x1 - x0), h)
    }
    const x = Math.round(sampleToX(this.#view, m.cursor)) + 0.5
    if (x >= 0 && x <= w) {
      g.strokeStyle = css('--cursor')
      g.setLineDash([2, 2])
      g.beginPath()
      g.moveTo(x, 0)
      g.lineTo(x, h)
      g.stroke()
      g.setLineDash([])
    }
  }

  #drawBlock(g: CanvasRenderingContext2D, b: WaveBlock, track: number, w: number) {
    const r = blockRect(b, track, this.#view, this.#scrollPx, this.#pitch)
    const x0 = Math.max(0, Math.floor(r.x))
    const x1 = Math.min(w, Math.ceil(r.x + r.w))
    if (x1 <= x0) return
    const colors = blockColors(
      b.group ? groupHue(this.#m.session, b.group) : b.hue,
      this.#m.selected.includes(b),
      b.mute,
    )
    g.save()
    const data = this.#m.sourceChannels(b.source) ?? []
    this.#drawBlockBody(g, r, x0, x1, b.start - b.offset, colors, data.length, (i, view, cols) =>
      viewPeaks(data[i], view, cols),
    )
    this.#drawEnvelopes(g, b, r.y, r.h, x0, x1)
    this.#drawLabel(g, b, r.x, r.y)
    g.restore()
  }

  // The block being recorded on an armed track: the take's levels in the colours of a new, selected block.
  #drawLiveBlock(g: CanvasRenderingContext2D, b: LiveBlock, w: number, cache: Map<string, Float32Array>) {
    const live = this.#live
    if (!live) return
    const r = blockRect(createBlock('', b.start, b.length), b.track, this.#view, this.#scrollPx, this.#pitch)
    const x0 = Math.max(0, Math.floor(r.x))
    const x1 = Math.min(w, Math.ceil(r.x + r.w))
    if (x1 <= x0) return
    const rate = this.#m.session.sampleRate
    const colors = blockColors(DEFAULT_BLOCK_HUE, true, false)
    g.save()
    this.#drawBlockBody(g, r, x0, x1, b.start, colors, b.channels.length, (i, view, cols) => {
      const ch = b.channels[i]
      const key = `${ch}:${view.start}:${view.spp}:${cols}:${b.length}`
      let peaks = cache.get(key)
      if (!peaks) {
        peaks = liveBlockPeaks(live.take, live.takeRate, rate, ch, view, cols, b.length)
        cache.set(key, peaks)
      }
      return peaks
    })
    g.restore()
  }

  /**
   * Fills a block's rectangle between columns `x0` and `x1`: background, then each lane's wave from `peaksOf(lane, view,
   * columns)`, where `view` counts frames from the source's start, which sits at session frame `origin`.
   */
  #drawBlockBody(
    g: CanvasRenderingContext2D,
    r: { x: number; y: number; h: number },
    x0: number,
    x1: number,
    origin: number,
    colors: ReturnType<typeof blockColors>,
    channels: number,
    peaksOf: (lane: number, view: View, cols: number) => Float32Array,
  ) {
    g.beginPath()
    g.rect(x0, r.y, x1 - x0, r.h)
    g.clip()
    g.fillStyle = colors.background
    g.fillRect(x0, r.y, x1 - x0, r.h)
    const cols = x1 - x0
    const peakView = { start: Math.max(0, xToSample(this.#view, x0) - origin), spp: this.#view.spp }
    for (const [i, lane] of lanes(r.h, channels).entries()) {
      const top = r.y + lane.top
      const half = (lane.height - 1) / 2
      const mid = top + half
      g.fillStyle = colors.line
      g.fillRect(x0, Math.round(mid), cols, 1)
      g.fillStyle = colors.wave
      const peaks = peaksOf(i, peakView, cols)
      for (let c = 0; c < cols; c++) {
        const lo = peaks[c * 2]
        const hi = peaks[c * 2 + 1]
        if (!(hi >= lo)) continue
        const y = mid - hi * half
        g.fillRect(x0 + c, y, 1, Math.max(1, (hi - lo) * half))
      }
      g.fillStyle = colors.dark
      g.fillRect(x0, top + lane.height - 1, cols, 1)
    }
    g.fillStyle = colors.line
    g.fillRect(Math.round(r.x), r.y, 1, r.h)
  }

  #drawEnvelopes(g: CanvasRenderingContext2D, b: WaveBlock, top: number, height: number, x0: number, x1: number) {
    for (const env of ENVELOPES) {
      if (!this.#envelopes[env.kind]) continue
      const points = b[env.key]
      const curve = envelopeCurve(points, env.flat, env.kind === 'volume' ? b.volumeSplines : b.panSplines)
      const color = env.color
      for (const [dy, style] of [
        [1, '#000000'],
        [0, css(color)],
      ] as const) {
        g.strokeStyle = style
        g.beginPath()
        for (let x = x0; x <= x1; x++) {
          const frame = xToSample(this.#view, x) - b.start
          const y = top + envelopePx(curve(frame), height) + dy + 0.5
          if (x === x0) g.moveTo(x, y)
          else g.lineTo(x, y)
        }
        g.stroke()
      }
      if (!this.#envelopes.edit) continue
      g.fillStyle = css(color)
      g.strokeStyle = '#000000'
      for (const p of envelopeEnds(points, b.length, env.flat)) {
        const x = Math.round(sampleToX(this.#view, b.start + p.frame))
        const y = top + envelopePx(p.y, height)
        const half = (HANDLE_PX - 1) / 2
        g.fillRect(x - half, y - half, HANDLE_PX, HANDLE_PX)
        g.strokeRect(x - half - 0.5, y - half - 0.5, HANDLE_PX + 1, HANDLE_PX + 1)
      }
    }
  }

  #drawLabel(g: CanvasRenderingContext2D, b: WaveBlock, x: number, y: number) {
    g.font = css('--mt-font')
    g.textBaseline = 'top'
    const lines = [this.#m.sourceName(b.source), blockLabel(b)].filter(Boolean)
    const left = Math.max(0, x) + 3
    lines.forEach((text, i) => {
      const ty = y + 2 + i * 14
      g.fillStyle = '#000000'
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ])
        g.fillText(text, left + dx, ty + dy)
      g.fillStyle = '#ffffff'
      g.fillText(text, left, ty)
    })
  }

  #drawRuler() {
    const view = this.#view
    const sr = this.#m.session.sampleRate
    const { g, w, h } = sizeCanvas(this.#el.ruler)
    g.fillStyle = css('--axis-bg')
    g.fillRect(0, 0, w, h)
    const tempo = this.#m.tempo
    const step = timeTickStepSamples(this.#timeFormat, view.spp, sr, 80, this.#customFps, tempo)
    const origin = timeTickOrigin(this.#timeFormat, sr, tempo)
    const first = origin + Math.floor((view.start - origin) / step) * step
    const last = xToSample(view, w)
    g.strokeStyle = css('--axis-tick')
    g.fillStyle = css('--axis-ink')
    g.font = css('--axis-font')
    g.textAlign = 'center'
    g.textBaseline = 'bottom'
    g.beginPath()
    for (let n = 0, t = first; t <= last; n++, t = first + n * step) {
      const x = Math.round(sampleToX(view, t)) + 0.5
      g.moveTo(x, 0)
      g.lineTo(x, 5)
      const minor = Math.round(sampleToX(view, t + step / 2)) + 0.5
      g.moveTo(minor, 0)
      g.lineTo(minor, 3)
      if (x >= 16 && x <= w - 16) {
        const label =
          this.#timeFormat === 'bars'
            ? rulerLabel('bars', t, sr, step, this.#customFps, tempo)
            : formatTimeAs(this.#timeFormat, t, sr, this.#customFps)
        g.fillText(label, x, h - 2)
      }
    }
    g.stroke()
  }

  #drawOverview() {
    const { g, w, h } = sizeCanvas(this.#el.overview)
    g.fillStyle = css('--overview-track')
    g.fillRect(0, 0, w, h)
    const t = overviewThumb(this.#view, this.#extent, this.#width, w)
    g.fillStyle = css('--overview')
    g.fillRect(Math.round(t.x), 1, Math.max(1, Math.round(t.w)), h - 2)
  }

  #drawNumbers() {
    const { g, w, h } = sizeCanvas(this.#el.numbers)
    g.fillStyle = css('--axis-bg')
    g.fillRect(0, 0, w, h)
    g.fillStyle = css('--axis-ink')
    g.font = css('--axis-font')
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    for (const t of this.#visibleTracks(h)) {
      const top = trackTop(t, this.#scrollPx, this.#pitch)
      g.fillText(String(t + 1), w / 2, top + (this.#pitch - TRACK_SEPARATOR) / 2)
    }
  }

  /** The ruler ticks near a frame at the ruler's current step, for the active ruler snapping. */
  readonly #ruler: RulerTargets = (frame) => {
    const mode = this.#m.rulerSnap
    if (!mode) return []
    const rate = this.#m.session.sampleRate
    const tempo = this.#m.tempo
    const step = timeTickStepSamples(this.#timeFormat, this.#view.spp, rate, 80, this.#customFps, tempo)
    return rulerTicksNear(frame, step, mode, timeTickOrigin(this.#timeFormat, rate, tempo))
  }

  #snapped(frame: number): number {
    return this.#m.snapCursor(frame, SNAP_PX * this.#view.spp, this.#ruler)
  }

  #hit(e: PointerEvent | MouseEvent): { track: number; frame: number; index: number } {
    const r = this.#el.tracks.getBoundingClientRect()
    const track = trackAt(e.clientY - r.top, this.#scrollPx, this.#m.session.tracks.length, this.#pitch)
    const frame = Math.max(0, Math.round(xToSample(this.#view, e.clientX - r.left)))
    return { track, frame, index: track < 0 ? -1 : this.#m.blockAt(track, frame) }
  }

  #down(e: PointerEvent) {
    // A press while a take records would move where it lands, so the tracks ignore it.
    if (this.#taking || this.#busy()) return
    const { track, frame, index } = this.#hit(e)
    if (track < 0) return
    const m = this.#m
    const plain = e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey
    if (index >= 0 && plain && this.#envelopes.edit && this.#grabEnvelope(e, track, index)) return
    // Touch has no right button, so a finger moves the block it lands on.
    const moves = e.button === 2 || (e.pointerType === 'touch' && index >= 0)
    if (index >= 0) {
      const b = m.session.tracks[track].blocks[index]
      if (!moves || !m.selected.includes(b)) m.select({ track, index }, e.button === 0 && (e.ctrlKey || e.metaKey))
      else m.currentTrack = track
    } else if (e.button === 0) {
      m.select(null)
      m.currentTrack = track
    }
    if (e.button === 0 && !moves && !e.ctrlKey && !e.metaKey) {
      const at = this.#snapped(frame)
      m.cursor = at
      m.setRange(at, at)
      const pressFrame = xToSample(this.#view, e.clientX - this.#el.tracks.getBoundingClientRect().left)
      this.#rangeDrag = { pointerId: e.pointerId, anchor: at, pressFrame }
      this.#el.tracks.setPointerCapture(e.pointerId)
    }
    if (moves && index >= 0) {
      const b = m.session.tracks[track].blocks[index]
      this.#drag = {
        ref: { track, index },
        pointerId: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        start: b.start,
        track,
        moving: false,
      }
      this.#el.tracks.setPointerCapture(e.pointerId)
    }
    this.render()
    this.#changed()
  }

  /**
   * Starts a drag on the envelope point under the press, or on a point added where the press is on a line, as Cool
   * Edit does: points first, volume before pan, then the nearest line. False when no envelope is near.
   */
  #grabEnvelope(e: PointerEvent, track: number, index: number): boolean {
    const b = this.#m.session.tracks[track].blocks[index]
    const r = blockRect(b, track, this.#view, this.#scrollPx, this.#pitch)
    const box = this.#el.tracks.getBoundingClientRect()
    const x = e.clientX - box.left
    const y = e.clientY - box.top
    const xOf = (f: number) => sampleToX(this.#view, b.start + f)
    const yOf = (v: number) => r.y + envelopePx(v, r.h)
    const shown = ENVELOPES.filter((env) => this.#envelopes[env.kind])
    const pointsOf = (env: (typeof ENVELOPES)[number]) => envelopeEnds(b[env.key], b.length, env.flat)
    let grab: { env: (typeof ENVELOPES)[number]; points: EnvelopePoint[]; next: EnvelopePoint[]; at: number } | null =
      null
    for (const env of shown) {
      const points = pointsOf(env)
      const at = envelopePointAt(points, xOf, yOf, x, y, ENVELOPE_HIT_PX)
      if (at >= 0) {
        grab = { env, points, next: points, at }
        break
      }
    }
    if (!grab) {
      const frame = xToSample(this.#view, x) - b.start
      let best = ENVELOPE_HIT_PX
      for (const env of shown) {
        const points = pointsOf(env)
        const curve = envelopeCurve(points, env.flat, env.kind === 'volume' ? b.volumeSplines : b.panSplines)
        const d = Math.abs(yOf(curve(frame)) - y)
        if (d > best) continue
        const added = addEnvelopePoint(points, frame, curve(frame))
        if (!added) continue
        best = d
        grab = { env, points, next: added.points, at: added.index }
      }
    }
    if (!grab) return false
    const { env, points, next, at } = grab
    this.#m.beginEnvelopeEdit(b, env.kind)
    if (next !== points) this.#m.setEnvelope(b, env.kind, next)
    this.#m.select({ track, index })
    this.#envDrag = {
      block: b,
      kind: env.kind,
      pointerId: e.pointerId,
      points: next,
      index: at,
      top: r.y + this.#scrollPx,
      height: r.h,
      grabDy: y - yOf(next[at].y),
    }
    this.#el.tracks.setPointerCapture(e.pointerId)
    this.render()
    this.#changed()
    return true
  }

  #moveEnvelope(e: PointerEvent, d: EnvelopeDrag) {
    const box = this.#el.tracks.getBoundingClientRect()
    const x = e.clientX - box.left
    const y = e.clientY - box.top - (d.top - this.#scrollPx) - d.grabDy
    const b = d.block
    const frame = xToSample(this.#view, x) - b.start
    const end = d.index === 0 || d.index === d.points.length - 1
    const off = !end && (y < -REMOVE_PX || y > d.height + REMOVE_PX)
    const moved = moveEnvelopePoint(d.points, d.index, frame, envelopeYAt(y, d.height))
    this.#m.setEnvelope(b, d.kind, off ? removeEnvelopePoint(moved, d.index) : moved)
    this.render()
    this.#changed()
  }

  #move(e: PointerEvent) {
    const ed = this.#envDrag
    if (ed && e.pointerId === ed.pointerId) return this.#moveEnvelope(e, ed)
    const rd = this.#rangeDrag
    if (rd && e.pointerId === rd.pointerId) {
      const m = this.#m
      const x = e.clientX - this.#el.tracks.getBoundingClientRect().left
      // The press comes back from a frame, so the tolerance keeps float error from turning a move of DRAG_PX into a click.
      const click = Math.abs(x - sampleToX(this.#view, rd.pressFrame)) < DRAG_PX - DRAG_TOLERANCE_PX
      m.setRange(rd.anchor, click ? rd.anchor : this.#snapped(this.#hit(e).frame))
      m.cursor = m.range?.start ?? rd.anchor
      this.render()
      this.#changed()
      return
    }
    const d = this.#drag
    if (!d || e.pointerId !== d.pointerId) return
    if (!d.moving && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_PX) return
    d.moving = true
    const toTrack = Math.floor((d.track * this.#pitch + e.clientY - d.y0 + this.#pitch / 2) / this.#pitch)
    const toStart = e.shiftKey ? d.start : d.start + (e.clientX - d.x0) * this.#view.spp
    d.ref = this.#m.move(d.ref, toTrack, toStart, SNAP_PX * this.#view.spp, this.#ruler)
    this.render()
    this.#changed()
  }

  #up(e: PointerEvent) {
    if (this.#envDrag?.pointerId === e.pointerId) {
      this.#envDrag = null
      this.#m.endEnvelopeEdit()
      if (this.#el.tracks.hasPointerCapture(e.pointerId)) this.#el.tracks.releasePointerCapture(e.pointerId)
      this.#changed()
      return
    }
    if (this.#rangeDrag?.pointerId === e.pointerId) this.#rangeDrag = null
    else if (this.#drag?.pointerId === e.pointerId) {
      const menu = e.button === 2 && !this.#drag.moving
      this.#drag = null
      if (menu) this.#blockMenu(e)
    } else return
    if (this.#el.tracks.hasPointerCapture(e.pointerId)) this.#el.tracks.releasePointerCapture(e.pointerId)
  }

  #double(e: MouseEvent) {
    if (this.#taking || this.#busy()) return
    const { track, index } = this.#hit(e)
    if (track < 0 || index >= 0) return
    const m = this.#m
    const blocks = m.session.tracks[track].blocks
    m.selectBlocks(blocks, e.ctrlKey || e.metaKey)
    m.currentTrack = track
    this.render()
    this.#changed()
  }

  #wheel(e: WheelEvent) {
    e.preventDefault()
    const extent = this.#extent
    if (e.ctrlKey || e.metaKey) {
      this.#manualView()
      const x = e.clientX - this.#el.tracks.getBoundingClientRect().left
      this.#view = zoomAt(this.#view, Math.exp(e.deltaY * 0.01), x, extent, this.#width)
      this.render()
      return
    }
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
      this.#manualView()
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      this.#view = clampView(
        { start: this.#view.start + dx * this.#view.spp, spp: this.#view.spp },
        extent,
        this.#width,
      )
      this.render()
      return
    }
    this.scrollTracks(e.deltaY)
  }

  #scrollToThumb(x: number) {
    this.#manualView()
    const w = this.#el.overview.getBoundingClientRect().width
    const t = overviewThumb(this.#view, this.#extent, this.#width, w)
    const start = overviewStartAt(x - t.w / 2, this.#view.spp, this.#extent, this.#width, w)
    this.#view = clampView({ start, spp: this.#view.spp }, this.#extent, this.#width)
    this.render()
  }

  /** Calls `drag` with the pointer's x in the element on press and move, or with its moves since the last call. */
  #bindDragScroll(el: HTMLElement, drag: (x: number, dy: number) => void) {
    let last: number | null = null
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      el.setPointerCapture(e.pointerId)
      last = e.clientY
      drag(e.clientX - el.getBoundingClientRect().left, 0)
    })
    el.addEventListener('pointermove', (e) => {
      if (last === null) return
      drag(e.clientX - el.getBoundingClientRect().left, e.clientY - last)
      last = e.clientY
    })
    const end = () => (last = null)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }
}
