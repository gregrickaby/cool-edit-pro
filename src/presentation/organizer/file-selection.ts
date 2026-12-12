// The Files tab's multiple selection: a plain click picks one file, Shift-click a range, Cmd or Ctrl-click one more.

export interface FileSelection {
  /** The selected files, in list order. */
  ids: string[]
  /** Where a Shift-click range starts, or null. */
  anchor: string | null
}

export interface ClickKeys {
  shift: boolean
  /** Cmd on a Mac, Ctrl elsewhere. */
  toggle: boolean
}

/** The selection after a click on `id`, given the files shown in `order`. */
export function clickSelection(
  order: readonly string[],
  current: FileSelection,
  id: string,
  keys: ClickKeys,
): FileSelection {
  if (keys.shift && current.anchor !== null) {
    const from = order.indexOf(current.anchor)
    const to = order.indexOf(id)
    if (from >= 0 && to >= 0)
      return { ids: order.slice(Math.min(from, to), Math.max(from, to) + 1), anchor: current.anchor }
  }
  if (keys.toggle) {
    const set = new Set(current.ids)
    if (set.has(id)) set.delete(id)
    else set.add(id)
    return { ids: order.filter((x) => set.has(x)), anchor: id }
  }
  return { ids: [id], anchor: id }
}

/** Drops ids that are no longer shown. An empty selection falls back to the open file, when it's shown. */
export function keepShown(order: readonly string[], current: FileSelection, openId: string | null): FileSelection {
  const ids = order.filter((x) => current.ids.includes(x))
  const anchor = current.anchor !== null && order.includes(current.anchor) ? current.anchor : null
  if (ids.length) return { ids, anchor }
  if (openId !== null && order.includes(openId)) return { ids: [openId], anchor: openId }
  return { ids: [], anchor: null }
}
