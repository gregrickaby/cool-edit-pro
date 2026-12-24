import type { Locator, Page } from '@playwright/test'
import {
  allowDrawing,
  buildWav,
  expect,
  firstVisit,
  noise,
  openPhaseAnalysis,
  openWav,
  painted,
  pickAllowDrawing,
  pixels,
  test,
} from './fixtures.ts'

/** Opens a second of stereo noise and Phase Analysis. */
async function openPlot(page: Page): Promise<{ dialog: Locator; plot: Locator }> {
  await firstVisit(page)
  await openWav(page, 'stereo.wav', buildWav(44100, 2, noise(64, 2 * 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')
  return openPhaseAnalysis(page)
}

test('draws the same plot after Allow Drawing is turned on', async ({ page }) => {
  const { plot } = await openPlot(page)
  const before = await pixels(plot)
  await allowDrawing(page)
  await expect.poll(() => pixels(plot)).toBe(before)
})

test('draws the same plot after Allow Drawing is turned off', async ({ page }) => {
  const { plot } = await openPlot(page)
  const before = await pixels(plot)
  const { draw } = await allowDrawing(page)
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
