import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '../../../src/domain/editor.ts'
import type { Tempo } from '../../../src/domain/tempo.ts'
import { LiveTake } from '../../../src/presentation/edit-view/live-take.ts'
import { WaveView, type WaveViewElements } from '../../../src/presentation/edit-view/wave-view.ts'

const g = globalThis as Record<string, unknown>
g.ResizeObserver = class {
  observe() {}
}
g.window = { devicePixelRatio: 1, addEventListener() {} }
g.document = { documentElement: {}, activeElement: null }
g.getComputedStyle = () => ({ getPropertyValue: () => '#000' })

/** A drawn view that counts its full draws through `rendered`. `size` is every canvas's CSS size. */
function setup() {
  const size = { width: 100, height: 100 }
  const context = new Proxy({}, { get: () => () => {}, set: () => true })
  const element = () => ({
    width: 0,
    height: 0,
    style: {},
    hidden: false,
    textContent: '',
    value: '',
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, ...size }),
    getClientRects: () => [{}],
    closest: () => null,
    addEventListener() {},
  })
  const names = 'wave playhead amp ruler overview waveWrap empty corner time len selBegin selEnd selLen'.split(' ')
  const elements = Object.fromEntries([...names, 'viewBegin', 'viewEnd', 'viewLen'].map((n) => [n, element()]))
  const format = { sampleRate: 48000, bits: 32, channels: 1 } as const
  const editor = new Editor({ format, data: [new Float32Array(1000)] })
  let draws = 0
  const view = new WaveView({
    elements: elements as unknown as WaveViewElements,
    editor,
    playhead: () => 10,
    recording: () => false,
    stopPlayback() {},
    rendered: () => void draws++,
    tempo: () => ({ bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 100, startMs: 0 }) satisfies Tempo,
    formats: { time: 'decimal', amp: 'decibels' },
    formatsChanged() {},
  })
  view.fit()
  view.render()
  return { view, size, editor, draws: () => draws }
}

test('renderFrame draws nothing but the playhead while nothing else changed', () => {
  const s = setup()
  s.view.renderFrame()
  assert.equal(s.draws(), 1)
})

test('renderFrame draws in full during a live take', () => {
  const s = setup()
  const format = s.editor.format
  s.view.setLive({
    take: new LiveTake(1),
    layout: () => ({ file: s.editor.data, at: 1000, replaced: 0, lanes: [0] }),
    sampleRate: format.sampleRate,
  })
  s.view.renderFrame()
  assert.equal(s.draws(), 2)
})

test('renderFrame draws in full after only a canvas height changes', () => {
  const s = setup()
  s.size.height = 200
  s.view.renderFrame()
  assert.equal(s.draws(), 2)
})

test('renderFrame draws in full after a canvas changes size', () => {
  const s = setup()
  s.size.width = 200
  s.view.renderFrame()
  assert.equal(s.draws(), 2)
})

test('renderFrame draws in full after the pixel ratio changes, with the same size in device pixels', () => {
  const s = setup()
  const window = g.window as { devicePixelRatio: number }
  window.devicePixelRatio = 2
  s.size.width = 50
  s.size.height = 50
  s.view.renderFrame()
  window.devicePixelRatio = 1
  assert.equal(s.draws(), 2)
})
