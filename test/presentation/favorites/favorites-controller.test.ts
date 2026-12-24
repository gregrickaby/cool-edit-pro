import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FavoriteEntry } from '../../../src/application/presets.ts'
import { createFavorites, type FavoritesDeps } from '../../../src/presentation/favorites/favorites-controller.ts'
import type { FavoritesOptions } from '../../../src/presentation/favorites/favorites-dialog.ts'
import type { MenuListItem } from '../../../src/presentation/shell/menus.ts'

function favorite(name: string): FavoriteEntry {
  return { id: name, name, steps: [{ effect: name }], builtIn: false } as unknown as FavoriteEntry
}

const pickFile: FavoritesDeps['pickFile'] = async () => null

interface Fill {
  name: string
  items: readonly MenuListItem[]
  empty: string
  keep: number | undefined
}

function setup(list: FavoriteEntry[] = [favorite('A'), favorite('B')]) {
  const log: string[] = []
  const fills: Fill[] = []
  const opened: Omit<FavoritesOptions, 'library' | 'importText'>[] = []
  const runs: FavoriteEntry['steps'][] = []
  const state = { canRun: true, list }
  const deps: FavoritesDeps = {
    library: { favorites: async () => state.list },
    refreshPresets: async () => void log.push('refreshPresets'),
    canRun: () => state.canRun,
    run: (steps, name) => {
      runs.push(steps)
      log.push(`run ${name}`)
    },
    setStatus: (message) => void log.push(`status ${message}`),
    pickFile,
    closeMenus: () => void log.push('close'),
    fillMenuList: (name, items, empty, keep) => void fills.push({ name, items, empty, keep }),
    openFavorites: (options) => {
      opened.push(options)
      return { close: () => {} } as ReturnType<FavoritesDeps['openFavorites']>
    },
  }
  return { favorites: createFavorites(deps), fills, log, opened, runs, state }
}

test('load fills the Favorites menu with one disabled item per favorite', async () => {
  const { favorites, fills } = setup()
  await favorites.load()
  assert.equal(fills.length, 1)
  assert.equal(fills[0]?.name, 'Favorites')
  assert.equal(fills[0]?.empty, 'No favorites')
  assert.equal(fills[0]?.keep, 2)
  assert.deepEqual(
    fills[0]?.items.map((i) => [i.label, i.disabled]),
    [
      ['A', true],
      ['B', true],
    ],
  )
})

test('load with no favorites fills an empty list', async () => {
  const { favorites, fills } = setup([])
  await favorites.load()
  assert.equal(fills[0]?.items.length, 0)
})

test('setEnabled refills with enabled items, and does nothing for the same value', async () => {
  const { favorites, fills } = setup()
  await favorites.load()
  favorites.setEnabled(false)
  assert.equal(fills.length, 1)
  favorites.setEnabled(true)
  assert.equal(fills.length, 2)
  assert.deepEqual(
    fills[1]?.items.map((i) => i.disabled),
    [false, false],
  )
  favorites.setEnabled(true)
  assert.equal(fills.length, 2)
})

test('choosing a favorite closes the menus, then runs its steps with its name', async () => {
  const { favorites, fills, log, runs, state } = setup()
  await favorites.load()
  fills[0]?.items[1]?.choose()
  assert.deepEqual(log, ['close', 'run B'])
  assert.equal(runs[0], state.list[1]!.steps)
})

test('the dialog gets the callbacks, and run runs the favorite', () => {
  const { favorites, opened, log, runs, state } = setup()
  favorites.openDialog()
  const o = opened[0]!
  assert.equal(o.canRun(), true)
  state.canRun = false
  assert.equal(o.canRun(), false)
  o.status('hi')
  const c = favorite('C')
  o.run(c)
  assert.deepEqual(log, ['status hi', 'run C'])
  assert.equal(runs[0], c.steps)
  assert.equal(o.pickFile, pickFile)
})

test('a change in the dialog refreshes the presets and reloads the favorites', async () => {
  const { favorites, opened, fills, log, state } = setup()
  favorites.openDialog()
  state.list = [favorite('Z')]
  await opened[0]!.changed()
  assert.deepEqual(log, ['refreshPresets'])
  assert.equal(fills.length, 1)
  assert.deepEqual(
    fills[0]?.items.map((i) => i.label),
    ['Z'],
  )
})
