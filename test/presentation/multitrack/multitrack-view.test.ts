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
  const send = (type: string) =>
    listeners.get(type)!({
      clientX: 5,
      clientY: trackPitch(0) + 1,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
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
