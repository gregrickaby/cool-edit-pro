import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { trackPitch } from '../../../src/presentation/multitrack/multitrack-view-model.ts'
import { LiveTake } from '../../../src/presentation/edit-view/live-take.ts'
import { MultitrackView, type MultitrackViewElements } from '../../../src/presentation/multitrack/multitrack-view.ts'

const g = globalThis as Record<string, unknown>
g.ResizeObserver = class {
  observe() {}
}
g.requestAnimationFrame = () => 1

/** A view over two empty tracks, with `send` to fire an event on the track canvas over the second track. */
function setup() {
  const listeners = new Map<string, (e: unknown) => void>()
  const canvas = {
    addEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, fn),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    setPointerCapture() {},
    hasPointerCapture: () => false,
  }
  const other = { addEventListener() {} }
  const multitrack = new Multitrack()
  const state = { busy: false }
  let changes = 0
  const view = new MultitrackView({
    multitrack,
    busy: () => state.busy,
    elements: { tracks: canvas, ruler: other, overview: other, numbers: other } as unknown as MultitrackViewElements,
    changed: () => void changes++,
  })
  const send = (
    type: string,
    over: { clientX?: number; pointerType?: string; deltaX?: number; deltaY?: number } = {},
  ) =>
    listeners.get(type)!({
      clientX: 5,
      clientY: trackPitch(0) + 1,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault() {},
      ...over,
    })
  return { view, multitrack, state, send, changes: () => changes }
}

for (const [type, name] of [
  ['pointerdown', 'a press'],
  ['dblclick', 'a double click'],
]) {
  test(`${name} on the tracks does nothing while the session is busy`, () => {
    const s = setup()
    s.state.busy = true
    s.send(type)
    assert.equal(s.multitrack.currentTrack, 0)
    assert.equal(s.changes(), 0)
    s.state.busy = false
    s.send(type)
    assert.equal(s.multitrack.currentTrack, 1)
  })
}

/** Presses at x `from`, drags to x `to` and releases. */
function drag(s: ReturnType<typeof setup>, from: number, to: number, pointerType = 'mouse') {
  s.send('pointerdown', { clientX: from, pointerType })
  s.send('pointermove', { clientX: to, pointerType })
  s.send('pointerup', { clientX: to, pointerType })
}

test('a drag to the left selects from 3 pixels, not from 2', () => {
  const short = setup()
  drag(short, 50, 48)
  assert.equal(short.multitrack.range, null)
  assert.equal(short.multitrack.cursor, 50)
  const long = setup()
  drag(long, 50, 47)
  assert.deepEqual(long.multitrack.range, { start: 47, end: 50 })
  assert.equal(long.multitrack.cursor, 47)
})

test('a press at frame 0 that moves 2 pixels leaves no range and the cursor at 0', () => {
  const s = setup()
  drag(s, 0, 2)
  assert.equal(s.multitrack.range, null)
  assert.equal(s.multitrack.cursor, 0)
})

test('a press that snaps to a block edge holds there until the drag passes 3 pixels', () => {
  const s = setup()
  s.multitrack.cursor = 55
  const format = { sampleRate: s.multitrack.session.sampleRate, bits: 32 as const, channels: 1 as const }
  s.multitrack.insert('a', 'A', { format, data: [new Float32Array(20)] })
  s.send('pointerdown', { clientX: 48 })
  s.send('pointermove', { clientX: 46 })
  assert.equal(s.multitrack.range, null)
  assert.equal(s.multitrack.cursor, 55)
  s.send('pointermove', { clientX: 90 })
  s.send('pointerup', { clientX: 90 })
  assert.deepEqual(s.multitrack.range, { start: 55, end: 90 })
})

test('a touch on an empty part of a track selects from 3 pixels, not from 2', () => {
  const short = setup()
  drag(short, 50, 52, 'touch')
  assert.equal(short.multitrack.range, null)
  assert.equal(short.multitrack.cursor, 50)
  const long = setup()
  drag(long, 50, 53, 'touch')
  assert.deepEqual(long.multitrack.range, { start: 50, end: 53 })
})

test('the drag distance is in pixels when zoomed', () => {
  const short = setup()
  short.view.zoom(10)
  drag(short, 50, 52)
  assert.equal(short.multitrack.range, null)
  assert.equal(short.multitrack.cursor, 500)
  const long = setup()
  long.view.zoom(10)
  drag(long, 50, 53)
  assert.deepEqual(long.multitrack.range, { start: 500, end: 530 })
})

test('the drag distance ignores float error and frame rounding', () => {
  // The press comes back from its frame as 30.000000000000004 px, so this 3 px drag measures just under 3.
  const long = setup()
  long.view.zoom(2.3)
  drag(long, 30, 33)
  assert.deepEqual(long.multitrack.range, { start: 69, end: 76 })
  // These land on frames 1.52 and 1.48, either side of a rounding boundary.
  const short = setup()
  short.view.zoom(1 / 32)
  drag(short, 33, 32)
  assert.equal(short.multitrack.range, null)
})

test('a press that moves 2.5 pixels either way leaves no range', () => {
  for (const to of [52.5, 47.5]) {
    const s = setup()
    drag(s, 50, to)
    assert.equal(s.multitrack.range, null)
  }
})

test('a view scrolled during a press selects from the pressed frame to the pointer', () => {
  const s = setup()
  s.send('pointerdown', { clientX: 50 })
  s.send('wheel', { deltaX: 1000, deltaY: 0 })
  s.send('pointermove', { clientX: 51 })
  assert.deepEqual(s.multitrack.range, { start: 50, end: 1051 })
})

/**
 * A drawn view whose pending animation frames wait in `frames`, with canvases that draw nothing. `marks` lists what was
 * called on the playhead canvas, and `state.playhead` is the frame playing.
 */
function drawn() {
  const frames: (() => void)[] = []
  g.requestAnimationFrame = (fn: () => void) => frames.push(fn)
  g.window = { devicePixelRatio: 1 }
  g.document = { documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '#000' })
  const size = { width: 100, height: 100 }
  const context = new Proxy({}, { get: () => () => {}, set: () => true })
  const marks: string[] = []
  const playheadContext = new Proxy({}, { get: (_, name) => () => void marks.push(String(name)), set: () => true })
  const state = { playhead: null as number | null }
  const canvas = (drawing: object = context) => ({
    width: 0,
    height: 0,
    getContext: () => drawing,
    getBoundingClientRect: () => ({ left: 0, top: 0, ...size }),
    addEventListener() {},
  })
  const view = new MultitrackView({
    multitrack: new Multitrack(),
    elements: {
      tracks: canvas(),
      ruler: canvas(),
      overview: canvas(),
      numbers: canvas(),
      playhead: canvas(playheadContext),
    } as unknown as MultitrackViewElements,
    changed() {},
    playhead: () => state.playhead,
  })
  const flush = () => {
    for (const frame of frames.splice(0)) frame()
  }
  return { view, frames, flush, size, marks, state }
}

test('renderFrame asks for a full draw before the first one, then draws without one', () => {
  const s = drawn()
  s.view.renderFrame()
  assert.equal(s.frames.length, 1)
  s.flush()
  s.view.renderFrame()
  assert.equal(s.frames.length, 0)
})

test('renderFrame asks for a full draw during a live take', () => {
  const s = drawn()
  s.view.render()
  s.flush()
  s.view.setLive({ take: new LiveTake(1), takeRate: 48000 })
  s.flush()
  s.view.renderFrame()
  assert.equal(s.frames.length, 1)
})

test('renderFrame asks for a full draw after the canvas changes size', () => {
  const s = drawn()
  s.view.render()
  s.flush()
  s.size.width = 200
  s.view.renderFrame()
  assert.equal(s.frames.length, 1)
})

test('renderFrame asks for a full draw after the pixel ratio changes, with the same size in device pixels', () => {
  const s = drawn()
  s.view.render()
  s.flush()
  ;(g.window as { devicePixelRatio: number }).devicePixelRatio = 2
  s.size.width = 50
  s.size.height = 50
  s.view.renderFrame()
  assert.equal(s.frames.length, 1)
})

test('renderFrame clears the line once the playhead leaves the view', () => {
  const s = drawn()
  s.view.render()
  s.flush()
  const { start, end } = s.view.visible()
  s.state.playhead = Math.round((start + end) / 2)
  s.view.renderFrame()
  assert.ok(s.marks.includes('stroke'), 'no line was drawn with the playhead in view')
  s.marks.length = 0
  s.state.playhead = end + (end - start)
  s.view.renderFrame()
  assert.ok(s.marks.includes('clearRect'), 'the line was not cleared')
  assert.ok(!s.marks.includes('stroke'), 'a line was drawn outside the view')
})
