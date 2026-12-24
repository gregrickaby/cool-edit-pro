// The Favorites menu and its dialog. It lists the saved favorites below Edit Favorites and its separator, greys them
// while no effect can run, and opens Edit Favorites. main.ts builds it with the library and the callbacks that reach the page.

import type { FavoriteEntry, PresetLibrary } from '../../application/presets.ts'
import type { FavoritesOptions, openFavorites } from './favorites-dialog.ts'
import type { MenuListItem } from '../shell/menus.ts'

export interface FavoritesDeps {
  library: Pick<PresetLibrary, 'favorites'>
  /** Redraws the Organizer's Favorites tab. */
  refreshPresets: () => Promise<void>
  /** True when a favorite can run now: there's audio and nothing else is processing. */
  canRun: () => boolean
  run: (steps: FavoriteEntry['steps'], name: string) => void
  setStatus: (message: string) => void
  pickFile: FavoritesOptions['pickFile']
  closeMenus: () => void
  /** Replaces the list in the pop-up of the top menu named `name`, as `fillMenuList` does for the menu bar. */
  fillMenuList: (name: string, items: readonly MenuListItem[], empty: string, keep?: number) => void
  /** Opens the dialog; main.ts binds the library and the import into it. */
  openFavorites: (options: Omit<FavoritesOptions, 'library' | 'importText'>) => ReturnType<typeof openFavorites>
}

export interface Favorites {
  /** Opens Edit Favorites. */
  openDialog: () => void
  /** Reads the saved favorites and refills the menu. */
  load: () => Promise<void>
  /** Greys or enables the menu's favorites; refills only when the value changes. */
  setEnabled: (enabled: boolean) => void
}

export function createFavorites(deps: FavoritesDeps): Favorites {
  let list: readonly FavoriteEntry[] = []
  let enabled = false

  function fill() {
    deps.fillMenuList(
      'Favorites',
      list.map((f) => ({
        label: f.name,
        disabled: !enabled,
        choose: () => {
          deps.closeMenus()
          deps.run(f.steps, f.name)
        },
      })),
      'No favorites',
      2,
    )
  }

  async function load() {
    list = await deps.library.favorites()
    fill()
  }

  function openDialog() {
    deps.openFavorites({
      changed: async () => {
        await Promise.all([deps.refreshPresets(), load()])
      },
      canRun: deps.canRun,
      run: (f) => deps.run(f.steps, f.name),
      status: deps.setStatus,
      pickFile: deps.pickFile,
    })
  }

  function setEnabled(next: boolean) {
    if (next === enabled) return
    enabled = next
    fill()
  }

  return { openDialog, load, setEnabled }
}
