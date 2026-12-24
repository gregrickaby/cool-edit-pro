import type { BrowserContext, Page } from '@playwright/test'
import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  guardPage,
  menu,
  noise,
  openWav,
  parseWav,
  ready,
  saveAs,
  seconds,
  select,
  test,
} from './fixtures.ts'

const screen = (page: Page) => page.getByRole('dialog', { name: 'Cool Edit Pro is open in another tab' })
const message = (page: Page) => screen(page).getByRole('status')
const useHere = (page: Page) => screen(page).getByRole('button', { name: 'Use Here' }).click()

const ELSEWHERE = /^Only one tab can work at a time\./
const BUSY =
  'The other tab is still working on something, or has a recorded script to add or clear. Finish it there, then click Use Here again.'

/** Opens the app in another tab while the first holds it. Returns the tab and its end-of-test check. */
async function secondTab(context: BrowserContext): Promise<{ second: Page; check: () => Promise<void> }> {
  const second = await context.newPage()
  const check = await guardPage(second)
  await second.goto('/')
  await expect(message(second)).toHaveText(ELSEWHERE)
  return { second, check }
}

/** A handover reloads the tab that had the app, which must not ask the user first. */
function refusePrompts(page: Page): string[] {
  const prompts: string[] = []
  page.on('dialog', (dialog) => {
    prompts.push(dialog.type())
    void dialog.dismiss()
  })
  return prompts
}

async function moved(to: Page, from: Page): Promise<void> {
  await expect(screen(to)).toBeHidden()
  await ready(to)
  await expect(message(from)).toHaveText(ELSEWHERE)
}

test('a second tab loads nothing and stays on the screen', async ({ page, context }) => {
  await firstVisit(page)
  const { second, check } = await secondTab(context)
  await expect(screen(second).getByRole('button', { name: 'Use Here' })).toBeFocused()
  // The app's module builds the menus and lists the files when it loads.
  await expect(second.locator('#menubar')).toBeEmpty()
  await expect(second.locator('#files .file')).toHaveCount(0)
  await second.keyboard.press('Escape')
  await second.keyboard.press('Escape')
  await expect(screen(second)).toBeVisible()
  await expect(screen(page)).toBeHidden()
  await check()
})

test('Use Here moves an edit not yet autosaved, and the app can be taken back', async ({ page, context }) => {
  // Smooth Delete, on by default, redraws the samples around a cut.
  await context.addInitScript(() => localStorage.setItem('cool-edit-pro-display', '{"smoothDelete":false}'))
  const prompts = refusePrompts(page)
  await firstVisit(page)
  const source = noise(7, 44100)
  await openWav(page, 'tabs.wav', buildWav(44100, 1, source))
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:01\.000 /)
  const { second, check } = await secondTab(context)

  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await useHere(second)

  await moved(second, page)
  await expect(second.locator('#len')).toHaveText('0:00.700')
  const written = parseWav(await saveAs(second, 'tabs.wav')).samples
  expect(firstDifference(written, [...source.slice(0, 8820), ...source.slice(22050)])).toBe(-1)

  await useHere(page)
  await moved(page, second)
  await expect(page.locator('#len')).toHaveText('0:00.700')
  expect(prompts).toEqual([])
  await check()
})

test('Use Here moves a multitrack edit', async ({ page, context }) => {
  await firstVisit(page)
  await menu(page, 'View', /^Multitrack View/)
  const { second, check } = await secondTab(context)
  const name = page.getByRole('textbox', { name: 'Track 1 name' })
  await name.fill('Vocals')
  await name.press('Tab')
  await useHere(second)
  await moved(second, page)
  await expect(second.getByRole('textbox', { name: 'Track 1 name' })).toHaveValue('Vocals')
  await check()
})

test('Use Here is refused while the other tab records', async ({ page, context }) => {
  await firstVisit(page)
  const { second, check } = await secondTab(context)
  const len = page.locator('#len')
  await page.locator('#rec').click()
  await expect.poll(async () => seconds(await len.innerText())).toBeGreaterThan(0)

  await useHere(second)
  await expect(message(second)).toHaveText(
    'The other tab is recording. Stop the recording there, then click Use Here again.',
  )
  const before = seconds(await len.innerText())
  await expect.poll(async () => seconds(await len.innerText())).toBeGreaterThan(before)
  await page.locator('#stop').click()
  await expect(page.locator('#status')).toHaveText('Saved “Take 1”.')
  await check()
})

test('Use Here is refused while the other tab asks about closing a file', async ({ page, context }) => {
  await firstVisit(page)
  await openWav(page, 'asking.wav', buildWav(44100, 1, noise(10, 44100)))
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:01\.000 /)
  const { second, check } = await secondTab(context)
  await menu(page, 'File', /^Close(?! Session)/)
  const question = page.getByRole('dialog', { name: 'Cool Edit Pro' })
  await expect(question).toContainText('before closing?')

  await useHere(second)
  await expect(message(second)).toHaveText(BUSY)
  await question.getByRole('button', { name: 'Cancel', exact: true }).click()
  await useHere(second)
  await moved(second, page)
  await expect(second.locator('#len')).toHaveText('0:01.000')
  await check()
})

test('Use Here is refused when the other tab cannot save', async ({ page, context }) => {
  await firstVisit(page)
  await openWav(page, 'full.wav', buildWav(44100, 1, noise(8, 44100)))
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:01\.000 /)
  const { second, check } = await secondTab(context)
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('The disk is full.', 'QuotaExceededError')
    }
  })
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await useHere(second)
  await expect(message(second)).toHaveText(
    "The other tab couldn't save its work, so the app stays there. The disk is full.",
  )
  await expect(screen(page)).toBeHidden()
  await expect(page.locator('#len')).toHaveText('0:00.700')
  await check()
})

test('Use Here works after the other tab closes', async ({ page, context }) => {
  await firstVisit(page)
  const { second, check } = await secondTab(context)
  await page.close()
  await useHere(second)
  await expect(screen(second)).toBeHidden()
  await ready(second)
  await expect(second.locator('#files')).toHaveText('No files yet.')
  await check()
})

/**
 * While `window.holdPuts` is on, a put keeps its transaction open by asking for a record again and again. Turning it
 * off lets the transaction commit. `window.heldPuts` counts the puts held, and `window.tabMessages` lists the kinds
 * of the messages other tabs send.
 */
function holdSaves() {
  const flags = window as unknown as { holdPuts: boolean; heldPuts: number; tabMessages: string[] }
  Object.assign(flags, { holdPuts: false, heldPuts: 0, tabMessages: [] })
  new BroadcastChannel('cool-edit-pro-tabs').onmessage = (e) => void flags.tabMessages.push(e.data.kind)
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key)
    if (flags.holdPuts) {
      flags.heldPuts++
      const spin = () => {
        if (flags.holdPuts) this.get(0).onsuccess = spin
      }
      spin()
    }
    return request
  }
}

test('Use Here is refused while the other tab creates a new file', async ({ page, context }) => {
  await page.addInitScript(holdSaves)
  const prompts = refusePrompts(page)
  await firstVisit(page)
  const { second, check } = await secondTab(context)
  await page.evaluate(() => Object.assign(window, { holdPuts: true }))
  await menu(page, 'File', /^New/)
  await page.getByRole('dialog', { name: 'New Waveform' }).getByRole('button', { name: 'OK', exact: true }).click()
  await page.waitForFunction(() => (window as unknown as { heldPuts: number }).heldPuts > 0)

  await useHere(second)
  await expect(message(second)).toHaveText(BUSY)

  await page.evaluate(() => Object.assign(window, { holdPuts: false }))
  await expect(page.locator('#files .file .name')).toHaveText(['Untitled 1'])
  await useHere(second)
  await moved(second, page)
  await expect(second.locator('#files .file .name')).toHaveText(['Untitled 1'])
  expect(prompts).toEqual([])
  await check()
})

test('a waiting tab that closes takes its request back', async ({ page, context }) => {
  await page.addInitScript(holdSaves)
  await firstVisit(page)
  await openWav(page, 'cancel.wav', buildWav(44100, 1, noise(9, 44100)))
  const row = page.locator('#files .file')
  await expect(row).toHaveAttribute('title', /^0:01\.000 /)
  const { second, check } = await secondTab(context)
  // A reload would lose the mark.
  await page.evaluate(() => Object.assign(window, { holdPuts: true, sameLoad: true }))
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await useHere(second)
  await expect(message(second)).toHaveText('Saving in the other tab…')
  await page.waitForFunction(() => (window as unknown as { heldPuts: number }).heldPuts > 0)
  await check()
  await second.close()
  await page.waitForFunction(() => (window as unknown as { tabMessages: string[] }).tabMessages.includes('cancel'))

  await page.evaluate(() => Object.assign(window, { holdPuts: false }))
  await expect(row).toHaveAttribute('title', /^0:00\.700 /)
  // A second edit, saved after its delay, is well past when a handover would have reloaded the page.
  await select(page, '0:00.100', '0:00.200')
  await page.keyboard.press('Delete')
  await expect(row).toHaveAttribute('title', /^0:00\.600 /)
  expect(await page.evaluate(() => (window as unknown as { sameLoad?: boolean }).sameLoad)).toBe(true)
  await expect(screen(page)).toBeHidden()
})

test('an app that fails to load says to reload, with the reason', async ({ page }) => {
  // The app draws on canvases as it loads, and the entry point doesn't.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => {
      throw new Error('No canvas here.')
    }
  })
  await page.goto('/')
  const failed = page.getByRole('dialog', { name: 'Cool Edit Pro couldn’t load' })
  await expect(failed.getByRole('status')).toHaveText('Reload the page to try again. No canvas here.')
  await expect(failed.getByRole('button')).toHaveCount(0)
})

/**
 * Makes the page look prerendered until `window.activate` runs: `document.prerendering` is true, and a lock request
 * waits for the activation, as Chromium's does. Notes if the screen ever opens.
 */
function prerender() {
  let prerendering = true
  Object.defineProperty(document, 'prerendering', { get: () => prerendering })
  const activated = new Promise<void>((resolve) =>
    document.addEventListener('prerenderingchange', () => resolve(), { once: true }),
  )
  const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>
  navigator.locks.request = ((name: string, options: LockOptions, callback: () => unknown) =>
    new Promise<unknown>((resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal?.reason))
      void activated.then(() => request(name, options, callback).then(resolve, reject))
    })) as LockManager['request']
  Object.assign(window, {
    activate: () => {
      prerendering = false
      document.dispatchEvent(new Event('prerenderingchange'))
    },
  })
  new MutationObserver(() => {
    if (document.querySelector('#tab-screen[open]')) sessionStorage.setItem('screen-shown', 'yes')
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
}

// Playwright turns prerendering off in the browsers it drives, so the page is made to look prerendered.
test('a prerendered tab activated late loads the app without showing the screen', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(prerender)
  await page.goto('/')
  // Longer than the second a tab waits for the lock, which is what this test is about.
  await page.clock.runFor(1500)
  await expect(screen(page)).toBeHidden()
  await page.evaluate(() => (window as unknown as { activate: () => void }).activate())
  await ready(page)
  await expect(page.locator('#menubar')).not.toBeEmpty()
  expect(await page.evaluate(() => sessionStorage.getItem('screen-shown'))).toBeNull()
})

test('reloading a single tab never shows the screen', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('#tab-screen[open]')) sessionStorage.setItem('screen-shown', 'yes')
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
  })
  await firstVisit(page)
  for (let i = 0; i < 5; i++) {
    await page.reload()
    await ready(page)
    await expect(page.locator('#menubar')).not.toBeEmpty()
  }
  expect(await page.evaluate(() => sessionStorage.getItem('screen-shown'))).toBeNull()
})
