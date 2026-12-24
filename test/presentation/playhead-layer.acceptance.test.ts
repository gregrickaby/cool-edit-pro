import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../src/application/multitrack.ts'
import { Editor } from '../../src/domain/editor.ts'
import type { Tempo } from '../../src/domain/tempo.ts'
import { WaveView, type WaveViewElements } from '../../src/presentation/edit-view/wave-view.ts'
import { MultitrackView, type MultitrackViewElements } from '../../src/presentation/multitrack/multitrack-view.ts'
import { sampleToX } from '../../src/presentation/waveform.ts'

const WIDTH = 1000
const HEIGHT = 200

const g = globalThis as Record<string, unknown>
let resizers: (() => void)[] = []
let frames: (() => void)[] = []
g.ResizeObserver = class {
  constructor(fn: () => void) {
    resizers.push(fn)
  }
  observe() {}
}
g.requestAnimationFrame = (fn: () => void) => frames.push(fn)
g.cancelAnimationFrame = () => {}
g.window = { devicePixelRatio: 1, addEventListener() {} }
g.document = { documentElement: {}, activeElement: null }
g.getComputedStyle = () => ({ getPropertyValue: () => '#000000' })

interface Op {
  name: string
  args: unknown[]
}

/** A canvas that logs every call and property set on its 2D context, and every change of its size. */
function fakeCanvas() {
  const log: Op[] = []
  const state: Record<string | symbol, unknown> = {}
  const context = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key]
      return (...args: unknown[]) => void log.push({ name: String(key), args })
    },
    set(target, key, value) {
      target[key] = value
      log.push({ name: `set ${String(key)}`, args: [value] })
      return true
    },
  })
  const size = { width: 0, height: 0 }
  const element = {
    style: {} as Record<string, string>,
    hidden: false,
    get width() {
      return size.width
    },
    set width(v: number) {
      size.width = v
      log.push({ name: 'set canvas width', args: [v] })
    },
    get height() {
      return size.height
    },
    set height(v: number) {
      size.height = v
      log.push({ name: 'set canvas height', args: [v] })
    },
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: WIDTH, height: HEIGHT }),
    getClientRects: () => [{}],
    addEventListener() {},
    setPointerCapture() {},
    hasPointerCapture: () => false,
  }
  return { log, element }
}

type Canvas = ReturnType<typeof fakeCanvas>

/** True when the operations stroke a vertical line at `x`. */
function hasLine(ops: Op[], x: number): boolean {
  const from = ops.findIndex((o) => o.name === 'moveTo' && o.args[0] === x)
  if (from < 0) return false
  const to = ops.findIndex((o, i) => i > from && o.name === 'lineTo' && o.args[0] === x)
  return to > from && ops.some((o, i) => i > to && o.name === 'stroke')
}

/** The last clear comes after every mark, so nothing shows. */
function assertCleared(ops: Op[]): void {
  const clear = ops.findLastIndex((o) => ['clearRect', 'set canvas width', 'set canvas height'].includes(o.name))
  assert.ok(clear >= 0, 'the playhead canvas was not cleared')
  const marks = ops.slice(clear + 1).filter((o) => /^(stroke|fill|strokeRect|fillRect|fillText)$/.test(o.name))
  assert.deepEqual(marks, [], 'the playhead canvas was drawn on after its last clear')
}

/** Runs `fn` and returns what it did to each canvas. */
function during(canvases: Record<string, Canvas>, fn: () => void): Record<string, Op[]> {
  const from = Object.entries(canvases).map(([name, c]) => [name, c, c.log.length] as const)
  fn()
  return Object.fromEntries(from.map(([name, c, n]) => [name, c.log.slice(n)]))
}

const frameMethod = (view: object, name: string): (() => void) => {
  const fn = (view as { renderFrame?: () => void }).renderFrame
  assert.ok(typeof fn === 'function', `${name}.renderFrame is missing`)
  return () => fn.call(view)
}

/** The x a playhead line has at `sample`, in a view that shows the frames of `visible` across the canvas. */
const lineX = (visible: { start: number; end: number }, sample: number) =>
  Math.round(sampleToX({ start: visible.start, spp: (visible.end - visible.start) / WIDTH }, sample)) + 0.5

const LENGTH = 100_000

/** A stand-in for the elements that only hold text. */
const node = () => ({
  textContent: '',
  value: '',
  hidden: false,
  addEventListener() {},
  closest: () => null,
  getClientRects: () => [{}],
  getBoundingClientRect: () => ({ left: 0, top: 0, width: WIDTH, height: HEIGHT }),
})

function waveSetup() {
  resizers = []
  const canvases = {
    wave: fakeCanvas(),
    amp: fakeCanvas(),
    ruler: fakeCanvas(),
    overview: fakeCanvas(),
    playhead: fakeCanvas(),
  }
  const elements = {
    wave: canvases.wave.element,
    amp: canvases.amp.element,
    ruler: canvases.ruler.element,
    overview: canvases.overview.element,
    playhead: canvases.playhead.element,
    waveWrap: node(),
    empty: node(),
    corner: node(),
    time: node(),
    len: node(),
    selBegin: node(),
    selEnd: node(),
    selLen: node(),
    viewBegin: node(),
    viewEnd: node(),
    viewLen: node(),
  }
  const state = { playhead: null as number | null }
  const editor = new Editor({
    format: { sampleRate: 48000, bits: 32, channels: 1 },
    data: [new Float32Array(LENGTH).map((_, i) => Math.sin(i / 50) / 2)],
  })
  const view = new WaveView({
    elements: elements as unknown as WaveViewElements,
    editor,
    playhead: () => state.playhead,
    recording: () => false,
    stopPlayback() {},
    rendered() {},
    tempo: () => ({ bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 100, startMs: 0 }) satisfies Tempo,
    formats: { time: 'decimal', amp: 'decibels' },
    formatsChanged() {},
  })
  for (const resize of resizers) resize()
  view.fit()
  view.render()
  return { view, canvases, state, time: elements.time }
}

function multitrackSetup() {
  frames = []
  const canvases = {
    tracks: fakeCanvas(),
    ruler: fakeCanvas(),
    overview: fakeCanvas(),
    numbers: fakeCanvas(),
    playhead: fakeCanvas(),
  }
  const state = { playhead: null as number | null }
  const view = new MultitrackView({
    multitrack: new Multitrack(),
    elements: Object.fromEntries(
      Object.entries(canvases).map(([name, c]) => [name, c.element]),
    ) as unknown as MultitrackViewElements,
    changed() {},
    playhead: () => state.playhead,
  })
  const render = () => {
    view.render()
    for (const frame of frames.splice(0)) frame()
  }
  render()
  const visible = view.visible()
  const at = (share: number) => Math.round(visible.start + (visible.end - visible.start) * share)
  return { view, canvases, state, render, visible, at }
}

test('WaveView render draws the playhead on the playhead canvas only', () => {
  const s = waveSetup()
  s.state.playhead = 25_000
  const x = lineX(s.view.visible(), 25_000)
  const ops = during(s.canvases, () => s.view.render())
  assert.ok(hasLine(ops.playhead, x), `the playhead canvas has no line at x ${x}`)
  assert.ok(!hasLine(ops.wave, x), 'the playhead line belongs on the playhead canvas, not the wave canvas')
})

test('WaveView renderFrame redraws only the playhead canvas and the time text', () => {
  const s = waveSetup()
  const renderFrame = frameMethod(s.view, 'WaveView')
  s.state.playhead = 25_000
  s.view.render()
  const time = s.time.textContent
  s.state.playhead = 60_000
  const x = lineX(s.view.visible(), 60_000)
  const ops = during(s.canvases, renderFrame)
  for (const name of ['wave', 'amp', 'ruler', 'overview'])
    assert.equal(ops[name].length, 0, `renderFrame drew on the ${name} canvas`)
  assert.ok(hasLine(ops.playhead, x), `the playhead canvas has no line at x ${x}`)
  assert.notEqual(s.time.textContent, time, 'renderFrame did not update the time at the playhead')
})

test('WaveView render with no playhead leaves the playhead canvas clear', () => {
  const s = waveSetup()
  s.state.playhead = 25_000
  const x = lineX(s.view.visible(), 25_000)
  const drawn = during(s.canvases, () => s.view.render())
  assert.ok(hasLine(drawn.playhead, x), `the playhead canvas has no line at x ${x}`)
  s.state.playhead = null
  const ops = during(s.canvases, () => s.view.render())
  assertCleared(ops.playhead)
})

test('WaveView renderFrame redraws the wave when the view scrolls to follow the playhead', () => {
  const s = waveSetup()
  const renderFrame = frameMethod(s.view, 'WaveView')
  s.view.zoom(0.1, 0)
  const before = s.view.visible()
  s.state.playhead = 50_000
  assert.ok(before.end < 50_000, 'the playhead starts past the right edge')
  const ops = during(s.canvases, renderFrame)
  const after = s.view.visible()
  assert.ok(after.start <= 50_000 && 50_000 < after.end, 'renderFrame did not scroll to the playhead')
  assert.ok(ops.wave.length > 0, 'renderFrame did not redraw the wave after scrolling')
  const x = lineX(after, 50_000)
  assert.ok(hasLine(ops.playhead, x), `the playhead canvas has no line at x ${x}`)
})

test('MultitrackView render draws the playhead on the playhead canvas only', () => {
  const s = multitrackSetup()
  s.state.playhead = s.at(0.25)
  const x = lineX(s.visible, s.at(0.25))
  const ops = during(s.canvases, s.render)
  assert.ok(hasLine(ops.playhead, x), `the playhead canvas has no line at x ${x}`)
  assert.ok(!hasLine(ops.tracks, x), 'the playhead line belongs on the playhead canvas, not the tracks canvas')
})

test('MultitrackView renderFrame redraws only the playhead canvas, at once', () => {
  const s = multitrackSetup()
  const renderFrame = frameMethod(s.view, 'MultitrackView')
  s.state.playhead = s.at(0.25)
  s.render()
  s.state.playhead = s.at(0.6)
  const x = lineX(s.visible, s.at(0.6))
  const ops = during(s.canvases, renderFrame)
  for (const name of ['tracks', 'ruler', 'overview', 'numbers'])
    assert.equal(ops[name].length, 0, `renderFrame drew on the ${name} canvas`)
  assert.ok(hasLine(ops.playhead, x), `the playhead canvas has no line at x ${x} before the next animation frame`)
})

test('MultitrackView render with no playhead leaves the playhead canvas clear', () => {
  const s = multitrackSetup()
  s.state.playhead = s.at(0.25)
  const x = lineX(s.visible, s.at(0.25))
  const drawn = during(s.canvases, s.render)
  assert.ok(hasLine(drawn.playhead, x), `the playhead canvas has no line at x ${x}`)
  s.state.playhead = null
  const ops = during(s.canvases, s.render)
  assertCleared(ops.playhead)
})
