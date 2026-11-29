// A track's effects rack (Cool Edit's dialog 649, Real Time Effects Configuration), opened by the track's FX button:
// the effects to pick from, the track's rack, and Add, Remove, Move Up and Move Down. OK sets the rack.

import type { TrackFx } from '../../domain/multitrack.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { MULTITRACK_HELP, openHelp } from '../help-pages.ts'
import { EFFECTS_RACK_ID as ID, addFx, moveFx, removeFx } from './effects-rack-model.ts'

export interface EffectsRackOptions {
  /** The effects to pick from, as `availableFx` gives them. */
  available: readonly TrackFx[]
  /** The track's rack. */
  rack: readonly TrackFx[]
  /** Called on OK with the new rack. */
  apply: (rack: TrackFx[]) => void
}

/** Opens the effects rack of one track. */
export function openEffectsRack(o: EffectsRackOptions): DialogHandle {
  const h = openDialog('app/649')
  h.onHelp(() => openHelp(MULTITRACK_HELP))
  let rack = [...o.rack]
  const picked = (id: number) => {
    const list = h.control(id)
    return list instanceof HTMLSelectElement ? list.selectedIndex : -1
  }
  const show = (selected: number) => {
    h.setOptions(
      ID.current,
      rack.map((f) => f.name),
      selected >= 0 && selected < rack.length ? selected : undefined,
    )
    const at = picked(ID.current)
    h.setEnabled(ID.remove, at >= 0)
    h.setEnabled(ID.moveUp, at > 0)
    h.setEnabled(ID.moveDown, at >= 0 && at < rack.length - 1)
  }
  h.setOptions(
    ID.available,
    o.available.map((f) => f.name),
    o.available.length ? 0 : undefined,
  )
  h.setEnabled(ID.add, o.available.length > 0)
  show(rack.length ? 0 : -1)

  h.onCommand(ID.current, () => show(picked(ID.current)))
  h.onCommand(ID.add, () => {
    const fx = o.available[picked(ID.available)]
    if (!fx) return
    rack = addFx(rack, fx)
    show(rack.length - 1)
  })
  h.onCommand(ID.remove, () => {
    const at = picked(ID.current)
    rack = removeFx(rack, at)
    show(Math.min(at, rack.length - 1))
  })
  const move = (by: -1 | 1) => {
    const moved = moveFx(rack, picked(ID.current), by)
    rack = moved.rack
    show(moved.index)
  }
  h.onCommand(ID.moveUp, () => move(-1))
  h.onCommand(ID.moveDown, () => move(1))
  h.onCommand(ID.ok, () => {
    o.apply(rack)
    h.close()
  })
  return h
}
