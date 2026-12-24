import type { Page } from '@playwright/test'
import { buildWav, expect, firstVisit, menu, noise, openWav, test } from './fixtures.ts'

// A new session runs at 48 kHz, so a 44.1 kHz file is converted in the worker on its way in.
const FRAMES = 44101
const CONVERTED_FRAMES = 48001

/** The length in frames of every block in the saved session. */
const savedBlocks = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number[]>((resolve, reject) => {
        const open = indexedDB.open('cool-edit-pro-sessions')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const read = open.result.transaction('sessions').objectStore('sessions').getAll()
          read.onerror = () => reject(read.error)
          read.onsuccess = () => {
            const [saved] = read.result as { session: { tracks: { blocks: { length: number }[] }[] } }[]
            open.result.close()
            resolve(saved?.session.tracks.flatMap((t) => t.blocks.map((b) => b.length)) ?? [])
          }
        }
      }),
  )

async function openShortFile(page: Page) {
  await firstVisit(page)
  await openWav(page, 'short.wav', buildWav(44100, 1, noise(4, FRAMES)))
  await expect(page.locator('#len')).toHaveText('0:01.000')
}

async function expectConvertedBlock(page: Page) {
  await expect(page.locator('#mtarea')).toBeVisible()
  await expect.poll(() => savedBlocks(page)).toEqual([CONVERTED_FRAMES])
}

test('Insert in Multitrack converts a file to the session rate', async ({ page }) => {
  await openShortFile(page)
  await menu(page, 'Edit', /^Insert in Multitrack/)
  await expectConvertedBlock(page)
})

test('the Files tab inserts a file at the session rate', async ({ page }) => {
  await openShortFile(page)
  await page.getByRole('button', { name: 'Insert Into Multitrack' }).click()
  await expectConvertedBlock(page)
})

test('Cancel during a conversion adds no block', async ({ page }) => {
  await firstVisit(page)
  // Two minutes of stereo, which takes seconds to convert. It's built in the page, being too big to pass in.
  await page.evaluate(async () => {
    const rate = 44100
    const samples = new Int16Array(rate * 120 * 2)
    for (let i = 0; i < samples.length; i++) samples[i] = (i * 7919) % 20000
    const header = new DataView(new ArrayBuffer(44))
    const text = (at: number, s: string) => [...s].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)))
    text(0, 'RIFF')
    header.setUint32(4, 36 + samples.byteLength, true)
    text(8, 'WAVEfmt ')
    header.setUint32(16, 16, true)
    header.setUint16(20, 1, true)
    header.setUint16(22, 2, true)
    header.setUint32(24, rate, true)
    header.setUint32(28, rate * 4, true)
    header.setUint16(32, 4, true)
    header.setUint16(34, 16, true)
    text(36, 'data')
    header.setUint32(40, samples.byteLength, true)
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('open', { create: true })
    const writable = await (await dir.getFileHandle('long.wav', { create: true })).createWritable()
    await writable.write(new Blob([header.buffer, samples]))
    await writable.close()
    sessionStorage.setItem('pick', 'long.wav')
  })
  await menu(page, 'File', /^Open\.\.\./)
  await expect(page.locator('#len')).toHaveText('2:00.000')

  await menu(page, 'Edit', /^Insert in Multitrack/)
  const dialog = page.getByRole('dialog', { name: 'Insert in Multitrack' })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  // The session's length, which is the end of its last block.
  await menu(page, 'View', /^Multitrack View/)
  await expect(page.locator('#len')).toHaveText('0:00.000')
})
