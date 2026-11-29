// The Multitrack View's right-click menus: the time ruler, a block, and a track's controls. Each opens a check menu
// and sends the chosen item to the setter, the action table, or the dialog opener it names. main.ts builds it with
// the session and the callbacks that reach the page.

import type { ActionName } from '../../application/actions.ts'
import type { Multitrack } from '../../application/multitrack.ts'
import type { openCheckMenu } from '../shell/context-menu.ts'
import { blockMenuRows, rulerMenuRows, trackMenuRows } from './multitrack-view-model.ts'
import type { TimeFormat } from '../waveform.ts'

export interface MultitrackMenusDeps {
  /** True while a recording or an effect holds the session; no menu opens. */
  busy: () => boolean
  multitrack: Pick<
    Multitrack,
    'snapping' | 'range' | 'selected' | 'session' | 'setTrackProps' | 'onlySoloed' | 'soloOnly'
  >
  timeFormat: () => TimeFormat
  setTimeFormat: (format: TimeFormat) => void
  act: (id: ActionName) => void
  openEffectsRack: (index: number) => void
  openRecordDevice: (index: number) => void
  showTrackEq: () => void
  /** Redraws the track controls after a menu edit. */
  updateTrackControls: () => void
  /** Redraws the view and saves the session after a track's controls change. */
  trackControlsChanged: () => void
  openCheckMenu: typeof openCheckMenu
}

export interface MultitrackMenus {
  rulerMenu: (e: MouseEvent) => void
  blockMenu: (e: MouseEvent) => void
  trackMenu: (e: MouseEvent, index: number) => void
}

export function createMultitrackMenus(deps: MultitrackMenusDeps): MultitrackMenus {
  const { multitrack } = deps

  function rulerMenu(e: MouseEvent) {
    if (deps.busy()) return
    deps.openCheckMenu(e, rulerMenuRows(deps.timeFormat(), multitrack.snapping, multitrack.range !== null), (id) => {
      if (id.startsWith('format:')) return deps.setTimeFormat(id.slice('format:'.length) as TimeFormat)
      if (id.startsWith('snap-')) return deps.act(id as ActionName)
      if (id.startsWith('zoom-')) return deps.act(id as ActionName)
      if (id === 'edit-tempo') return deps.act('edit-tempo')
    })
  }

  function blockMenu(e: MouseEvent) {
    if (deps.busy()) return
    deps.openCheckMenu(e, blockMenuRows(multitrack.selected, multitrack.range !== null), (id) =>
      deps.act(id as ActionName),
    )
  }

  function trackMenuEdit(edit: () => void) {
    edit()
    deps.updateTrackControls()
    deps.trackControlsChanged()
  }

  function trackMenu(e: MouseEvent, index: number) {
    if (deps.busy()) return
    const track = multitrack.session.tracks[index]
    if (!track) return
    const toggle = (key: 'mute' | 'solo' | 'armed') => multitrack.setTrackProps(index, { [key]: !track[key] })
    deps.openCheckMenu(
      e,
      trackMenuRows(track, multitrack.onlySoloed(index), {
        all: multitrack.session.tracks.some((t) => t.blocks.length > 0),
        selected: multitrack.selected.length > 0,
      }),
      (id) => {
        switch (id) {
          case 'track-mute':
            return trackMenuEdit(() => toggle('mute'))
          case 'track-solo':
            return trackMenuEdit(() => toggle('solo'))
          case 'track-arm':
            return trackMenuEdit(() => toggle('armed'))
          case 'track-solo-only':
            return trackMenuEdit(() => multitrack.soloOnly(index))
          case 'track-rack':
            return deps.openEffectsRack(index)
          case 'track-record-device':
            return deps.openRecordDevice(index)
          case 'track-eq':
            return deps.showTrackEq()
          default:
            return deps.act(id as ActionName)
        }
      },
    )
  }

  return { rulerMenu, blockMenu, trackMenu }
}
