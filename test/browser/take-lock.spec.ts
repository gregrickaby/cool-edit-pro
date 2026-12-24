// An insert take's file is fixed from the Record press: while the microphone prompt is up, no other file opens and the
// open one stays, until the take starts, Stop cancels it or the prompt is refused.
import type { Page } from '@playwright/test'
import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  menu,
  noise,
  openWav,
  parseWav,
  saveAs,
  seconds,
  consoleTest as test,
} from './fixtures.ts'

const rateA = 22050
const rateB = 48000
const samplesA = noise(1, rateA)
const samplesB = noise(2, rateB / 2)

/** The page's hold on the mic prompt. */
interface Prompt {
  asked: number
  allowMic: () => void
  refuseMic: () => void
}

/** Holds every mic request until the test allows it, which then asks the real one, or refuses it. */
async function holdMicPrompt(page: Page): Promise<void> {
  await page.evaluate(() => {
    const media = navigator.mediaDevices
    const original = media.getUserMedia.bind(media)
    const prompt = window as unknown as Prompt
    const answer = new Promise<void>((resolve, reject) => {
      prompt.allowMic = resolve
      prompt.refuseMic = () => reject(new DOMException('Permission denied', 'NotAllowedError'))
    })
    prompt.asked = 0
    media.getUserMedia = async (constraints) => {
      prompt.asked++
      await answer
      return original(constraints)
    }
  })
}

const allowMic = (page: Page) => page.evaluate(() => (window as unknown as Prompt).allowMic())
const refuseMic = (page: Page) => page.evaluate(() => (window as unknown as Prompt).refuseMic())

const row = (page: Page, name: string) => page.locator('#files .file .name', { hasText: name })

/** Checks that `name` is the open file, by the Files tab, the title and the status bar. */
async function expectOpen(page: Page, name: 'A' | 'B'): Promise<void> {
  await expect(page.locator('#files .file.open .name')).toHaveText(name)
  await expect(page.locator('#title')).toHaveText(`${name} - Cool Edit Pro`)
  await expect(page.locator('#st-format')).toContainText(String(name === 'A' ? rateA : rateB))
  await expect(page.locator('#len')).toHaveText(name === 'A' ? '0:01.000' : '0:00.500')
}

/** Opens B then A from disk, picks Insert at cursor, and presses Record with the mic prompt held. */
async function pressRecordIntoA(page: Page): Promise<void> {
  await firstVisit(page)
  await openWav(page, 'B.wav', buildWav(rateB, 1, samplesB))
  await expect(page.locator('#status')).toHaveText('Opened “B”.')
  await openWav(page, 'A.wav', buildWav(rateA, 1, samplesA))
  await expect(page.locator('#status')).toHaveText('Opened “A”.')

  await menu(page, 'Options', /^Device Order/)
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: 'Insert at cursor' }).check()
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expectOpen(page, 'A')

  await holdMicPrompt(page)
  await page.locator('#rec').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as Prompt).asked)).toBe(1)
}

test('no other file opens during the mic prompt, and the take goes into the file that was open', async ({ page }) => {
  await pressRecordIntoA(page)

  await row(page, 'B').click()
  // A refused open shows nothing, so give one that wasn't refused the time to load.
  await page.waitForTimeout(500)
  await expectOpen(page, 'A')
  await expect(page.locator('#files-tools').getByRole('button', { name: 'Close File' })).toBeDisabled()
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name: 'File', exact: true }).click()
  await expect(bar.getByRole('menuitem', { name: /^Delete File/ })).toBeDisabled()
  await page.keyboard.press('Escape')

  const allowedAt = Date.now()
  await allowMic(page)
  await expect(page.locator('#rec')).toHaveAttribute('aria-pressed', 'true')
  const clock = page.locator('#time')
  await expect.poll(async () => seconds(await clock.innerText()), { timeout: 15_000 }).toBeGreaterThan(1.5)
  const atLeast = seconds(await clock.innerText())
  await page.locator('#stop').click()
  await expect(page.locator('#status')).toHaveText(/^Inserted 0:\d\d\.\d{3} at the cursor\.$/)
  const atMost = (Date.now() - allowedAt) / 1000

  await expect(page.locator('#files .file.open .name')).toHaveText('A')
  await expect(page.locator('#st-format')).toContainText(String(rateA))
  const { samples, sampleRate } = parseWav(await saveAs(page, 'A.wav'))
  expect(sampleRate).toBe(rateA)
  const taken = samples.length - samplesA.length
  // The mic's blocks and the clock are apart by a fraction of a second. A take at 48000 Hz would be over twice as long.
  expect(taken / rateA).toBeGreaterThan(atLeast - 0.3)
  expect(taken / rateA).toBeLessThan(atMost + 0.3)
  // The take went in at the cursor, the first sample, so A's own audio follows it.
  expect(firstDifference(samples.slice(taken), samplesA)).toBe(-1)

  await row(page, 'B').click()
  await expectOpen(page, 'B')
})

test('Stop during the mic prompt lets another file open', async ({ page }) => {
  await pressRecordIntoA(page)

  await page.locator('#stop').click()
  await row(page, 'B').click()
  await expectOpen(page, 'B')

  // The answer to the cancelled press starts no take.
  await allowMic(page)
  await expect(page.locator('#status')).toHaveText(/^Mic ready/)
  await expect(page.locator('#rec')).not.toHaveAttribute('aria-pressed', 'true')
  await expectOpen(page, 'B')
})

test('a refused mic prompt shows why and lets another file open', async ({ page }) => {
  await pressRecordIntoA(page)

  await refuseMic(page)
  await expect(page.locator('#status')).toHaveText('Permission denied')
  await expect(page.locator('#rec')).not.toHaveAttribute('aria-pressed', 'true')
  await row(page, 'B').click()
  await expectOpen(page, 'B')
})
