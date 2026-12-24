import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EFFECT_HELP_PAGES,
  FAVORITES_HELP,
  HELP_PAGES,
  MULTITRACK_HELP,
  SETTINGS_HELP,
  helpPageFor,
  helpUrl,
  ISSUES_URL,
  README_URL,
  REPO_URL,
  openHelp,
  openLink,
} from '../../src/presentation/help-pages.ts'
import { openers } from '../../src/presentation/dialogs/registry.ts'
import type { DialogHandle } from '../../src/presentation/dialog.ts'
import { openEffectsRack } from '../../src/presentation/multitrack/effects-rack-dialog.ts'
import { openFavorites, type FavoritesOptions } from '../../src/presentation/favorites/favorites-dialog.ts'
import { FAV_ID } from '../../src/presentation/favorites/favorites-model.ts'
import { openLoopDuplicate } from '../../src/presentation/multitrack/loop-duplicate-dialog.ts'
import { openSettings } from '../../src/presentation/edit-dialogs/settings-dialog.ts'
import { DEFAULT_DISPLAY_PREFS } from '../../src/presentation/edit-dialogs/settings-model.ts'
import { fakeWindow, installFakeDom, resetFakeDom } from './fake-dom.ts'
import type { FakeElement } from './fake-dom.ts'

const docs = join(import.meta.dirname, '../../docs/help')

test('every listed help page has a docs/help source', () => {
  for (const page of HELP_PAGES) assert.ok(existsSync(join(docs, `${page}.md`)), `${page}.md is missing`)
})

test('the Multitrack, Favorites and Settings pages are listed and linked from the index', () => {
  const index = readFileSync(join(docs, 'index.md'), 'utf8')
  for (const page of [MULTITRACK_HELP, FAVORITES_HELP, SETTINGS_HELP]) {
    assert.ok(HELP_PAGES.includes(page), `${page} is not in HELP_PAGES`)
    assert.ok(index.includes(`(${page}.md)`), `index.md does not link ${page}.md`)
  }
})

test('every effect with a help page has a dialog', () => {
  for (const name of Object.keys(EFFECT_HELP_PAGES)) assert.ok(openers[name], name)
})

test('helpPageFor gives the dialog module page, or null when there is none', () => {
  assert.equal(helpPageFor('Pitch Bender'), 'bender')
  assert.equal(helpPageFor('Distortion'), 'distort')
  assert.equal(helpPageFor('Vocoder'), 'vocoder')
  assert.equal(helpPageFor('Mute'), null)
  assert.equal(helpPageFor('toString'), null)
})

test('helpUrl points into help/', () => {
  assert.equal(helpUrl('index'), 'help/index.html')
})

test('openHelp opens the page in a new tab with noopener', () => {
  const calls: unknown[][] = []
  openHelp('silence', (...a) => calls.push(a))
  assert.deepEqual(calls, [['help/silence.html', '_blank', 'noopener']])
})

test('openLink opens the URL in a new tab with noopener', () => {
  const calls: unknown[][] = []
  openLink(REPO_URL, (...a) => calls.push(a))
  assert.deepEqual(calls, [['https://github.com/gregrickaby/cool-edit-pro', '_blank', 'noopener']])
  assert.equal(ISSUES_URL, `${REPO_URL}/issues`)
  assert.equal(README_URL, `${REPO_URL}#readme`)
})

test('the Settings, Edit Favorites, Effects Rack and Loop Duplicate Help buttons open their pages', () => {
  installFakeDom()
  const opened: string[] = []
  Object.assign(fakeWindow, { open: (url: string) => opened.push(url) })
  const library = { favorites: async () => [] } as unknown as FavoritesOptions['library']
  const cases: [string, () => DialogHandle, number, string][] = [
    ['Settings', () => openSettings({ prefs: DEFAULT_DISPLAY_PREFS, apply: () => {} }), 222, 'settings'],
    [
      'Edit Favorites',
      () =>
        openFavorites({
          library,
          importText: async () => ({ added: 0, skipped: 0 }),
          changed: async () => {},
          canRun: () => false,
          run: () => {},
          status: () => {},
          pickFile: async () => null,
        }),
      FAV_ID.help,
      'favorites',
    ],
    ['Effects Rack', () => openEffectsRack({ available: [], rack: [], apply: () => {} }), 222, 'multitrack'],
    [
      'Loop Duplicate',
      () => openLoopDuplicate({ sampleRate: 48000, blockFrames: 48000, apply: () => {} }),
      3159,
      'multitrack',
    ],
  ]
  try {
    for (const [name, open, helpId, page] of cases) {
      resetFakeDom()
      opened.length = 0
      const h = open()
      const button = h.control(helpId) as unknown as FakeElement & { disabled: boolean }
      assert.equal(button.disabled, false, `${name} Help is greyed`)
      button.click()
      assert.deepEqual(opened, [helpUrl(page)], name)
      h.close()
    }
  } finally {
    Reflect.deleteProperty(fakeWindow, 'open')
    resetFakeDom()
  }
})
