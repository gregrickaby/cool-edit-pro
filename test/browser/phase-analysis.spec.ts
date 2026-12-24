import type { Locator, Page } from '@playwright/test'
import { buildWav, expect, firstVisit, menu, noise, openWav, test } from './fixtures.ts'

/** The plot canvas's pixels, to compare one drawing with another. */
const pixels = (canvas: Locator) => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL())

/** Whether any pixel of `canvas` has been painted. A cleared canvas is transparent all over. */
const painted = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height)
    return data.some((value, i) => i % 4 === 3 && value > 0)
  })

/** Opens a second of stereo noise and Analyze > Show Phase Analysis, then waits for the plot. */
async function openPlot(page: Page): Promise<{ dialog: Locator; plot: Locator }> {
  await firstVisit(page)
  await openWav(page, 'stereo.wav', buildWav(44100, 2, noise(64, 2 * 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')
  await menu(page, 'Analyze', /^Show Phase Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Phase Analysis', exact: true })
  // The plot is hidden from assistive technology, so it has no role to find it by.
  const plot = dialog.locator('.dlg-ctl canvas')
  await expect.poll(() => painted(plot)).toBe(true)
  return { dialog, plot }
}

/** Picks Allow Drawing from the right-click menu of `plot`. */
async function pickAllowDrawing(page: Page, plot: Locator): Promise<void> {
  // The plot takes no pointer events of its own, so the click lands on the dialog under it, as a user's does.
  await plot.click({ button: 'right', force: true })
  // A checked item's name starts with its check mark.
  await page.getByRole('menuitemcheckbox', { name: /Allow Drawing$/ }).click()
}

/** Turns Allow Drawing on through its confirm, and returns the Draw button it shows. */
async function allowDrawing(page: Page, dialog: Locator, plot: Locator): Promise<Locator> {
  await pickAllowDrawing(page, plot)
  const confirm = page.getByRole('dialog', { name: 'Power User feature', exact: true })
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(confirm).toBeHidden()
  const draw = dialog.getByRole('button', { name: 'Draw', exact: true })
  await expect(draw).toBeVisible()
  return draw
}

test('draws the same plot after Allow Drawing is turned on', async ({ page }) => {
  const { dialog, plot } = await openPlot(page)
  const before = await pixels(plot)
  await allowDrawing(page, dialog, plot)
  await expect.poll(() => pixels(plot)).toBe(before)
})

test('draws the same plot after Allow Drawing is turned off', async ({ page }) => {
  const { dialog, plot } = await openPlot(page)
  const before = await pixels(plot)
  const draw = await allowDrawing(page, dialog, plot)
  await pickAllowDrawing(page, plot)
  await expect(draw).toBeHidden()
  await expect.poll(() => pixels(plot)).toBe(before)
})

test('clears the trace when the file closes', async ({ page }) => {
  const { dialog, plot } = await openPlot(page)
  const withFile = await pixels(plot)

  await page.getByRole('button', { name: 'Close File', exact: true }).click()
  const prompt = page.getByRole('dialog', { name: 'Cool Edit Pro', exact: true })
  await prompt.getByRole('button', { name: 'No', exact: true }).click()
  await expect(page.locator('#files')).toHaveText('No files yet.')
  await expect(dialog).toBeVisible()

  await expect.poll(() => pixels(plot)).not.toBe(withFile)
  await expect.poll(() => painted(plot)).toBe(true)
})
