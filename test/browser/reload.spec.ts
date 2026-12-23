import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  noise,
  openWav,
  parseWav,
  ready,
  saveAs,
  select,
  test,
} from './fixtures.ts'

test('keeps an edit across a reload', async ({ page }) => {
  await firstVisit(page)
  await openWav(page, 'reload.wav', buildWav(44100, 1, noise(2, 44100)))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')

  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')
  // The row's title is drawn from the stored file, so it changes once the autosave has finished.
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:00\.700 /)
  const before = parseWav(await saveAs(page, 'reload.wav')).samples

  await page.reload()
  await ready(page)
  await expect(len).toHaveText('0:00.700')
  const after = parseWav(await saveAs(page, 'reload.wav')).samples
  expect(firstDifference(after, before)).toBe(-1)
})
