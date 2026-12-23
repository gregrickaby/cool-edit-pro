import type { Page } from '@playwright/test'
import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  menu,
  noise,
  openWav,
  parseWav,
  ready,
  saveAs,
  select,
  test,
} from './fixtures.ts'

/** Makes every IndexedDB write fail as it does when the browser's storage is full. */
async function fillStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.assign(window, { originalPut: IDBObjectStore.prototype.put })
    IDBObjectStore.prototype.put = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
}

async function freeStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = (window as unknown as { originalPut: IDBObjectStore['put'] }).originalPut
  })
}

/** Runs what the app does when its tab is hidden, which saves anything waiting. */
async function hideTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    delete (document as unknown as { visibilityState?: string }).visibilityState
  })
}

/**
 * While `window.holdPuts` is on, a put keeps its transaction open by asking for a record again and again. Turning it
 * off aborts the transaction, so the held save fails. `window.heldPuts` counts the puts held.
 */
function patchPut() {
  const flags = window as unknown as { holdPuts: boolean; heldPuts: number }
  flags.holdPuts = false
  flags.heldPuts = 0
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key)
    if (flags.holdPuts) {
      flags.heldPuts++
      const spin = () => {
        if (flags.holdPuts) this.get(0).onsuccess = spin
        else this.transaction.abort()
      }
      spin()
    }
    return request
  }
}

const hold = (page: Page, on: boolean) => page.evaluate((value) => void Object.assign(window, { holdPuts: value }), on)

const WORKING_AGAIN = 'Autosave is working again. Your work is saved.'

test('warns when a file cannot be autosaved, still saves it to disk, and recovers', async ({ page }) => {
  // Smooth Delete, on by default, redraws the samples around a cut. Off, the rest must come through unchanged.
  await page.addInitScript(() => localStorage.setItem('cool-edit-pro-display', '{"smoothDelete":false}'))
  await firstVisit(page)
  const source = noise(5, 44100)
  await openWav(page, 'autosave.wav', buildWav(44100, 1, source))
  const len = page.locator('#len')
  const status = page.locator('#status')
  const dialog = page.getByRole('dialog')
  await expect(len).toHaveText('0:01.000')
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:01\.000 /)

  await fillStorage(page)
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')
  await expect(dialog).toContainText('storage is full')
  await expect(dialog).toContainText('File > Save As')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(dialog).toHaveCount(0)

  const written = parseWav(await saveAs(page, 'autosave.wav')).samples
  const edited = [...source.slice(0, 8820), ...source.slice(22050)]
  expect(written.length).toBe(edited.length)
  expect(firstDifference(written, edited)).toBe(-1)

  await select(page, '0:00.100', '0:00.200')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.600')
  await expect(status).toHaveText(/^Autosave failed/)
  await expect(dialog).toHaveCount(0)

  await freeStorage(page)
  await select(page, '0:00.100', '0:00.200')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.500')
  await expect(status).toHaveText(WORKING_AGAIN)

  await page.reload()
  await ready(page)
  await expect(len).toHaveText('0:00.500')
})

test('warns when the multitrack session cannot be autosaved, and recovers', async ({ page }) => {
  await firstVisit(page)
  await menu(page, 'View', /^Multitrack View/)
  const dialog = page.getByRole('dialog')
  const first = page.getByRole('textbox', { name: 'Track 1 name' })
  const second = page.getByRole('textbox', { name: 'Track 2 name' })

  await fillStorage(page)
  await first.fill('Vocals')
  await first.press('Tab')
  await expect(dialog).toContainText('storage is full')
  await expect(dialog).toContainText('File > Save Session As')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(dialog).toHaveCount(0)

  await hideTab(page)
  await expect(page.locator('#status')).toHaveText(/^Session autosave failed/)
  await expect(dialog).toHaveCount(0)

  await freeStorage(page)
  await hideTab(page)
  await expect(page.locator('#status')).toHaveText(WORKING_AGAIN)
  await second.fill('Guitar')
  await second.press('Tab')
  await expect(page.locator('#status')).toHaveText(WORKING_AGAIN)

  await page.reload()
  await ready(page)
  if (!(await first.isVisible())) await menu(page, 'View', /^Multitrack View/)
  await expect(first).toHaveValue('Vocals')
  await expect(second).toHaveValue('Guitar')
})

test('holds the warning until an open dialog is closed', async ({ page }) => {
  await page.addInitScript(patchPut)
  await firstVisit(page)
  await openWav(page, 'held.wav', buildWav(44100, 1, noise(6, 44100)))
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:01\.000 /)

  await hold(page, true)
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await page.waitForFunction(() => (window as unknown as { heldPuts: number }).heldPuts > 0)
  await menu(page, 'Edit', /^Convert Sample Type/)
  const convert = page.getByRole('dialog', { name: 'Convert Sample Type' })
  await expect(convert).toBeVisible()

  await hold(page, false)
  await expect(page.locator('#status')).toHaveText(/^Autosave failed/)
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await convert.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('File > Save As')
})
