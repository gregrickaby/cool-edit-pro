import { test } from 'node:test'
import assert from 'node:assert/strict'
import { THEMES, parseTheme, themeAttribute, themeDisplayPrefs } from '../../../src/presentation/shell/theme-model.ts'
import {
  COLOR_SCHEMES,
  DEFAULT_DISPLAY_PREFS,
  applyColorScheme,
  parseColorScheme,
} from '../../../src/presentation/edit-dialogs/settings-model.ts'

test('the themes are Classic, Modern and Dark with commands 90001 to 90003', () => {
  assert.deepEqual(
    THEMES.map((t) => [t.id, t.commandId]),
    [
      ['classic', 90001],
      ['modern', 90002],
      ['dark', 90003],
    ],
  )
})

test('every themed wave scheme exists in the built-in list', () => {
  for (const t of THEMES)
    if (t.scheme !== null)
      assert.ok(
        COLOR_SCHEMES.some(([n]) => n === t.scheme),
        t.scheme,
      )
})

test('parseTheme keeps the three ids and sends anything else to classic', () => {
  for (const id of ['classic', 'modern', 'dark'] as const) assert.equal(parseTheme(id), id)
  for (const v of [undefined, null, 3, 'Dark', 'neon', {}]) assert.equal(parseTheme(v), 'classic')
})

test('themeAttribute is null for classic and the id otherwise', () => {
  assert.equal(themeAttribute('classic'), null)
  assert.equal(themeAttribute('modern'), 'modern')
  assert.equal(themeAttribute('dark'), 'dark')
})

test('a themed scheme changes the wave colors and keeps the other prefs', () => {
  const prefs = {
    ...DEFAULT_DISPLAY_PREFS,
    undoLevels: 7,
    userSchemes: [['Mine', 'WvFg=FFFFFF']] as [string, string][],
  }
  const dark = themeDisplayPrefs(prefs, 'dark')
  const midnight = COLOR_SCHEMES.find(([n]) => n === 'Midnight')![1]
  assert.deepEqual(dark, applyColorScheme(prefs, parseColorScheme(midnight)))
  assert.equal(dark.undoLevels, 7)
  assert.deepEqual(dark.userSchemes, prefs.userSchemes)
  assert.notDeepEqual(dark.colors, DEFAULT_DISPLAY_PREFS.colors)
})

test('classic restores the default colors and selection, keeping the other prefs', () => {
  const modern = { ...themeDisplayPrefs(DEFAULT_DISPLAY_PREFS, 'modern'), undoLevels: 9 }
  const back = themeDisplayPrefs(modern, 'classic')
  assert.deepEqual(back.colors, DEFAULT_DISPLAY_PREFS.colors)
  assert.equal(back.selHighlight, DEFAULT_DISPLAY_PREFS.selHighlight)
  assert.equal(back.selTransparency, DEFAULT_DISPLAY_PREFS.selTransparency)
  assert.equal(back.undoLevels, 9)
})
