import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  noise,
  openWav,
  parseWav,
  saveAs,
  select,
  test,
} from './fixtures.ts'

test('deletes a selection, and undo restores it', async ({ page }) => {
  await firstVisit(page)
  const source = noise(1, 44100)
  await openWav(page, 'edit.wav', buildWav(44100, 1, source))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')

  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')

  await page.keyboard.press('ControlOrMeta+z')
  await expect(len).toHaveText('0:01.000')
  const restored = parseWav(await saveAs(page, 'edit.wav')).samples
  expect(firstDifference(restored, source)).toBe(-1)
})
