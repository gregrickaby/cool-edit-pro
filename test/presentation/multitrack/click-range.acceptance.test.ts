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

/** A view over two empty tracks, with `send` to fire a pointer event on the track canvas at a point over the first track. */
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
  const view = new MultitrackView({
    multitrack,
    busy: () => false,
    elements: { tracks: canvas, ruler: other, overview: other, numbers: other } as unknown as MultitrackViewElements,
    changed() {},
  })
  const send = (type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY = trackPitch(0) + 1) =>
    listeners.get(type)!({
      clientX,
      clientY,
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
    })
  return { view, multitrack, send }
}

test('a press that moves 2 pixels sideways leaves no range and the cursor at the press', () => {
  const { multitrack, send } = setup()
  send('pointerdown', 50)
  send('pointermove', 52)
  assert.equal(multitrack.range, null)
  assert.equal(multitrack.cursor, 50)
  send('pointerup', 52)
  assert.equal(multitrack.range, null)
  assert.equal(multitrack.cursor, 50)
})

test('a press that moves 3 pixels selects from the pressed position to the release', () => {
  const { multitrack, send } = setup()
  send('pointerdown', 50)
  send('pointermove', 53)
  send('pointerup', 53)
  assert.deepEqual(multitrack.range, { start: 50, end: 53 })
})

test('a drag that comes back within 1 pixel of the press leaves no range', () => {
  const { multitrack, send } = setup()
  send('pointerdown', 50)
  send('pointermove', 90)
  assert.deepEqual(multitrack.range, { start: 50, end: 90 })
  send('pointermove', 51)
  send('pointerup', 51)
  assert.equal(multitrack.range, null)
  assert.equal(multitrack.cursor, 50)
})

test('a press that moves 40 pixels straight down leaves no range', () => {
  const { multitrack, send } = setup()
  const y = trackPitch(0) + 1
  send('pointerdown', 50, y)
  send('pointermove', 50, y + 40)
  send('pointerup', 50, y + 40)
  assert.equal(multitrack.range, null)
  assert.equal(multitrack.cursor, 50)
})
