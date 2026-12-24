// Favorites > Edit Favorites: the app's favorites in Cool Edit's Favorites dialog. Rename, delete, and run by double-click.

import { errorText } from '../../domain/error-text.ts'
import type { FavoriteEntry, PresetLibrary } from '../../application/presets.ts'
import { PRESET_FILE_MAX_BYTES } from '../../domain/presets.ts'
import { dialogs } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import { FAVORITES_HELP, openHelp } from '../help-pages.ts'
import type { DialogHandle } from '../dialog.ts'
import {
  FAV_EXTRA_CONTROLS,
  FAV_GREYED_IDS,
  FAV_ID,
  FAV_TABS,
  favoriteButtons,
  favoriteLabel,
  reselect,
} from './favorites-model.ts'

export interface FavoritesOptions {
  library: PresetLibrary
  /** Imports a preset file's text into the library. */
  importText: PresetLibrary['importText']
  /** Redraws the Favorites tab after a change. */
  changed: () => Promise<void>
  /** True when a favorite can run now: there's audio and nothing else is processing. */
  canRun: () => boolean
  run: (favorite: FavoriteEntry) => void
  status: (message: string) => void
  /** Asks for one file and reads it, refusing one over `maxBytes` before reading. Resolves null on cancel. */
  pickFile: (accept: string, maxBytes: number) => Promise<{ name: string; bytes: Uint8Array } | null>
}

/** Opens the dialog. */
export function openFavorites(o: FavoritesOptions): DialogHandle {
  const base = dialogs['app/186']
  const h = openDialog(
    { ...base, controls: [...base.controls, ...FAV_EXTRA_CONTROLS] },
    {
      tabs: FAV_TABS,
      disabled: FAV_GREYED_IDS,
    },
  )
  h.onHelp(() => openHelp(FAVORITES_HELP))
  let list: FavoriteEntry[] = []
  let selected = -1

  const current = () => list[selected] ?? null
  const fail = (e: unknown) => o.status(errorText(e))

  const sync = () => {
    const f = current()
    const name = String(h.value(FAV_ID.name))
    const b = favoriteButtons(f, name)
    h.setEnabled(FAV_ID.name, b.nameEditable)
    h.setEnabled(FAV_ID.save, b.save)
    h.setEnabled(FAV_ID.remove, b.remove)
  }

  const draw = (index: number) => {
    selected = index
    h.setOptions(FAV_ID.list, list.map(favoriteLabel), index >= 0 ? index : undefined)
    h.setValue(FAV_ID.name, current()?.name ?? '')
    sync()
  }

  const load = async (keepId: string | null, fallback: number) => {
    list = await o.library.favorites()
    if (h.closed) return
    draw(reselect(list, keepId, fallback))
  }

  const change = async (work: () => Promise<void>, keepId: string | null) => {
    try {
      await work()
      await o.changed()
      await load(keepId, selected)
    } catch (e) {
      fail(e)
    }
  }

  const listEl = h.control(FAV_ID.list)
  h.onCommand(FAV_ID.list, () => {
    const at = listEl instanceof HTMLSelectElement ? listEl.selectedIndex : -1
    selected = at
    h.setValue(FAV_ID.name, current()?.name ?? '')
    sync()
  })
  listEl?.addEventListener('dblclick', () => {
    const f = current()
    if (!f) return
    if (!o.canRun()) {
      o.status('Open a file first, or wait for the current effect to finish.')
      return
    }
    h.close()
    o.run(f)
  })
  h.onCommand(FAV_ID.name, sync)
  h.onCommand(FAV_ID.save, () => {
    const f = current()
    if (!f) return
    const name = String(h.value(FAV_ID.name)).trim()
    void change(async () => {
      await o.library.renameFavorite(f.id, name)
      o.status(`Renamed favorite “${f.name}” to “${name}”.`)
    }, f.id)
  })
  h.onCommand(FAV_ID.remove, () => {
    const f = current()
    if (!f) return
    void change(async () => {
      await o.library.deleteFavorite(f.id)
      o.status(`Deleted favorite “${f.name}”.`)
    }, null)
  })

  h.onCommand(FAV_ID.importFile, () => {
    const keepId = current()?.id ?? null
    o.pickFile('.json,application/json', PRESET_FILE_MAX_BYTES)
      .then((file) => {
        if (!file) return
        return change(async () => {
          const { added, skipped } = await o.importText(new TextDecoder().decode(file.bytes))
          o.status(`Imported ${added} from “${file.name}”${skipped ? `, skipped ${skipped} already saved` : ''}.`)
        }, keepId)
      })
      .catch(fail)
  })
  h.onCommand(FAV_ID.exportAll, () => void o.library.exportAll().catch(fail))

  void load(null, 0).catch(fail)
  return h
}
