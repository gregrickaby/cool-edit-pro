// A microphone that fails: Record asks for it again, records once it opens, and shows why when it can't.
import type { Page } from '@playwright/test'
import { expect, firstVisit, menu, seconds, consoleTest as test } from './fixtures.ts'

/** The page's stand-in for a mic that is gone: the device id each call asked for, and the way back. */
interface Gone {
  asked: unknown[]
  restoreMic: () => void
}

/** The page's hold on the stream the app's mic open got. */
interface Kept {
  mic: MediaStream
}

/** Options > Monitor Record Level, then waits for the mic. */
async function monitorRecordLevel(page: Page) {
  // A checkbox item, which `menu` doesn't pick.
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name: 'Options', exact: true }).click()
  await bar.getByRole('menuitemcheckbox', { name: /^Monitor Record Level/ }).click()
  await expect(page.locator('#status')).toHaveText('Monitoring the record level. Press Stop to quit.')
}

test('Record asks again for a picked mic that failed to open, and records once it opens', async ({ page }) => {
  await firstVisit(page)
  const status = page.locator('#status')
  const rec = page.locator('#rec')
  const clock = page.locator('#time')
  const len = page.locator('#len')
  await monitorRecordLevel(page)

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

test('Record shows why, and starts no take, when the open mic has gone', async ({ page }) => {
  await firstVisit(page)
  const status = page.locator('#status')
  const rec = page.locator('#rec')
  await page.evaluate(() => {
    const media = navigator.mediaDevices
    const original = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints) => ((window as unknown as Kept).mic = await original(constraints))
  })
  await monitorRecordLevel(page)

  // A stopped track reads as ended, as an unplugged or revoked mic's does.
  await page.evaluate(() => {
    for (const track of (window as unknown as Kept).mic.getTracks()) track.stop()
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Requested device not found', 'NotFoundError')
    }
  })
  await rec.click()
  await expect(status).toHaveText('Requested device not found')
  await expect(rec).not.toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#time')).not.toHaveClass(/\brec\b/)
  await expect(page.locator('#len')).toHaveText('0:00.000')
})

test('Record says so when the picked mic is not connected', async ({ page }) => {
  await firstVisit(page)
  // Lists one mic more than there is, so picking it has the browser itself refuse the id.
  await page.evaluate(() => {
    const media = navigator.mediaDevices
    const list = media.enumerateDevices.bind(media)
    const gone = { kind: 'audioinput', deviceId: 'gone', label: 'Unplugged mic', groupId: '' } as MediaDeviceInfo
    media.enumerateDevices = async () => [...(await list()), gone]
  })
  await menu(page, 'Options', /^Device Order/)
  const dialog = page.getByRole('dialog')
  await dialog.locator('select[data-id="9102"]').selectOption({ label: 'Unplugged mic' })
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()

  const rec = page.locator('#rec')
  await rec.click()
  await expect(page.locator('#status')).toHaveText(
    'The selected microphone is not connected. Pick another in Options > Device Order.',
  )
  await expect(rec).not.toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#time')).not.toHaveClass(/\brec\b/)
  await expect(page.locator('#time')).toHaveText('0:00.000')
  await expect(page.locator('#len')).toHaveText('0:00.000')
})
