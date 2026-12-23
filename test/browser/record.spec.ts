import { expect, firstVisit, parseWav, saveAs, seconds, test } from './fixtures.ts'

test('records a take from the microphone', async ({ page }) => {
  await firstVisit(page)
  const len = page.locator('#len')
  await page.locator('#rec').click()
  // The fake microphone beeps about once a second. The length counts the samples received, so this take holds a beep.
  await expect.poll(async () => seconds(await len.innerText()), { timeout: 15_000 }).toBeGreaterThan(2)
  await page.locator('#stop').click()
  await expect(page.locator('#status')).toHaveText('Saved “Take 1”.')
  expect(seconds(await len.innerText())).toBeGreaterThan(2)

  const { samples } = parseWav(await saveAs(page, 'Take 1.wav'))
  // A tenth of full scale: far above dither or rounding, so only real signal passes.
  expect(samples.reduce((peak, s) => Math.max(peak, Math.abs(s)), 0)).toBeGreaterThan(3277)
})
