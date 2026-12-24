// The wave view: the waveform, amplitude and time rulers, overview scroll bar, time fields, and mouse and touch input.
// Canvas colors come from the CSS tokens on :root (--wave*, --axis-*, --cursor, --play).

import type { EditChannel } from '../../domain/audio.ts'
import type { Editor } from '../../domain/editor.ts'
import type { Tempo } from '../../domain/tempo.ts'
import { openContextMenu } from '../shell/context-menu.ts'
import { liveChannels, liveClampLength, liveStartView, liveStartsEmpty, recordPoint } from './live-model.ts'
import { liveLength, livePeaks, type LiveLayout, type LiveTake } from './live-take.ts'
import { viewPeaks } from './peak-pyramid.ts'
import {
  AMP_FORMATS,
  TIME_FORMATS,
  ampCenterLabel,
  clampView,
  edgeView,
  editSelection,
  fitView,
  highlightedChannels,
  laneCursor,
  laneLayout,
  laneZoneAt,
  autoScrollHeld,
  boundaryLevel,
  formatLengthAs,
  formatTimeAs,
  rulerLabel,
  overviewStartAt,
  overviewThumb,
  parseTimeAs,
  sampleToX,
  drawPlayhead,
  sizeDiffers,
  scrollBy,
  stepAmpZoom,
  timeTickOrigin,
  timeTickStepSamples,
  viewFromRange,
  visibleAmpTicks,
  visibleRange,
  xToSample,
  touchView,
  zoomAt,
  type AmpFormat,
  type RulerFormats,
  type LaneZone,
  type SelectionField,
  type TimeFormat,
  type View,
} from '../waveform.ts'

export interface WaveViewElements {
  wave: HTMLCanvasElement
  /** The transparent canvas over the wave, with the playhead on it. */
  playhead: HTMLCanvasElement
  waveWrap: HTMLElement
  ruler: HTMLCanvasElement
  amp: HTMLCanvasElement
  empty: HTMLElement
  overview: HTMLCanvasElement
  corner: HTMLElement
  time: HTMLElement
  len: HTMLElement
  selBegin: HTMLInputElement
  selEnd: HTMLInputElement
  selLen: HTMLInputElement
  viewBegin: HTMLInputElement
  viewEnd: HTMLInputElement
  viewLen: HTMLInputElement
}

export interface WaveViewOptions {
  elements: WaveViewElements
  editor: Editor
  /** The playback position in samples, or null when stopped. */
  playhead: () => number | null
  /** True while recording, when the transport owns the time display. */
  recording: () => boolean
  /** Called when a click in the wave should stop playback. */
  stopPlayback: () => void
  /**
   * Called with the text typed into a Sel (`sel`) or View (`view`) box. Returns true when another view owns the deck
   * and took the text, so this view leaves it alone.
   */
  deckTyped?: (kind: 'sel' | 'view', field: SelectionField, text: string) => boolean
  /** Called at the end of every render, to update the buttons. */
  rendered: () => void
  /** The open file's tempo, which Bars and Beats reads. */
  tempo: () => Tempo
  /** The ruler formats to start with. */
  formats: RulerFormats
  /** Called when the user picks a time or amplitude format, to save it. */
  formatsChanged: (formats: RulerFormats) => void
}

/** A take being recorded, drawn as it will be saved. `layout` is read on every draw, since the cursor can move. */
export interface LiveSource {
  take: LiveTake
  layout: () => LiveLayout
  sampleRate: number
}

type PeakCache = { samples: Float32Array; start: number; spp: number; width: number; peaks: Float32Array }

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

// Amplitude marks shared by the wave grid and the axis.
const ampScale = (h: number, zoom = 1) => (h / 2) * 0.98 * zoom

function cycle<T extends { id: string; enabled: boolean }>(list: T[], current: string) {
  const on = list.filter((f) => f.enabled)
  return on[(on.findIndex((f) => f.id === current) + 1) % on.length].id
}

export class WaveView {
  #o: WaveViewOptions
  #el: WaveViewElements
  #editor: Editor
  #view: View = { start: 0, spp: 1 }
  #width = 1
  #peakCache: (PeakCache | undefined)[] = []
  // The channel the Edit Left, Right and Both commands picked. Clicks away from the L and R zones use it.
  #editMode: EditChannel = 'both'
  #dragAnchor: number | null = null
  // Touch: each finger's x on the wave, the one-finger selection anchor, and the two-finger start.
  #touches = new Map<number, number>()
  #touchAnchor: number | null = null
  #pinch: { view: View; from: [number, number] } | null = null
  #timeFormat: TimeFormat
  #ampFormat: AmpFormat
  #overviewGrab: number | null = null
  #ampZoom = 1
  #autoScroll = true
  #centerLines = true
  #gridLines = true
  #boundaryLines = true
  #boundaryLevel = 1
  #autoScrollResume: 'abort' | 'enter' | 'immediate' = 'enter'
  #autoScrollHeld = false
  #customFps = 30
  #pointer: 'arrow' | 'ibeam' = 'ibeam'
  #live: LiveSource | null = null
  // The view, canvas size and pixel ratio of the last full draw.
  #lastDraw = { start: NaN, spp: NaN, width: 0, height: 0, dpr: 0 }

  // True while a take records, or is still drawn while it saves. Live drawing can be off, so both count.
  get #taking(): boolean {
    return this.#live !== null || this.#o.recording()
  }
  // Frames of room past a take, fixed when it starts, so zooming out stays bounded.
  #liveRoom = 0

  constructor(o: WaveViewOptions) {
    this.#o = o
    this.#el = o.elements
    this.#editor = o.editor
    this.#timeFormat = o.formats.time
    this.#ampFormat = o.formats.amp
    this.#bindInput()
    this.#bindRulers()
    this.#bindDeck()
    new ResizeObserver(() => {
      const w = this.#el.wave.getBoundingClientRect().width
      if (!w) return
      const fit = this.#view.spp >= fitView(this.#length, this.#width).spp
      this.#width = w
      if (fit) this.#view = fitView(this.#length, this.#width)
      this.render()
    }).observe(this.#el.waveWrap)
  }

  // The length the view is clamped against. A take leaves a view of room past it, so the view pages ahead.
  get #length() {
    const live = this.#live
    return live ? liveClampLength(live.layout(), live.take, this.#liveRoom) : this.#editor.length
  }

  // The frames the file has, or will have once the take is saved.
  get #displayLength() {
    const live = this.#live
    return live ? liveLength(live.layout(), live.take) : this.#editor.length
  }

  get #channelCount() {
    const live = this.#live
    return live ? liveChannels(live.layout(), live.take) : this.#editor.data.length
  }

  get #sampleRate() {
    return this.#live?.sampleRate ?? this.#editor.format.sampleRate
  }

  /** Draws a take as it comes in, in place of the editor's data, or goes back to the editor's data with null. */
  setLive(source: LiveSource | null): void {
    this.#live = source
    this.#autoScrollHeld = false
    if (source && liveStartsEmpty(source.layout())) this.#view = liveStartView(source.sampleRate, this.#width)
    this.#liveRoom = this.#view.spp * this.#width
  }

  render(): void {
    const length = this.#displayLength
    this.#el.empty.hidden = this.#live !== null || length > 0
    this.#view = clampView(this.#view, this.#length, this.#width)
    this.#drawWave()
    this.#drawAmp()
    this.#drawRuler(length)
    this.#drawOverview(length)
    this.#drawPlayhead()
    this.#el.corner.textContent =
      this.#timeFormat === 'custom'
        ? `${this.#customFps} fps`
        : (TIME_FORMATS.find((f) => f.id === this.#timeFormat)?.abbr ?? '')
    // The Multitrack View owns the deck while the wave area is hidden.
    if (this.#el.waveWrap.getClientRects().length > 0) this.#updateTime()
    const { width, height } = this.#el.wave
    const { start, spp } = this.#view
    this.#lastDraw = { start, spp, width, height, dpr: window.devicePixelRatio || 1 }
    this.#o.rendered()
  }

  /**
   * Draws a playback frame: follows the playhead, then moves only the playhead line and the time. Draws in full during a
   * take, or once the view, the wave's size or the pixel ratio differs from the last full draw.
   */
  renderFrame(): void {
    this.followPlayhead()
    if (this.#live || this.#changedSinceDraw()) return this.render()
    this.#drawPlayhead()
    if (this.#el.waveWrap.getClientRects().length > 0) this.#updatePosition()
  }

  #changedSinceDraw(): boolean {
    const { start, spp } = this.#lastDraw
    return (
      this.#view.start !== start ||
      this.#view.spp !== spp ||
      sizeDiffers(this.#el.wave.getBoundingClientRect(), window.devicePixelRatio || 1, this.#lastDraw)
    )
  }

  #drawPlayhead() {
    const { g, w, h } = sizeCanvas(this.#el.playhead)
    drawPlayhead(g, w, h, this.#view, this.#o.playhead(), css('--play'))
  }

  /** Shows the whole file. */
  fit(): void {
    this.#view = fitView(this.#length, this.#width)
  }

  zoom(factor: number, anchorX = this.#width / 2): void {
    this.#manualView()
    this.#view = zoomAt(this.#view, factor, anchorX, this.#length, this.#width)
    this.render()
  }

  zoomToSelection(): void {
    const sel = this.#editor.selection
    if (!sel) return
    this.#manualView()
    const pad = (sel.end - sel.start) * 0.05
    this.#view = clampView(
      { start: sel.start - pad, spp: (sel.end - sel.start + 2 * pad) / this.#width },
      this.#length,
      this.#width,
    )
    this.render()
  }

  /** Scrolls so this sample is at the left edge, keeping the zoom. */
  scrollTo(sample: number): void {
    this.#view = clampView({ start: sample, spp: this.#view.spp }, this.#length, this.#width)
  }

  // The playhead, or the record point while a take is being drawn.
  #followPoint(): number | null {
    const live = this.#live
    return live ? recordPoint(live.layout(), live.take) : this.#o.playhead()
  }

  /** Scrolls to keep the playhead or record point on screen, unless a manual scroll or zoom holds it. */
  followPlayhead(): void {
    const ph = this.#followPoint()
    if (ph === null) {
      this.#autoScrollHeld = false
      return
    }
    if (!this.#autoScroll) return
    const v = visibleRange(this.#view, this.#length, this.#width)
    this.#autoScrollHeld = autoScrollHeld(this.#autoScrollResume, this.#autoScrollHeld, ph >= v.start && ph < v.end)
    if (!this.#autoScrollHeld) this.#reveal(ph)
  }

  // A scroll or zoom the user made during playback or a take holds auto-scroll.
  #manualView() {
    if (this.#followPoint() !== null) this.#autoScrollHeld = true
  }

  #reveal(sample: number) {
    const v = this.#view
    if (sample > v.start + this.#width * v.spp || sample < v.start) this.scrollTo(sample - this.#width * v.spp * 0.1)
  }

  /** Applies the Settings dialog's display preferences. */
  setDisplay(prefs: {
    autoScroll: boolean
    centerLines: boolean
    gridLines: boolean
    boundaryLines: boolean
    mouseCursor: 'arrow' | 'ibeam'
    autoScrollResume: 'abort' | 'enter' | 'immediate'
    customFps: number
    boundaryDb: number
  }): void {
    this.#autoScroll = prefs.autoScroll
    this.#centerLines = prefs.centerLines
    this.#gridLines = prefs.gridLines
    this.#boundaryLines = prefs.boundaryLines
    this.#pointer = prefs.mouseCursor
    this.#autoScrollResume = prefs.autoScrollResume
    this.#customFps = prefs.customFps
    this.#boundaryLevel = boundaryLevel(prefs.boundaryDb)
    this.render()
  }

  /** Scrolls so the cursor is on screen. */
  revealCursor(): void {
    this.#reveal(this.#editor.cursor)
  }

  /** The samples on screen. */
  visible(): { start: number; end: number } {
    return visibleRange(this.#view, this.#length, this.#width)
  }

  /** Zooms in on the left or right edge of the selection. */
  zoomToEdge(edge: 'left' | 'right'): void {
    const sel = this.#editor.selection
    if (!sel) return
    this.#manualView()
    this.#view = edgeView(this.#view, edge === 'left' ? sel.start : sel.end, this.#length, this.#width)
    this.render()
  }

  /** Vertical zoom: 1 zooms in, -1 zooms out. */
  zoomAmp(dir: 1 | -1): void {
    this.#ampZoom = stepAmpZoom(this.#ampZoom, dir)
    this.render()
  }

  /** The sample under a screen x position, or null when it's past either end of the file. */
  sampleAtClientX(clientX: number): number | null {
    const s = Math.floor(xToSample(this.#view, clientX - this.#el.wave.getBoundingClientRect().left))
    return s >= 0 && s < this.#displayLength ? s : null
  }

  #sampleAt(e: MouseEvent) {
    const r = this.#el.wave.getBoundingClientRect()
    return xToSample(this.#view, e.clientX - r.left)
  }

  #zoneAt(e: MouseEvent) {
    const r = this.#el.wave.getBoundingClientRect()
    return laneZoneAt(e.clientY - r.top, r.height, this.#editor.data.length)
  }

  // Which channel a click selects: a one-channel zone, else whatever Edit Left, Right or Both chose.
  #channelFor(zone: LaneZone): EditChannel {
    return zone === 'both' ? this.#editMode : zone
  }

  /** Sets which channel the Edit Left, Right and Both commands pick, for the current selection and later ones. */
  setEditChannel(channel: EditChannel): void {
    this.#editMode = channel
    this.#editor.setChannel(channel)
    this.render()
  }

  /** The channel under a screen y position, or null for a mono file. */
  channelAtClientY(clientY: number): number | null {
    if (this.#editor.data.length < 2) return null
    const r = this.#el.wave.getBoundingClientRect()
    return laneZoneAt(clientY - r.top, r.height, this.#editor.data.length).channel
  }

  #bindInput() {
    const { wave } = this.#el
    const editor = this.#editor
    // While a take records, a click would move where it lands, so the wave ignores clicks and drags.
    wave.addEventListener('mousedown', (e) => {
      if (this.#taking || !editor.length || e.button !== 0) return
      const s = this.#sampleAt(e)
      editor.setChannel(this.#channelFor(this.#zoneAt(e).zone))
      const sel = editor.selection
      if (e.shiftKey) {
        const anchor = sel ? (Math.abs(s - sel.start) < Math.abs(s - sel.end) ? sel.end : sel.start) : editor.cursor
        this.#dragAnchor = anchor
        editor.select(anchor, s)
      } else {
        this.#dragAnchor = s
        editor.setCursor(s)
      }
      this.#o.stopPlayback()
      this.render()
    })

    window.addEventListener('mousemove', (e) => {
      if (this.#dragAnchor === null) return
      const r = wave.getBoundingClientRect()
      const x = e.clientX - r.left
      if (x < 0) this.#view = scrollBy(this.#view, -10, this.#length, this.#width)
      if (x > this.#width) this.#view = scrollBy(this.#view, 10, this.#length, this.#width)
      editor.select(this.#dragAnchor, xToSample(this.#view, Math.min(this.#width, Math.max(0, x))))
      this.render()
    })

    window.addEventListener('mouseup', () => {
      this.#dragAnchor = null
    })

    wave.addEventListener('mousemove', (e) => {
      wave.style.cursor = editor.length ? laneCursor(this.#zoneAt(e).zone, this.#pointer) : ''
    })

    wave.addEventListener('dblclick', (e) => {
      if (this.#taking) return
      const { zone } = this.#zoneAt(e)
      if (zone === 'both') editor.selectAll()
      else {
        const v = this.visible()
        editor.setChannel(zone)
        editor.select(v.start, v.end)
      }
      this.render()
    })

    wave.addEventListener(
      'wheel',
      (e) => {
        if (!editor.length) return
        e.preventDefault()
        const r = wave.getBoundingClientRect()
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          this.#manualView()
          this.#view = scrollBy(this.#view, e.deltaX, this.#length, this.#width)
          this.render()
        } else {
          this.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left)
        }
      },
      { passive: false },
    )

    this.#bindTouch()
    this.#bindOverview()
  }

  // One finger selects. Two fingers pan and pinch-zoom around their midpoint.
  #bindTouch() {
    const { wave } = this.#el
    const editor = this.#editor
    const localX = (e: PointerEvent) => e.clientX - wave.getBoundingClientRect().left
    const pair = (): [number, number] => {
      const [a, b] = [...this.#touches.values()]
      return [a ?? 0, b ?? 0]
    }
    wave.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !editor.length) return
      e.preventDefault()
      wave.setPointerCapture(e.pointerId)
      this.#touches.set(e.pointerId, localX(e))
      if (this.#touches.size === 1 && !this.#taking) {
        const s = xToSample(this.#view, localX(e))
        editor.setChannel(this.#channelFor(this.#zoneAt(e).zone))
        this.#touchAnchor = s
        editor.setCursor(s)
        this.#o.stopPlayback()
      } else if (this.#touches.size === 2) {
        this.#touchAnchor = null
        this.#pinch = { view: this.#view, from: pair() }
      }
      this.render()
    })
    wave.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' || !this.#touches.has(e.pointerId)) return
      this.#touches.set(e.pointerId, localX(e))
      if (this.#pinch && this.#touches.size >= 2) {
        this.#manualView()
        this.#view = touchView(this.#pinch.view, this.#pinch.from, pair(), this.#length, this.#width)
      } else if (this.#touchAnchor !== null) {
        const x = Math.min(this.#width, Math.max(0, localX(e)))
        editor.select(this.#touchAnchor, xToSample(this.#view, x))
      } else return
      this.render()
    })
    const end = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      this.#touches.delete(e.pointerId)
      if (this.#touches.size < 2) this.#pinch = null
      if (this.#touches.size === 0) this.#touchAnchor = null
    }
    wave.addEventListener('pointerup', end)
    wave.addEventListener('pointercancel', end)
  }

  #bindOverview() {
    const o = this.#el.overview
    const thumb = () => overviewThumb(this.#view, this.#length, this.#width, o.getBoundingClientRect().width)
    const scrollToThumbX = (x: number) => {
      const track = o.getBoundingClientRect().width
      this.#manualView()
      this.scrollTo(overviewStartAt(x, this.#view.spp, this.#length, this.#width, track))
      this.render()
    }
    o.addEventListener('mousedown', (e) => {
      if (!this.#length || e.button !== 0) return
      const r = o.getBoundingClientRect()
      const x = e.clientX - r.left
      const t = thumb()
      this.#overviewGrab = x >= t.x && x <= t.x + t.w ? x - t.x : t.w / 2
      if (x < t.x || x > t.x + t.w) scrollToThumbX(x - this.#overviewGrab)
    })
    window.addEventListener('mousemove', (e) => {
      if (this.#overviewGrab === null) return
      scrollToThumbX(e.clientX - o.getBoundingClientRect().left - this.#overviewGrab)
    })
    window.addEventListener('mouseup', () => {
      this.#overviewGrab = null
    })
  }

  get timeFormat(): TimeFormat {
    return this.#timeFormat
  }

  get ampFormat(): AmpFormat {
    return this.#ampFormat
  }

  setTimeFormat(format: TimeFormat): void {
    this.#timeFormat = format
    this.#o.formatsChanged({ time: format, amp: this.#ampFormat })
    this.render()
  }

  setAmpFormat(format: AmpFormat): void {
    this.#ampFormat = format
    this.#o.formatsChanged({ time: this.#timeFormat, amp: format })
    this.render()
  }

  #bindRulers() {
    const { ruler, amp } = this.#el
    ruler.addEventListener('dblclick', () => this.setTimeFormat(cycle(TIME_FORMATS, this.#timeFormat) as TimeFormat))
    amp.addEventListener('dblclick', () => this.setAmpFormat(cycle(AMP_FORMATS, this.#ampFormat) as AmpFormat))
    ruler.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.#timeMenu(e)
    })
    amp.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      openContextMenu(e, AMP_FORMATS, this.#ampFormat, (id) => this.setAmpFormat(id as AmpFormat))
    })
  }

  #timeMenu(e: MouseEvent) {
    openContextMenu(e, TIME_FORMATS, this.#timeFormat, (id) => this.setTimeFormat(id as TimeFormat))
  }

  /** The Time window's menu and the editable Sel and View fields. */
  #bindDeck() {
    const el = this.#el
    const lcd = el.time.closest<HTMLElement>('.lcd') ?? el.time
    lcd.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.#timeMenu(e)
    })
    const sel: [HTMLInputElement, SelectionField][] = [
      [el.selBegin, 'begin'],
      [el.selEnd, 'end'],
      [el.selLen, 'length'],
    ]
    const view: [HTMLInputElement, SelectionField][] = [
      [el.viewBegin, 'begin'],
      [el.viewEnd, 'end'],
      [el.viewLen, 'length'],
    ]
    for (const [input, field] of sel) this.#bindField(input, ['sel', field], (n) => this.#applySelection(field, n))
    for (const [input, field] of view) this.#bindField(input, ['view', field], (n) => this.#applyView(field, n))
  }

  #bindField(input: HTMLInputElement, deck: ['sel' | 'view', SelectionField], apply: (samples: number) => void) {
    input.addEventListener('focus', () => input.select())
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur()
      else if (e.key === 'Escape') {
        input.value = ''
        input.blur()
      }
    })
    input.addEventListener('blur', () => {
      if (this.#o.deckTyped?.(deck[0], deck[1], input.value)) return
      const n = parseTimeAs(
        this.#timeFormat,
        input.value,
        this.#editor.format.sampleRate,
        this.#customFps,
        this.#o.tempo(),
        deck[1] !== 'length',
      )
      if (n !== null && this.#length) {
        this.#o.stopPlayback()
        apply(n)
      }
      this.render()
    })
  }

  #applySelection(field: SelectionField, samples: number) {
    const r = editSelection(field, samples, this.#editor.selection, this.#editor.cursor)
    this.#editor.select(r.start, r.end)
    this.#reveal(this.#editor.selection?.start ?? this.#editor.cursor)
  }

  #applyView(field: SelectionField, samples: number) {
    const v = this.#view
    const begin = visibleRange(v, this.#length, this.#width).start
    const next =
      field === 'begin'
        ? clampView({ start: samples, spp: v.spp }, this.#length, this.#width)
        : viewFromRange(begin, field === 'end' ? samples : begin + samples, this.#width, this.#length)
    if (next) this.#view = next
  }

  // Cursor, selection and playhead redraws reuse the last peaks.
  #cachedPeaks(channel: number, samples: Float32Array, w: number) {
    const c = this.#peakCache[channel]
    const v = this.#view
    if (c && c.samples === samples && c.start === v.start && c.spp === v.spp && c.width === w) return c.peaks
    const peaks = viewPeaks(samples, v, w)
    this.#peakCache[channel] = { samples, start: v.start, spp: v.spp, width: w, peaks }
    return peaks
  }

  #drawWave() {
    const view = this.#view
    const editor = this.#editor
    const live = this.#live
    const layout = live?.layout()
    const total = layout && live ? liveLength(layout, live.take) : editor.length
    const { g, w, h } = sizeCanvas(this.#el.wave)
    g.fillStyle = css('--wave-bg')
    g.fillRect(0, 0, w, h)
    const channels = layout && live ? liveChannels(layout, live.take) : editor.data.length
    const lanes = laneLayout(h, channels)
    const sel = live ? null : editor.selection
    const lit = highlightedChannels(editor.channel, channels)
    const x0 = sel ? sampleToX(view, sel.start) : 0
    const x1 = sel ? sampleToX(view, sel.end) : 0
    for (const lane of lanes) {
      const { topPx, heightPx, midPx: mid } = lane
      const scale = ampScale(heightPx, this.#ampZoom)
      const highlighted = !!sel && lit.includes(lane.channel)
      if (highlighted) {
        g.fillStyle = css('--wave-sel-bg')
        g.fillRect(x0, topPx, x1 - x0, heightPx)
      }
      if (this.#gridLines) {
        g.strokeStyle = css('--wave-grid')
        g.beginPath()
        for (const { amp } of visibleAmpTicks(this.#ampFormat, ampScale(heightPx), this.#ampZoom, heightPx / 2)) {
          if (amp === 1) continue
          const y = Math.round(scale * amp) + 0.5
          g.moveTo(0, mid - y)
          g.lineTo(w, mid - y)
          g.moveTo(0, mid + y)
          g.lineTo(w, mid + y)
        }
        g.stroke()
      }
      if (this.#centerLines) {
        g.strokeStyle = css('--wave-center')
        g.beginPath()
        g.moveTo(0, Math.round(mid) + 0.5)
        g.lineTo(w, Math.round(mid) + 0.5)
        g.stroke()
      }

      const samples = editor.data[lane.channel]
      const peaks =
        layout && live
          ? total > 0
            ? livePeaks(layout, live.take, lane.channel, view, Math.ceil(w))
            : null
          : samples?.length
            ? this.#cachedPeaks(lane.channel, samples, Math.ceil(w))
            : null
      if (peaks) {
        const color = css('--wave')
        const selColor = css('--wave-sel')
        for (let x = 0; x < w; x++) {
          const lo = peaks[x * 2]
          const hi = peaks[x * 2 + 1]
          if (lo === 0 && hi === 0 && xToSample(view, x) >= total) break
          const y0 = mid - Math.min(1, hi) * scale
          const y1 = mid - Math.max(-1, lo) * scale
          g.fillStyle = highlighted && x >= Math.floor(x0) && x < x1 ? selColor : color
          g.fillRect(x, y0, 1, Math.max(1, y1 - y0))
        }
      }

      if (this.#boundaryLines) {
        g.strokeStyle = css('--wave-bound')
        g.beginPath()
        const b = scale * this.#boundaryLevel
        for (const y of [Math.round(mid - b) + 0.5, Math.round(mid + b) - 0.5]) {
          g.moveTo(0, y)
          g.lineTo(w, y)
        }
        g.stroke()
      }
    }

    // The line between the lanes.
    if (lanes.length > 1) {
      g.strokeStyle = css('--wave-bound')
      g.beginPath()
      g.moveTo(0, Math.round(lanes[1].topPx) + 0.5)
      g.lineTo(w, Math.round(lanes[1].topPx) + 0.5)
      g.stroke()
    }

    const line = (s: number, color: string) => {
      const x = Math.round(sampleToX(view, s)) + 0.5
      if (x < 0 || x > w) return
      g.strokeStyle = color
      g.beginPath()
      g.moveTo(x, 0)
      g.lineTo(x, h)
      g.stroke()
    }
    if (sel) {
      line(sel.start, css('--wave-sel-line'))
      line(sel.end, css('--wave-sel-line'))
    } else if (!live && editor.length) {
      line(editor.cursor, css('--cursor'))
    }
    if (layout && live) line(recordPoint(layout, live.take), css('--play'))
  }

  #drawAmp() {
    const { g, w, h } = sizeCanvas(this.#el.amp)
    g.fillStyle = css('--axis-bg')
    g.fillRect(0, 0, w, h)
    g.strokeStyle = css('--axis-tick')
    g.fillStyle = css('--axis-ink')
    g.font = css('--axis-font')
    g.textAlign = 'right'
    g.textBaseline = 'middle'
    const lanes = laneLayout(h, this.#channelCount)
    g.beginPath()
    for (const { topPx, heightPx, midPx: mid } of lanes) {
      const scale = ampScale(heightPx, this.#ampZoom)
      const mark = (y: number, label: string) => {
        const yy = Math.round(y) + 0.5
        g.moveTo(0, yy)
        g.lineTo(5, yy)
        g.fillText(label, w - 3, Math.min(topPx + heightPx - 6, Math.max(topPx + 6, y)))
      }
      for (const { amp, label } of visibleAmpTicks(this.#ampFormat, ampScale(heightPx), this.#ampZoom, heightPx / 2)) {
        mark(mid - scale * amp, label)
        mark(mid + scale * amp, label)
      }
      mark(mid, ampCenterLabel(this.#ampFormat))
    }
    // The line between the lanes.
    if (lanes.length > 1) {
      const y = Math.round(lanes[1].topPx) + 0.5
      g.moveTo(0, y)
      g.lineTo(w, y)
    }
    g.stroke()
  }

  #drawRuler(length: number) {
    const view = this.#view
    const sr = this.#sampleRate
    const { g, w, h } = sizeCanvas(this.#el.ruler)
    g.fillStyle = css('--axis-bg')
    g.fillRect(0, 0, w, h)
    if (!length) return
    const format = this.#timeFormat
    const tempo = this.#o.tempo()
    const step = timeTickStepSamples(format, view.spp, sr, 80, this.#customFps, tempo)
    const origin = timeTickOrigin(format, sr, tempo)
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
      if (x >= 16 && x <= w - 16) g.fillText(rulerLabel(format, t, sr, step, this.#customFps, tempo), x, h - 2)
    }
    g.stroke()
  }

  #drawOverview(length: number) {
    const { g, w, h } = sizeCanvas(this.#el.overview)
    g.fillStyle = css('--overview-track')
    g.fillRect(0, 0, w, h)
    if (!length) return
    const t = overviewThumb(this.#view, this.#length, this.#width, w)
    g.fillStyle = css('--overview')
    g.fillRect(Math.round(t.x), 1, Math.max(1, Math.round(t.w)), h - 2)
  }

  // The large time: the playhead, or else the selection or cursor. A take shows its own.
  #updatePosition() {
    if (this.#o.recording()) return
    const at = this.#o.playhead() ?? this.#editor.selection?.start ?? this.#editor.cursor
    const tempo = this.#o.tempo()
    this.#el.time.textContent = formatTimeAs(this.#timeFormat, at, this.#sampleRate, this.#customFps, tempo)
  }

  #updateTime() {
    const el = this.#el
    const editor = this.#editor
    const rate = this.#sampleRate
    const tempo = this.#o.tempo()
    const t = (samples: number) => formatTimeAs(this.#timeFormat, samples, rate, this.#customFps, tempo)
    const len = (samples: number) => formatLengthAs(this.#timeFormat, samples, rate, this.#customFps, tempo)
    const sel = editor.selection
    const length = this.#displayLength
    this.#updatePosition()
    const vis = visibleRange(this.#view, length, this.#width)
    const fields: [HTMLInputElement, string][] = [
      [el.selBegin, t(sel ? sel.start : editor.cursor)],
      [el.selEnd, sel ? t(sel.end) : ''],
      [el.selLen, len(sel ? sel.end - sel.start : 0)],
      [el.viewBegin, t(vis.start)],
      [el.viewEnd, t(vis.end)],
      [el.viewLen, len(vis.end - vis.start)],
    ]
    for (const [input, text] of fields) if (document.activeElement !== input) input.value = text
    el.len.textContent = len(length)
  }
}
