import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FavoriteEntry } from '../../../src/application/presets.ts'
import { favoriteButtons, favoriteLabel, reselect } from '../../../src/presentation/favorites/favorites-model.ts'

const fav = (id: string, name: string, builtIn = false): FavoriteEntry => ({ id, name, builtIn, steps: [] })

test('a user favorite can be renamed and deleted', () => {
  const f = fav('1', 'Mine')
  assert.deepEqual(favoriteButtons(f, 'Mine'), { nameEditable: true, save: false, remove: true })
  assert.equal(favoriteButtons(f, 'Mine 2').save, true)
  assert.equal(favoriteButtons(f, '  ').save, false)
})

test('a built-in favorite is read-only', () => {
  assert.deepEqual(favoriteButtons(fav('b', 'Chain', true), 'New name'), {
    nameEditable: false,
    save: false,
    remove: false,
  })
})

test('with nothing selected every edit is off', () => {
  assert.deepEqual(favoriteButtons(null, 'x'), { nameEditable: false, save: false, remove: false })
})

test('built-in favorites are marked in the list', () => {
  assert.equal(favoriteLabel(fav('b', 'Chain', true)), 'Chain *')
  assert.equal(favoriteLabel(fav('1', 'Mine')), 'Mine')
})

test('reselect keeps the favorite or falls back to the nearest row', () => {
  const list = [fav('a', 'A'), fav('b', 'B'), fav('c', 'C')]
  assert.equal(reselect(list, 'b', 0), 1)
  assert.equal(reselect(list, 'gone', 5), 2)
  assert.equal(reselect(list, null, 1), 1)
  assert.equal(reselect([], 'a', 0), -1)
})
