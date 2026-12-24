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
