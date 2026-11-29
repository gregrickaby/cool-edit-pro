import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAnalysisWindows, type AnalysisWindowsDeps } from '../../../src/presentation/analysis/analysis-windows.ts'
import type {
  AnalysisWindow,
  AnalysisWindowOptions,
} from '../../../src/presentation/analysis/frequency-analysis-window.ts'
import type { PhaseAnalysisOptions } from '../../../src/presentation/analysis/phase-analysis-window.ts'

interface Fakes {
  hasAudio?: boolean
  playhead?: number | null
}

class FakeWindow implements AnalysisWindow {
  closed = false
  refreshes = 0
  focuses = 0
  refresh() {
    this.refreshes++
  }
  focus() {
    this.focuses++
  }
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const state = { hasAudio: f.hasAudio ?? true, playhead: f.playhead ?? null, cursor: 2 }
  const frequency: { win: FakeWindow; options: AnalysisWindowOptions }[] = []
  const phase: { win: FakeWindow; options: PhaseAnalysisOptions }[] = []
  const channels = [new Float32Array(4)]
  const selection = { start: 1, end: 3 }
  const deps: AnalysisWindowsDeps = {
    session: {
      actionState: () => ({ hasAudio: state.hasAudio }) as ReturnType<AnalysisWindowsDeps['session']['actionState']>,
      beginDraw: () => {
        log.push('begin')
        return true
      },
      drawFrame: (left, right) => {
        log.push(`frame ${left} ${right}`)
        return true
      },
      endDraw: () => {
        log.push('end')
        return 7
      },
    },
    editor: {
      data: channels,
      format: { sampleRate: 44100 } as AnalysisWindowsDeps['editor']['format'],
      get cursor() {
        return state.cursor
      },
      selection,
      channel: 'left',
    },
    playhead: () => state.playhead,
    setStatus: (message) => void log.push(`status ${message}`),
    render: () => void log.push('render'),
    updateButtons: () => void log.push('updateButtons'),
    openFrequencyAnalysis: (options) => {
      const win = new FakeWindow()
      frequency.push({ win, options })
      return win
    },
    openPhaseAnalysis: (options) => {
      const win = new FakeWindow()
      phase.push({ win, options })
      return win
    },
  }
  return { windows: createAnalysisWindows(deps), state, log, frequency, phase, channels, selection }
}

test('show opens a frequency window with a source and the status line', () => {
  const { windows, frequency, log } = setup()
  windows.show('frequency')
  assert.equal(frequency.length, 1)
  frequency[0]!.options.status('hi')
  assert.deepEqual(log, ['status hi'])
  assert.equal(typeof frequency[0]!.options.source, 'function')
})

test('a second show focuses the open window instead of opening another', () => {
  const { windows, frequency } = setup()
  windows.show('frequency')
  windows.show('frequency')
  assert.equal(frequency.length, 1)
  assert.equal(frequency[0]!.win.focuses, 1)
})

test('show opens a new window after the old one closed', () => {
  const { windows, frequency } = setup()
  windows.show('frequency')
  frequency[0]!.win.closed = true
  windows.show('frequency')
  assert.equal(frequency.length, 2)
  assert.equal(frequency[0]!.win.focuses, 0)
})

test('the two kinds are kept apart', () => {
  const { windows, frequency, phase } = setup()
  windows.show('phase')
  windows.show('frequency')
  assert.equal(frequency.length, 1)
  assert.equal(phase.length, 1)
})

test('the phase window gets the draw actions', () => {
  const { windows, phase, log } = setup()
  windows.show('phase')
  const draw = phase[0]!.options.draw
  assert.equal(draw.begin(), true)
  assert.equal(draw.frame(0.5, -0.5), true)
  assert.deepEqual(log, ['begin', 'frame 0.5 -0.5'])
  assert.equal(draw.end(), 7)
  assert.deepEqual(log.slice(2), ['end', 'render', 'updateButtons'])
})

test('source is null when there is no audio', () => {
  const { windows, frequency } = setup({ hasAudio: false })
  windows.show('frequency')
  assert.equal(frequency[0]!.options.source(), null)
})

test('source reads the editor and the playhead when called', () => {
  const { windows, frequency, state, channels, selection } = setup({ playhead: 10 })
  windows.show('frequency')
  const { source } = frequency[0]!.options
  assert.deepEqual(source(), {
    channels,
    sampleRate: 44100,
    cursor: 2,
    selection,
    edit: 'left',
    playhead: 10,
  })
  state.playhead = null
  assert.equal(source()!.playhead, null)
  state.cursor = 3
  assert.equal(source()!.cursor, 3)
})

test('refresh refreshes only the open windows', () => {
  const { windows, frequency, phase } = setup()
  windows.refresh()
  windows.show('frequency')
  windows.show('phase')
  windows.refresh()
  assert.equal(frequency[0]!.win.refreshes, 1)
  assert.equal(phase[0]!.win.refreshes, 1)
  phase[0]!.win.closed = true
  windows.refresh()
  assert.equal(frequency[0]!.win.refreshes, 2)
  assert.equal(phase[0]!.win.refreshes, 1)
})
