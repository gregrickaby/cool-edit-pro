// Entry point: lets one tab at a time load the app.

import { OneTab } from './application/one-tab.ts'
import { whenActivated } from './infrastructure/activation.ts'
import { broadcastTabChannel, webTabLock } from './infrastructure/tab-lock.ts'
import { createTabScreen } from './presentation/tab-screen.ts'
import { themeAttribute } from './presentation/shell/theme-model.ts'
import { loadUiPrefs } from './presentation/ui-prefs-model.ts'

// A waiting tab never loads `main.ts`, which would set the theme.
const theme = themeAttribute(loadUiPrefs().theme)
if (theme !== null) document.documentElement.setAttribute('data-theme', theme)

const showTabScreen = createTabScreen(document, () => void oneTab.useHere())

const oneTab: OneTab = new OneTab({
  lock: webTabLock(navigator.locks),
  channel: broadcastTabChannel(),
  timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as number) },
  now: Date.now,
  newId: () => crypto.randomUUID(),
  // `main.ts` opens the databases as it loads, so it loads only for the tab that holds the app.
  start: async () => {
    try {
      const main = await import('./main.ts')
      await main.ready
      return main.app
    } catch (e) {
      // The screen shows only the message.
      console.error(e)
      throw e
    }
  },
  reload: () => location.reload(),
  onState: showTabScreen,
})

// A closing page takes its request back, so the tab with the app doesn't reload for nobody.
window.addEventListener('pagehide', () => oneTab.cancel())

// A page from the back/forward cache no longer holds the lock.
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})

// The wait for the lock is timed, so it starts only when the browser will grant one.
whenActivated(document, () => void oneTab.open())
