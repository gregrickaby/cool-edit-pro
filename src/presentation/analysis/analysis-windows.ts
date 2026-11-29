// The Analyze windows: Frequency Analysis and Phase Analysis. It keeps one of each, opens or focuses them from the
// Analyze menu, and refreshes the open ones. main.ts builds it with the session and the callbacks that reach the page.

import type { Session } from '../../application/session.ts'
import type { Editor } from '../../domain/editor.ts'
import type { AnalysisSource, AnalysisWindow, openFrequencyAnalysis } from './frequency-analysis-window.ts'
import type { openPhaseAnalysis } from './phase-analysis-window.ts'

export interface AnalysisWindowsDeps {
  session: Pick<Session, 'actionState' | 'beginDraw' | 'drawFrame' | 'endDraw'>
  editor: Pick<Editor, 'data' | 'format' | 'cursor' | 'selection' | 'channel'>
  /** The play cursor in samples, or null when not playing. */
  playhead: () => number | null
  setStatus: (message: string) => void
  render: () => void
  updateButtons: () => void
  openFrequencyAnalysis: typeof openFrequencyAnalysis
  openPhaseAnalysis: typeof openPhaseAnalysis
}

export interface AnalysisWindows {
  /** Opens the window of this kind, or focuses it when it's open. */
  show: (kind: 'frequency' | 'phase') => void
  /** Redraws the open windows. */
  refresh: () => void
}

export function createAnalysisWindows(deps: AnalysisWindowsDeps): AnalysisWindows {
  const { session, editor } = deps
  const windows: { frequency: AnalysisWindow | null; phase: AnalysisWindow | null } = {
    frequency: null,
    phase: null,
  }

  function source(): AnalysisSource | null {
    if (!session.actionState().hasAudio) return null
    return {
      channels: editor.data,
      sampleRate: editor.format.sampleRate,
      cursor: editor.cursor,
      selection: editor.selection,
      edit: editor.channel,
      playhead: deps.playhead(),
    }
  }

  function show(kind: 'frequency' | 'phase') {
    const open = windows[kind]
    if (open && !open.closed) {
      open.focus()
      return
    }
    const o = { source, status: deps.setStatus }
    windows[kind] =
      kind === 'frequency'
        ? deps.openFrequencyAnalysis(o)
        : deps.openPhaseAnalysis({
            ...o,
            draw: {
              begin: () => session.beginDraw(),
              frame: (left, right) => session.drawFrame(left, right),
              end: () => {
                const frames = session.endDraw()
                deps.render()
                deps.updateButtons()
                return frames
              },
            },
          })
  }

  function refresh() {
    for (const w of [windows.frequency, windows.phase]) if (w && !w.closed) w.refresh()
  }

  return { show, refresh }
}
