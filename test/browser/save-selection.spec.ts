// File > Save Selection and its toolbar button, from the enabled state to the bytes written.
import type { Page } from '@playwright/test'
import {
  buildWav,
  consoleTest as test,
  expect,
  firstDifference,
  firstVisit,
  menu,
  noise,
  openWav,
  parseWav,
  select,
} from './fixtures.ts'

const fileMenu = (page: Page) => page.locator('#menubar').getByRole('button', { name: 'File', exact: true })
const menuItem = (page: Page) => page.locator('#menubar').getByRole('menuitem', { name: /^Save Selection/ })
const toolButton = (page: Page) => page.getByRole('button', { name: 'Save highlighted selection', exact: true })

/** Checks that the menu item and the toolbar button are both enabled, or both disabled. */
async function expectSaveSelection(page: Page, enabled: boolean) {
  await expect(toolButton(page)).toBeEnabled({ enabled })
  await fileMenu(page).click()
  await expect(menuItem(page)).toBeEnabled({ enabled })
  await fileMenu(page).click()
  await expect(menuItem(page)).toBeHidden()
}

async function expectUndo(page: Page, enabled: boolean) {
  const bar = page.locator('#menubar')
  const edit = bar.getByRole('button', { name: 'Edit', exact: true })
  await edit.click()
  const undo = bar.getByRole('menuitem', { name: /^Undo/ })
  await expect(undo).toBeEnabled({ enabled })
  await edit.click()
  await expect(undo).toBeHidden()
}

/** The names of the files saved to disk, and the bytes of `name`. */
async function saved(page: Page, name: string) {
  const { names, bytes } = await page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('saved')
    const found: string[] = []
    for await (const key of (dir as unknown as { keys: () => AsyncIterable<string> }).keys()) found.push(key)
    const blob = await (await dir.getFileHandle(file)).getFile()
    return { names: found, bytes: [...new Uint8Array(await blob.arrayBuffer())] }
  }, name)
  return { names, wav: parseWav(new Uint8Array(bytes)) }
}

test('is enabled only while something is selected', async ({ page }) => {
  await firstVisit(page)
  await openWav(page, 'state.wav', buildWav(44100, 1, noise(31, 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')
  await expectSaveSelection(page, false)

  await select(page, '0:00.200', '0:00.500')
  await expectSaveSelection(page, true)

  // Leaves the Sel field, where Escape is the field's own key.
  await page.locator('#sel-end').blur()
  await page.keyboard.press('Escape')
  await expectSaveSelection(page, false)
})

test('the menu item writes exactly the selected stereo frames and leaves the file alone', async ({ page }) => {
  await firstVisit(page)
  const rate = 22050
  const left = noise(32, rate)
  const right = noise(33, rate)
  const source = left.flatMap((l, i) => [l, right[i]])
  await openWav(page, 'pick.wav', buildWav(rate, 2, source))
  await expect(page.locator('#len')).toHaveText('0:01.000')
  await select(page, '0:00.200', '0:00.500')
  await expectUndo(page, false)

  await menu(page, 'File', /^Save Selection/)
  await expect(page.locator('#status')).toHaveText('Saved “pick selection.wav” to disk.')
  const { names, wav } = await saved(page, 'pick selection.wav')
  expect(names).toEqual(['pick selection.wav'])
  const { samples, ...format } = wav
  // Frames 4410 up to 11025.
  const expected = source.slice(4410 * 2, 11025 * 2)
  expect(format).toEqual({ formatTag: 1, channels: 2, sampleRate: rate, bits: 16, dataBytes: 6615 * 4 })
  expect(firstDifference(samples, expected)).toBe(-1)

  await expect(page.locator('#len')).toHaveText('0:01.000')
  await expect(page.locator('#sel-begin')).toHaveValue('0:00.200')
  await expect(page.locator('#sel-end')).toHaveValue('0:00.500')
  await expectUndo(page, false)
})

test('the toolbar button does the same, and keeps the undo history', async ({ page }) => {
  // Off, a cut at the end leaves the rest of the samples unchanged.
  await page.addInitScript(() => localStorage.setItem('cool-edit-pro-display', '{"smoothDelete":false}'))
  await firstVisit(page)
  const source = noise(34, 44100)
  await openWav(page, 'tool.wav', buildWav(44100, 1, source))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')
  await select(page, '0:00.800', '0:01.000')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.800')
  await select(page, '0:00.300', '0:00.700')
  await expectUndo(page, true)

  await toolButton(page).click()
  await expect(page.locator('#status')).toHaveText('Saved “tool selection.wav” to disk.')
  const { names, wav } = await saved(page, 'tool selection.wav')
  expect(names).toEqual(['tool selection.wav'])
  const { samples, ...format } = wav
  // Frames 13230 up to 30870.
  expect(format).toEqual({ formatTag: 1, channels: 1, sampleRate: 44100, bits: 16, dataBytes: 17640 * 2 })
  expect(firstDifference(samples, source.slice(13230, 30870))).toBe(-1)

  await expect(len).toHaveText('0:00.800')
  await expect(page.locator('#sel-begin')).toHaveValue('0:00.300')
  await expect(page.locator('#sel-end')).toHaveValue('0:00.700')
  await expectUndo(page, true)
})
