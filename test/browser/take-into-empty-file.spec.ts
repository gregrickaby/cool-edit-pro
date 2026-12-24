// A take recorded with a new, empty file open: its own file in the Multitrack View, the empty file's in the Edit View.
import type { Page } from '@playwright/test'
import { expect, firstVisit, menu, parseWav, ready, saveAs, seconds, test as base } from './fixtures.ts'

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

const emptyFormat = { sampleRate: 22050, bits: 32, channels: 1 }

interface Meta {
  name: string
  seconds: number
  format: typeof emptyFormat
}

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

/** The stored files by name. */
const storedFiles = async (page: Page) =>
  (await records<Meta>(page, 'cool-edit-pro-files', 'meta')).toSorted((a, b) => a.name.localeCompare(b.name))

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

/** The Files tab's names, sorted, since the list is in order of last change. */
const listed = async (page: Page) => (await page.locator('#files .file .name').allTextContents()).toSorted()

/** File > New at 22050 Hz mono. */
async function newEmptyFile(page: Page): Promise<void> {
  await firstVisit(page)
  await menu(page, 'File', /^New/)
  const dialog = page.getByRole('dialog', { name: 'New Waveform' })
  await dialog.locator('input[data-id="321"]').fill(String(emptyFormat.sampleRate))
  await dialog.locator('input[data-id="107"]').check()
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('#st-format')).toHaveText('22050 · 32-bit · Mono')
  await expect(page.locator('#len')).toHaveText('0:00.000')
}

/** Records until `clock` passes `atLeast` seconds, then stops. */
async function record(page: Page, clock: string, atLeast: number): Promise<void> {
  await page.locator('#rec').click()
  await expect
    .poll(async () => seconds(await page.locator(clock).innerText()), { timeout: 15_000 })
    .toBeGreaterThan(atLeast)
  await page.locator('#stop').click()
}

test('records into the armed track as a new file, leaving the open empty file empty', async ({ page }) => {
  await newEmptyFile(page)
  await menu(page, 'View', /^Multitrack View/)
  const arm = page.getByTitle('Record Arm').first()
  await arm.click()
  await expect(arm).toHaveAttribute('aria-pressed', 'true')

  await record(page, '#time', 1)
  await expect(page.locator('#status')).toHaveText('Recorded “Take 2” into the armed tracks.')

  const check = async () => {
    expect(await listed(page)).toEqual(['Take 2', 'Untitled 1'])
    await expect.poll(() => storedBlocks(page)).toEqual([['Take 2'], []])
    const [take, empty] = await storedFiles(page)
    expect(empty).toMatchObject({ name: 'Untitled 1', seconds: 0, format: emptyFormat })
    expect(take).toMatchObject({ name: 'Take 2', format: emptyFormat })
    expect(take.seconds).toBeGreaterThan(0.5)
  }
  await check()

  await page.reload()
  await ready(page)
  await check()
})

test('records into the open empty file in the Edit View', async ({ page }) => {
  await newEmptyFile(page)
  const len = page.locator('#len')

  // The fake microphone beeps about once a second, so a take this long holds a beep.
  await record(page, '#len', 2)
  await expect(page.locator('#status')).toHaveText(/^Recorded 0:\d\d\.\d{3} into “Untitled 1”\.$/)
  expect(await listed(page)).toEqual(['Untitled 1'])
  expect(seconds(await len.innerText())).toBeGreaterThan(2)

  const { samples, sampleRate, channels } = parseWav(await saveAs(page, 'Untitled 1.wav'))
  expect({ sampleRate, channels }).toEqual({ sampleRate: 22050, channels: 1 })
  // A tenth of full scale: far above dither or rounding, so only real signal passes.
  expect(samples.reduce((peak, s) => Math.max(peak, Math.abs(s)), 0)).toBeGreaterThan(3277)
  const files = await storedFiles(page)
  expect(files).toHaveLength(1)
  expect(files[0].seconds).toBeGreaterThan(2)
})
