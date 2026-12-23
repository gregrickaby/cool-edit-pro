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

/** Collects the page's console errors and uncaught errors. */
function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

/** The first record of one of the app's IndexedDB stores, read in the page. Audio comes back as its length and picks. */
async function stored<T = unknown>(page: Page, database: string, store: string, picks: number[] = []): Promise<T> {
  return (await page.evaluate(
    async (input) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(input.database)
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const [value] = await new Promise<unknown[]>((resolve, reject) => {
        const all = db.transaction(input.store).objectStore(input.store).getAll()
        all.onsuccess = () => resolve(all.result)
        all.onerror = () => reject(all.error)
      })
      db.close()
      if (input.store !== 'samples') return value
      const [first] = value as Float32Array[]
      return { frames: first.length, picked: input.picks.map((i) => first[i]) }
    },
    { database, store, picks },
  )) as T
}

interface Samples {
  frames: number
  picked: number[]
}

const FILES = 'cool-edit-pro-files'

test('keeps a converted sample rate and an edit across a reload', async ({ page }) => {
  const errors = watchErrors(page)
  await firstVisit(page)
  await openWav(page, 'convert.wav', buildWav(44100, 1, noise(5, 44100)))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')

  await menu(page, 'Edit', /^Convert Sample Type/)
  const dialog = page.getByRole('dialog', { name: 'Convert Sample Type' })
  await dialog.locator('input[data-id="321"]').fill('22050')
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  const format = page.locator('#st-format')
  await expect(format).toHaveText('22050 · 16-bit · Mono')
  // 0.7 s at the new rate.
  const frames = 15435
  await expect
    .poll(() => stored(page, FILES, 'meta'))
    .toMatchObject({ format: { sampleRate: 22050, bits: 16, channels: 1 }, seconds: frames / 22050 })
  const before = parseWav(await saveAs(page, 'convert.wav'))
  expect(before).toMatchObject({ sampleRate: 22050, dataBytes: frames * 2 })

  await page.reload()
  await ready(page)
  await expect(format).toHaveText('22050 · 16-bit · Mono')
  await expect(len).toHaveText('0:00.700')
  const picks = [0, 1, 5000, frames - 1]
  const samples = await stored<Samples>(page, FILES, 'samples', picks)
  expect(samples.frames).toBe(frames)
  const after = parseWav(await saveAs(page, 'convert.wav'))
  expect(after.sampleRate).toBe(22050)
  expect(firstDifference(after.samples, before.samples)).toBe(-1)
  // One 16-bit step: the export rounds the stored float samples.
  for (const [k, i] of picks.entries()) {
    expect(Math.abs(samples.picked[k] * 32768 - after.samples[i])).toBeLessThanOrEqual(1)
  }
  expect(errors).toEqual([])
})

/**
 * While `window.holdPuts` is on, a put keeps its transaction open by asking for a record again and again, so the save
 * it belongs to is still running. `window.heldPuts` counts the puts held.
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
      }
      spin()
    }
    return request
  }
}

const hold = (page: Page, on: boolean) => page.evaluate((value) => void Object.assign(window, { holdPuts: value }), on)

/** Waits until a save has reached storage and is being held there. */
const saveStarted = (page: Page) => page.waitForFunction(() => (window as unknown as { heldPuts: number }).heldPuts > 0)

/** Closing the tab now must ask first. Stays on the page. */
async function expectCloseWarning(page: Page) {
  // A click is the user gesture the browser needs before it shows the warning.
  await page.locator('#status').click()
  const shown = page.waitForEvent('dialog', { timeout: 5000 })
  await page.close({ runBeforeUnload: true })
  const dialog = await shown
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
}

/** Closing the tab now must close it without asking. */
async function expectClose(page: Page) {
  const outcome = Promise.race([
    page.waitForEvent('close').then(() => 'closed'),
    page.waitForEvent('dialog').then((d) => d.type()),
  ])
  await page.close({ runBeforeUnload: true })
  expect(await outcome).toBe('closed')
}

test('warns before closing the tab while an edit is being saved', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)
  await openWav(page, 'held.wav', buildWav(44100, 1, noise(6, 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')

  await hold(page, true)
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  // Drawn from the stored file once the save has finished.
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:00\.700 /)
  await expectClose(page)
  expect(errors).toEqual([])
})

test('warns before closing the tab while a session change is being saved', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)
  await menu(page, 'View', /^Multitrack View/)
  const name = page.getByRole('textbox', { name: 'Track 1 name', exact: true })
  await expect(name).toBeVisible()

  await hold(page, true)
  await name.fill('Drums')
  await name.press('Enter')
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  await expect
    .poll(() => stored(page, 'cool-edit-pro-sessions', 'sessions'))
    .toMatchObject({ session: { tracks: expect.arrayContaining([expect.objectContaining({ name: 'Drums' })]) } })
  await expectClose(page)
  expect(errors).toEqual([])
})

test('edits, saves and reopens a few minutes of audio', async ({ page }) => {
  const errors = watchErrors(page)
  await firstVisit(page)
  const rate = 44100
  // Three minutes of 16-bit mono, written in the page: too big to pass in from the test.
  await page.evaluate(async (frames) => {
    const view = new DataView(new ArrayBuffer(44 + frames * 2))
    const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
    text(0, 'RIFF')
    view.setUint32(4, 36 + frames * 2, true)
    text(8, 'WAVEfmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 44100, true)
    view.setUint32(28, 88200, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    text(36, 'data')
    view.setUint32(40, frames * 2, true)
    for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, ((i * 7919) % 65536) - 32768, true)
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('open', { create: true })
    const writable = await (await dir.getFileHandle('long.wav', { create: true })).createWritable()
    await writable.write(view)
    await writable.close()
    sessionStorage.setItem('pick', 'long.wav')
  }, 180 * rate)
  await menu(page, 'File', /^Open\.\.\./)
  const len = page.locator('#len')
  await expect(len).toHaveText('3:00.000')

  await select(page, '1:00.000', '2:00.000')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('2:00.000')
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^2:00\.000 /)

  await page.reload()
  await ready(page)
  await expect(len).toHaveText('2:00.000')
  // Positions well away from the cut, which Smooth Delete redraws, on both sides of it.
  const picks = [0, 12345, 30 * rate, 90 * rate, 120 * rate - 1]
  const samples = await stored<Samples>(page, FILES, 'samples', picks)
  expect(samples.frames).toBe(120 * rate)
  const source = picks.map((i) => (i < 60 * rate ? i : i + 60 * rate))
  expect(samples.picked).toEqual(source.map((i) => (((i * 7919) % 65536) - 32768) / 32768))
  expect(errors).toEqual([])
})
