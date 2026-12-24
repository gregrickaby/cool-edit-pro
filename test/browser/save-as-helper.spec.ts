// The `saveAs` helper the other tests read saved files with: it returns what its own save wrote, not an earlier one's.
import {
  buildWav,
  closeStarted,
  expect,
  firstDifference,
  firstVisit,
  holdClose,
  noise,
  openWav,
  parseWav,
  ready,
  releaseClose,
  saveAs,
  select,
  test,
} from './fixtures.ts'

// Each edit deletes the end of the file, which leaves no join for Smooth Delete to fill.

test('reads the second save of the same name, not the first', async ({ page }) => {
  await firstVisit(page)
  const source = noise(21, 44100)
  await openWav(page, 'twice.wav', buildWav(44100, 1, source))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')
  expect(firstDifference(parseWav(await saveAs(page, 'twice.wav')).samples, source)).toBe(-1)

  await select(page, '0:00.700', '0:01.000')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')
  const edited = source.slice(0, 30870)

  // The test proves nothing unless the first save's message is still showing.
  await expect(page.locator('#status')).toHaveText('Saved “twice.wav” to disk.')
  await page.evaluate(holdClose)
  let returned = false
  const second = saveAs(page, 'twice.wav').finally(() => (returned = true))
  // It is awaited below. Until then a rejection must not go unhandled.
  second.catch(() => {})
  await closeStarted(page)
  // Release the write once the helper has returned, or has moved off the first save's status to wait for this one.
  await expect
    .poll(async () => returned || (await page.locator('#status').textContent()) !== 'Saved “twice.wav” to disk.')
    .toBe(true)
  await releaseClose(page)
  expect(firstDifference(parseWav(await second).samples, edited)).toBe(-1)
})

test('reads a save made after a reload', async ({ page }) => {
  await firstVisit(page)
  const source = noise(22, 44100)
  await openWav(page, 'after.wav', buildWav(44100, 1, source))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')
  await saveAs(page, 'after.wav')

  await select(page, '0:00.700', '0:01.000')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')
  // The row's title is drawn from the stored file, so it changes once the autosave has finished.
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:00\.700 /)

  await page.reload()
  await ready(page)
  await expect(len).toHaveText('0:00.700')
  const edited = source.slice(0, 30870)
  expect(firstDifference(parseWav(await saveAs(page, 'after.wav')).samples, edited)).toBe(-1)
})
