// The preset library: built-in presets and favorites, plus the user's own, saved in storage.
// Built-ins can't be renamed, replaced or deleted.

import {
  builtInBundle,
  bundleToJson,
  checkFavorite,
  checkPreset,
  factoryPresets,
  standardFavorites,
  parsePresetFile,
  presetToJson,
  sameSettings,
  type EffectId,
  type EffectStep,
  type Favorite,
  type Preset,
} from '../domain/presets.ts'
import { safeFileName } from '../domain/file-name.ts'
import type { PresetBackend, TextFiles } from './ports.ts'

export type StoredPreset = Preset & { id: string }
export type StoredFavorite = Favorite & { id: string }
export type PresetEntry = StoredPreset & { builtIn: boolean }
export type FavoriteEntry = StoredFavorite & { builtIn: boolean }

/** A JSON file name safe on every common file system. */
export function presetFileName(name: string): string {
  return `${safeFileName(name)}.json`
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

function builtIns(): { presets: PresetEntry[]; favorites: FavoriteEntry[] } {
  const b = builtInBundle()
  return {
    presets: [...b.presets, ...factoryPresets()].map((p, i) =>
      Object.assign(p, { id: `builtin-preset-${i}`, builtIn: true }),
    ),
    favorites: [...b.favorites, ...standardFavorites()].map((f, i) =>
      Object.assign(f, { id: `builtin-favorite-${i}`, builtIn: true }),
    ),
  }
}

/** "Name", or "Name (2)", "Name (3)"… if that's taken. */
function freeName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name
  let n = 2
  while (taken.includes(`${name} (${n})`)) n++
  return `${name} (${n})`
}

// Stored entries may come from an older format. Each goes through the same reader as an imported file.
// An entry the reader refuses is skipped, so one bad record can't break the menu.
function readStored<T extends { id: string }, U>(
  stored: readonly T[],
  read: (v: unknown) => U,
): (U & { id: string; builtIn: false })[] {
  const out: (U & { id: string; builtIn: false })[] = []
  for (const entry of stored) {
    try {
      out.push({ ...read(entry), id: entry.id, builtIn: false })
    } catch {
      continue
    }
  }
  return out
}

export class PresetLibrary {
  #backend: PresetBackend
  #files: TextFiles
  #newId: () => string

  constructor(backend: PresetBackend, files: TextFiles, newId: () => string) {
    this.#backend = backend
    this.#files = files
    this.#newId = newId
  }

  /** Every preset, built-ins first, then the user's sorted by name. Pass an effect to filter. */
  async presets(effect?: EffectId): Promise<PresetEntry[]> {
    const stored = await this.#backend.presets.all()
    const user = readStored(stored, checkPreset).toSorted(byName)
    const all = [...builtIns().presets, ...user]
    return effect ? all.filter((p) => p.effect === effect) : all
  }

  /** Every favorite, built-ins first, then the user's sorted by name. */
  async favorites(): Promise<FavoriteEntry[]> {
    const stored = await this.#backend.favorites.all()
    const user = readStored(stored, checkFavorite).toSorted(byName)
    return [...builtIns().favorites, ...user]
  }

  /** Saves a preset. A user preset of the same effect and name is replaced. */
  async savePreset(preset: Preset): Promise<StoredPreset> {
    const p = checkPreset(preset)
    const same = (await this.presets(p.effect)).find((x) => x.name === p.name)
    if (same?.builtIn) throw new Error(`A built-in preset is already called “${p.name}”.`)
    const stored = { ...p, id: same?.id ?? this.#newId() }
    await this.#backend.presets.put(stored.id, stored)
    return stored
  }

  async renamePreset(id: string, name: string): Promise<void> {
    const list = await this.presets()
    const p = this.#userEntry(list, id, 'preset')
    const checked = checkPreset({ ...p, name })
    if (list.some((x) => x.id !== id && x.effect === p.effect && x.name === checked.name))
      throw new Error(`A preset is already called “${checked.name}”.`)
    await this.#backend.presets.put(id, { ...checked, id })
  }

  async deletePreset(id: string): Promise<void> {
    this.#userEntry(await this.presets(), id, 'preset')
    await this.#backend.presets.delete(id)
  }

  /** Saves a favorite. A user favorite of the same name is replaced. */
  async saveFavorite(name: string, steps: readonly EffectStep[]): Promise<StoredFavorite> {
    const f = checkFavorite({ name, steps })
    const same = (await this.favorites()).find((x) => x.name === f.name)
    if (same?.builtIn) throw new Error(`A built-in favorite is already called “${f.name}”.`)
    const stored = { ...f, id: same?.id ?? this.#newId() }
    await this.#backend.favorites.put(stored.id, stored)
    return stored
  }

  async renameFavorite(id: string, name: string): Promise<void> {
    const list = await this.favorites()
    const f = this.#userEntry(list, id, 'favorite')
    const checked = checkFavorite({ ...f, name })
    if (list.some((x) => x.id !== id && x.name === checked.name))
      throw new Error(`A favorite is already called “${checked.name}”.`)
    await this.#backend.favorites.put(id, { ...checked, id })
  }

  async deleteFavorite(id: string): Promise<void> {
    this.#userEntry(await this.favorites(), id, 'favorite')
    await this.#backend.favorites.delete(id)
  }

  /**
   * Adds the presets and favorites in a file. Exact copies of ones already saved are skipped,
   * and a new one whose name is taken gets a number. A bad file adds nothing.
   */
  async importText(text: string): Promise<{ added: number; skipped: number }> {
    const bundle = parsePresetFile(text)
    const presets = await this.presets()
    const favorites = await this.favorites()
    let added = 0
    let skipped = 0
    for (const p of bundle.presets) {
      const sameEffect = presets.filter((x) => x.effect === p.effect)
      if (sameEffect.some((x) => x.name === p.name && sameSettings(x, p))) {
        skipped++
        continue
      }
      const stored = {
        ...p,
        name: freeName(
          p.name,
          sameEffect.map((x) => x.name),
        ),
        id: this.#newId(),
      } as StoredPreset
      await this.#backend.presets.put(stored.id, stored)
      presets.push({ ...stored, builtIn: false })
      added++
    }
    for (const f of bundle.favorites) {
      const copy = favorites.some(
        (x) =>
          x.name === f.name &&
          x.steps.length === f.steps.length &&
          x.steps.every((s, i) => sameSettings(s, f.steps[i])),
      )
      if (copy) {
        skipped++
        continue
      }
      const stored = {
        ...f,
        name: freeName(
          f.name,
          favorites.map((x) => x.name),
        ),
        id: this.#newId(),
      }
      await this.#backend.favorites.put(stored.id, stored)
      favorites.push({ ...stored, builtIn: false })
      added++
    }
    return { added, skipped }
  }

  /** Downloads every preset and favorite, built-ins included, as one bundle file. */
  async exportAll(): Promise<void> {
    const presets = (await this.presets()).map((p) => ({ effect: p.effect, name: p.name, params: p.params }) as Preset)
    const favorites = (await this.favorites()).map((f) => ({ name: f.name, steps: f.steps }))
    this.#files.download('cool-edit-pro-presets.json', bundleToJson({ presets, favorites }))
  }

  /** Downloads one preset as its own file. */
  async exportPreset(id: string): Promise<void> {
    const p = (await this.presets()).find((x) => x.id === id)
    if (!p) throw new Error('That preset no longer exists.')
    this.#files.download(presetFileName(p.name), presetToJson(p))
  }

  #userEntry<T extends { id: string; builtIn: boolean }>(list: readonly T[], id: string, kind: string): T {
    const entry = list.find((x) => x.id === id)
    if (!entry) throw new Error(`That ${kind} no longer exists.`)
    if (entry.builtIn) throw new Error(`A built-in ${kind} can’t be renamed or deleted.`)
    return entry
  }
}
