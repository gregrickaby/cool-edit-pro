// A take recorded as a new file while the open file's edit can't be saved: stored once, not opened, and the status
// bar says why.
import type { Page } from '@playwright/test'
import { buildWav, expect, firstVisit, menu, noise, openWav, ready, select, test as base } from './fixtures.ts'

const test = base.extend<{ consoleErrors: void }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('console', (m) => void (m.type() === 'error' && errors.push(m.text())))
      await use()
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
})

const notOpened = 'It didn’t open, because “unsaved” isn’t saved.'

/** Every record of one of the app's IndexedDB stores. */
async function records<T>(page: Page, database: string, store: string): Promise<T[]> {
  return page.evaluate(
    (at) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(at.database)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(at.store).objectStore(at.store).getAll()
          all.onerror = () => reject(all.error)
          all.onsuccess = () => {
            db.close()
            resolve(all.result)
          }
        }
      }),
    { database, store },
  ) as Promise<T[]>
}

/**
 * Opens a file, then makes every write of that file fail as it does when the browser's storage is full, and edits it.
 * Other files and the take's recovery chunks still write.
 */
async function openUnsavedFile(page: Page): Promise<void> {
  await firstVisit(page)
  await openWav(page, 'unsaved.wav', buildWav(44100, 1, noise(7, 44100)))
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:01\.000 /)
  const [{ id }] = await records<{ id: string }>(page, 'cool-edit-pro-files', 'meta')
  await page.evaluate((fileId) => {
    const put = IDBObjectStore.prototype.put
    Object.assign(window, { originalPut: put })
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (key === fileId && this.transaction.db.name === 'cool-edit-pro-files') {
        throw new DOMException('full', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  }, id)

  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(page.locator('#len')).toHaveText('0:00.700')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('storage is full')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(dialog).toHaveCount(0)
}

/** Records until the take has a recovery chunk stored, then stops. */
async function recordTake(page: Page): Promise<void> {
  await page.locator('#rec').click()
  await expect
    .poll(async () => (await records(page, 'cool-edit-pro-takes', 'chunks')).length, { timeout: 15_000 })
    .toBeGreaterThan(0)
  await page.locator('#stop').click()
}

/** Lets writes work again, saves the waiting edit as a hidden tab does, and reloads. */
async function freeStorageAndReload(page: Page): Promise<void> {
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = (window as unknown as { originalPut: IDBObjectStore['put'] }).originalPut
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    delete (document as unknown as { visibilityState?: string }).visibilityState
  })
  await expect(page.locator('#status')).toHaveText('Autosave is working again. Your work is saved.')
  await page.reload()
  await ready(page)
}

/** The Files tab's names, sorted, since the list is in order of last change. */
const listed = async (page: Page) => (await page.locator('#files .file .name').allTextContents()).toSorted()

/** The names of the sources of the blocks on each of the stored session's first two tracks. */
async function storedBlocks(page: Page): Promise<string[][]> {
  interface Stored {
    session: { tracks: { blocks: { source: string }[] }[] }
    sources: { id: string; name: string }[]
  }
  const [stored] = await records<Stored>(page, 'cool-edit-pro-sessions', 'sessions')
  if (!stored) return []
  return stored.session.tracks
    .slice(0, 2)
    .map((t) => t.blocks.map((b) => stored.sources.find((s) => s.id === b.source)?.name ?? ''))
}

test('keeps a take once when the open file cannot be saved', async ({ page }) => {
  await openUnsavedFile(page)
  const status = page.locator('#status')

  await recordTake(page)
  await expect(status).toHaveText(`Saved “Take 2”. ${notOpened}`)
  expect(await listed(page)).toEqual(['Take 2', 'unsaved'])
  await expect(page.locator('#files .file.open .name')).toHaveText('unsaved')
  await expect(page.locator('#len')).toHaveText('0:00.700')
  expect(await records(page, 'cool-edit-pro-takes', 'takes')).toEqual([])

  await recordTake(page)
  await expect(status).toHaveText(`Saved “Take 3”. ${notOpened}`)
  expect(await listed(page)).toEqual(['Take 2', 'Take 3', 'unsaved'])
  await expect(page.locator('#files .file.open .name')).toHaveText('unsaved')

  await freeStorageAndReload(page)
  expect(await listed(page)).toEqual(['Take 2', 'Take 3', 'unsaved'])
  await expect(status).not.toContainText('Recover')
})

test('puts a take on the armed track when the open file cannot be saved', async ({ page }) => {
  await openUnsavedFile(page)
  await menu(page, 'View', /^Multitrack View/)
  const arm = page.getByTitle('Record Arm').first()
  await arm.click()
  await expect(arm).toHaveAttribute('aria-pressed', 'true')
  const status = page.locator('#status')

  await recordTake(page)
  await expect(status).toHaveText(`Recorded “Take 2” into the armed tracks. ${notOpened}`)
  expect(await listed(page)).toEqual(['Take 2', 'unsaved'])
  await expect(page.locator('#files .file.open .name')).toHaveText('unsaved')
  await expect.poll(() => storedBlocks(page)).toEqual([['Take 2'], []])
  expect(await records(page, 'cool-edit-pro-takes', 'takes')).toEqual([])

  await freeStorageAndReload(page)
  expect(await listed(page)).toEqual(['Take 2', 'unsaved'])
  expect(await storedBlocks(page)).toEqual([['Take 2'], []])
  await expect(status).not.toContainText('Recover')
})
