// The Multitrack View's deck and the switch between the Edit View and the Multitrack View: the deck's time boxes, the
// source the transport plays in the Multitrack View, and the remembered view. main.ts builds it with the session and the
// callbacks that reach the rest of the page.

import type { Multitrack } from '../../application/multitrack.ts'
import { sessionFrames } from '../../domain/multitrack.ts'
import type { MultitrackView } from './multitrack-view.ts'
import { selectionFields } from './multitrack-view-model.ts'
import type { PlaySource } from '../edit-view/transport.ts'
import { formatLengthAs, formatTimeAs, parseTimeAs, type SelectionField, type TimeFormat } from '../waveform.ts'

export interface MultitrackShellDeps {
  multitrack: Pick<Multitrack, 'session' | 'cursor' | 'range' | 'tempo' | 'mix'>
  /** Lazy, because the view is built after the shell. */
  mtView: () => Pick<MultitrackView, 'typeTime' | 'visible'>
  timeFormat: () => TimeFormat
  customFps: () => number
  /** The play cursor in frames, or null when not playing. */
  playhead: () => number | null
  stopPlayback: () => void
  renderMultitrack: () => void
  /** The deck's text field with this id. */
  text: (id: string) => { textContent: string | null }
  /** The deck's time box with this id. */
  input: (id: string) => { value: string }
  activeElement: () => object | null
  storage: Pick<Storage, 'getItem' | 'setItem'>
  /** Whether the Multitrack View shows. main.ts keeps the flag, which the page reads while it is still being built. */
  shown: () => boolean
  setShown: (on: boolean) => void
  closeWindows: () => void
  closeMenus: () => void
  setSource: (source: PlaySource | null) => void
  /** Shows the menu bar, toolbars and area of the view, and hides the other's. */
  setChromeShown: (on: boolean) => void
  updateTrackControls: () => void
  syncEnvelopeButtons: () => void
  syncEditChannelButtons: () => void
  render: () => void
  updateButtons: () => void
}

export interface MultitrackShell {
  /** Applies a time typed into the deck's Sel or View boxes to the session. False in the Edit View. */
  typedIntoSession: (kind: 'sel' | 'view', field: SelectionField, text: string) => boolean
  /** Shows the play cursor, or the cursor when stopped, the selection, the view and the session's length in the deck. */
  showDeck: () => void
  /** The source the transport plays in the Multitrack View. */
  player: PlaySource
  /** Whether the Multitrack View was the last view shown. */
  wasShown: () => boolean
  /** Switches between the Edit View and the Multitrack View. */
  show: (on: boolean) => void
}

/** Where the last view shown is kept, so a reload comes back to it. */
const VIEW_KEY = 'cool-edit-pro-view'

export function createMultitrackShell(deps: MultitrackShellDeps): MultitrackShell {
  const { multitrack, storage } = deps

  function typedIntoSession(kind: 'sel' | 'view', field: SelectionField, text: string): boolean {
    if (!deps.shown()) return false
    const frames = parseTimeAs(
      deps.timeFormat(),
      text,
      multitrack.session.sampleRate,
      deps.customFps(),
      multitrack.tempo,
      field !== 'length',
    )
    if (frames !== null) {
      if (kind === 'sel') deps.stopPlayback()
      deps.mtView().typeTime(kind, field, frames)
    }
    deps.renderMultitrack()
    return true
  }

  function showDeck() {
    if (!deps.shown()) return
    const rate = multitrack.session.sampleRate
    const format = deps.timeFormat()
    const at = deps.playhead() ?? multitrack.cursor
    const t = (frames: number) => formatTimeAs(format, frames, rate, deps.customFps(), multitrack.tempo)
    const len = (frames: number) => formatLengthAs(format, frames, rate, deps.customFps(), multitrack.tempo)
    deps.text('time').textContent = t(at)
    const sel = selectionFields(multitrack.range, multitrack.cursor)
    const view = deps.mtView().visible()
    const fields: [string, number | null, (frames: number) => string][] = [
      ['sel-begin', sel.begin, t],
      ['sel-end', sel.end, t],
      ['sel-len', sel.length, len],
      ['view-begin', view.start, t],
      ['view-end', view.end, t],
      ['view-len', view.end - view.start, len],
    ]
    for (const [id, frames, formatField] of fields) {
      const input = deps.input(id)
      if (deps.activeElement() !== input) input.value = frames === null ? '' : formatField(frames)
    }
    deps.text('len').textContent = len(sessionFrames(multitrack.session))
  }

  // Play in the Multitrack View mixes the session live.
  const player: PlaySource = {
    get sampleRate() {
      return multitrack.session.sampleRate
    },
    context: () => ({
      cursor: multitrack.cursor,
      selection: multitrack.range,
      // A range past the last block plays, and records over, silence to its end.
      length: Math.max(sessionFrames(multitrack.session), multitrack.range?.end ?? 0),
      view: deps.mtView().visible(),
    }),
    mix: (start, frames) => multitrack.mix(start, frames),
  }

  function wasShown(): boolean {
    try {
      return storage.getItem(VIEW_KEY) === 'multitrack'
    } catch {
      return false
    }
  }

  function show(on: boolean) {
    deps.setShown(on)
    try {
      storage.setItem(VIEW_KEY, on ? 'multitrack' : 'edit')
    } catch {
      // Without storage the view isn't remembered.
    }
    if (!on) {
      deps.closeWindows()
    }
    deps.closeMenus()
    deps.setSource(on ? player : null)
    deps.setChromeShown(on)
    if (on) {
      deps.updateTrackControls()
      deps.syncEnvelopeButtons()
      deps.renderMultitrack()
    } else {
      deps.syncEditChannelButtons()
      deps.render()
    }
    deps.updateButtons()
  }

  return { typedIntoSession, showDeck, player, wasShown, show }
}
