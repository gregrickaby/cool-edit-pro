import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { trackPitch } from '../../../src/presentation/multitrack/multitrack-view-model.ts'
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
