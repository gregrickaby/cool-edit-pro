// A picked microphone that fails to open: Record asks for it again, and records once it opens.
import { expect, firstVisit, menu, seconds, test as base } from './fixtures.ts'

const test = base.extend<{ consoleErrors: void }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('console', (m) => void (m.type() === 'error' && errors.push(m.text())))
      await use()
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
})

/** The page's stand-in for a mic that is gone: the device id each call asked for, and the way back. */
interface Gone {
  asked: unknown[]
  restoreMic: () => void
}

test('Record asks again for a picked mic that failed to open, and records once it opens', async ({ page }) => {
  await firstVisit(page)
  const status = page.locator('#status')
  const rec = page.locator('#rec')
  const clock = page.locator('#time')
  const len = page.locator('#len')
  // A checkbox item, which `menu` doesn't pick.
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name: 'Options', exact: true }).click()
  await bar.getByRole('menuitemcheckbox', { name: /^Monitor Record Level/ }).click()
  await expect(status).toHaveText('Monitoring the record level. Press Stop to quit.')

  await page.evaluate(() => {
    const media = navigator.mediaDevices
    const original = media.getUserMedia
    const gone = window as unknown as Gone
    gone.asked = []
    gone.restoreMic = () => void (media.getUserMedia = original)
    media.getUserMedia = async (constraints) => {
      gone.asked.push((constraints as { audio: MediaTrackConstraints }).audio.deviceId)
      // Numbered, so the status tells which call failed.
      throw new DOMException(`Requested device not found (call ${gone.asked.length})`, 'NotFoundError')
    }
  })
  const asked = () => page.evaluate(() => (window as unknown as Gone).asked)

  await menu(page, 'Options', /^Device Order/)
  const dialog = page.getByRole('dialog')
  await dialog.locator('select[data-id="9102"]').selectOption({ index: 1 })
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(status).toHaveText('Requested device not found (call 1)')

  await rec.click()
  await expect(status).toHaveText('Requested device not found (call 2)')
  const [picked, again] = await asked()
  expect(again).toEqual(picked)
  // A take that had started would have grown by now.
  await page.waitForTimeout(1000)
  await expect(rec).not.toHaveAttribute('aria-pressed', 'true')
  await expect(clock).not.toHaveClass(/\brec\b/)
  await expect(len).toHaveText('0:00.000')

  await page.evaluate(() => (window as unknown as Gone).restoreMic())
  await rec.click()
  await expect(rec).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => seconds(await len.innerText()), { timeout: 15_000 }).toBeGreaterThan(1)
  await page.locator('#stop').click()
  await expect(status).toHaveText('Saved “Take 1”.')
  expect(seconds(await len.innerText())).toBeGreaterThan(1)
})
