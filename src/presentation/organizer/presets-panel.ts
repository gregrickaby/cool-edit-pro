// The Favorites tab's list of favorites to run.

import { errorText } from '../../domain/error-text.ts'
import type { FavoriteEntry, PresetLibrary } from '../../application/presets.ts'
import type { EffectStep } from '../../domain/settings.ts'

export interface PresetsPanelElements {
  favorites: HTMLElement
}

export interface PresetsPanelOptions {
  library: PresetLibrary
  elements: PresetsPanelElements
  run: (steps: readonly EffectStep[], label: string) => void
  status: (message: string) => void
}

export class PresetsPanel {
  #lib: PresetLibrary
  #el: PresetsPanelElements
  #run: PresetsPanelOptions['run']
  #status: PresetsPanelOptions['status']
  #runButtons: HTMLButtonElement[] = []
  #enabled = false

  constructor(o: PresetsPanelOptions) {
    this.#lib = o.library
    this.#el = o.elements
    this.#run = o.run
    this.#status = o.status
    void this.#try(() => this.refresh())
  }

  /** Favorites can run only when there's audio and nothing else is processing. */
  setEnabled(on: boolean): void {
    this.#enabled = on
    for (const b of this.#runButtons) b.disabled = !on
  }

  async refresh(): Promise<void> {
    this.#renderFavorites(await this.#lib.favorites())
  }

  #renderFavorites(favorites: readonly FavoriteEntry[]) {
    this.#runButtons = []
    this.#el.favorites.replaceChildren(
      ...favorites.map((f) => {
        const row = document.createElement('div')
        row.className = 'fav'
        const run = document.createElement('button')
        run.textContent = f.name
        run.disabled = !this.#enabled
        run.addEventListener('click', () => this.#run(f.steps, f.name))
        this.#runButtons.push(run)
        row.append(run)
        if (!f.builtIn) {
          const del = document.createElement('button')
          del.textContent = 'Del'
          del.title = `Delete “${f.name}”`
          del.addEventListener(
            'click',
            () =>
              void this.#try(async () => {
                await this.#lib.deleteFavorite(f.id)
                this.#status(`Deleted favorite “${f.name}”.`)
                await this.refresh()
              }),
          )
          row.append(del)
        }
        return row
      }),
    )
  }

  async #try(fn: () => Promise<void>) {
    try {
      await fn()
    } catch (e) {
      this.#status(errorText(e))
    }
  }
}
