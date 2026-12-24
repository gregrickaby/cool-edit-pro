import type { Locator, Page } from '@playwright/test'
import { buildWav, consoleTest, expect, firstVisit, menu, noise, openWav, test } from './fixtures.ts'

/** One second of stereo noise. */
const stereo = () => buildWav(44100, 2, noise(64, 2 * 44100))

/** Analyze > Show Phase Analysis, then its window and plot canvas. */
async function openPhaseAnalysis(page: Page): Promise<{ dialog: Locator; plot: Locator }> {
  await menu(page, 'Analyze', /^Show Phase Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Phase Analysis', exact: true })
  await expect(dialog).toBeVisible()
  // The plot is hidden from assistive technology, so it has no role to find it by.
  return { dialog, plot: dialog.locator('.dlg-ctl canvas') }
}

/** Whether any pixel of `canvas` has been painted. A cleared canvas is transparent all over. */
const painted = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height)
    return data.some((value, i) => i % 4 === 3 && value > 0)
  })

/** Picks Allow Drawing from the right-click menu of `plot`. */
async function pickAllowDrawing(page: Page, plot: Locator): Promise<void> {
  // The plot takes no pointer events of its own, so the click lands on the dialog under it, as a user's does.
  await plot.click({ button: 'right', force: true })
  // A checked item's name starts with its check mark.
  await page.getByRole('menuitemcheckbox', { name: /Allow Drawing$/ }).click()
}

/** Opens a stereo file and the window, and turns Allow Drawing on through its confirm. */
async function allowDrawing(page: Page) {
  await firstVisit(page)
  await openWav(page, 'stereo.wav', stereo())
  await expect(page.locator('#len')).toHaveText('0:01.000')
  const { dialog, plot } = await openPhaseAnalysis(page)
  await expect.poll(() => painted(plot)).toBe(true)

  await pickAllowDrawing(page, plot)
  const confirm = page.getByRole('dialog', { name: 'Power User feature', exact: true })
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(confirm).toBeHidden()
  const draw = dialog.getByRole('button', { name: 'Draw', exact: true })
  await expect(draw).toBeVisible()
  return { plot, draw }
}

test('keeps the plot visible after Allow Drawing is turned on', async ({ page }) => {
  const { plot } = await allowDrawing(page)
  await expect.poll(() => painted(plot)).toBe(true)
})

test('keeps the plot visible after Allow Drawing is turned off', async ({ page }) => {
  const { plot, draw } = await allowDrawing(page)
  await pickAllowDrawing(page, plot)
  await expect(draw).toBeHidden()
  await expect.poll(() => painted(plot)).toBe(true)
})

consoleTest('opens without a console error, with and without a file open', async ({ page }) => {
  await firstVisit(page)
  // The menu item is off until a file is open, so the window only meets no file when its file closes.
  await page.locator('#menubar').getByRole('button', { name: 'Analyze', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: /^Show Phase Analysis/ })).toBeDisabled()
  await page.keyboard.press('Escape')

  await openWav(page, 'stereo.wav', stereo())
  await expect(page.locator('#len')).toHaveText('0:01.000')
  const { dialog, plot } = await openPhaseAnalysis(page)
  await expect.poll(() => painted(plot)).toBe(true)

  await page.getByRole('button', { name: 'Close File', exact: true }).click()
  const prompt = page.getByRole('dialog', { name: 'Cool Edit Pro', exact: true })
  await prompt.getByRole('button', { name: 'No', exact: true }).click()
  await expect(page.locator('#files')).toHaveText('No files yet.')
  await expect(dialog).toBeVisible()
  await expect.poll(() => painted(plot)).toBe(true)
})
