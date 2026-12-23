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

test('saves a WAV with the edited samples', async ({ page }) => {
  // Smooth Delete, on by default, redraws the samples around a cut. Off, the rest must come through unchanged.
  await page.addInitScript(() => localStorage.setItem('cool-edit-pro-display', '{"smoothDelete":false}'))
  await firstVisit(page)

  const rate = 44100
  const left = noise(3, rate)
  const right = noise(4, rate)
  const source = left.flatMap((l, i) => [l, right[i]])
  await openWav(page, 'export.wav', buildWav(rate, 2, source))
  await expect(page.locator('#len')).toHaveText('0:01.000')

  await select(page, '0:00.250', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(page.locator('#len')).toHaveText('0:00.750')

  const { samples, ...format } = parseWav(await saveAs(page, 'export.wav'))
  const expected = [...source.slice(0, 0.25 * rate * 2), ...source.slice(0.5 * rate * 2)]
  expect(format).toEqual({
    formatTag: 1,
    channels: 2,
    sampleRate: rate,
    bits: 16,
    dataBytes: expected.length * 2,
  })
  expect(firstDifference(samples, expected)).toBe(-1)
})
