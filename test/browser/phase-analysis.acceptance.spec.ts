import type { Page } from '@playwright/test'
import {
  allowDrawing,
  buildWav,
  consoleTest,
  expect,
  firstVisit,
  noise,
  openPhaseAnalysis,
  openWav,
  painted,
  pickAllowDrawing,
  test,
} from './fixtures.ts'

/** One second of stereo noise. */
const stereo = () => buildWav(44100, 2, noise(64, 2 * 44100))

/** Opens one second of stereo noise. */
async function openStereo(page: Page): Promise<void> {
  await firstVisit(page)
  await openWav(page, 'stereo.wav', stereo())
  await expect(page.locator('#len')).toHaveText('0:01.000')
}

test('keeps the plot visible after Allow Drawing is turned on', async ({ page }) => {
  await openStereo(page)
  const { plot } = await allowDrawing(page)
  await expect.poll(() => painted(plot)).toBe(true)
})

test('keeps the plot visible after Allow Drawing is turned off', async ({ page }) => {
  await openStereo(page)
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
