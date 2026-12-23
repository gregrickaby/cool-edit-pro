import type { Page } from '@playwright/test'
import { buildWav, expect, firstVisit, menu, noise, openWav, test } from './fixtures.ts'

/**
 * Answers each worker job for `effect` with the error `message`, in the worker's place, and lets the other jobs run.
 * `window.fxJobs` lists how each job ended.
 */
function failEffect({ effect, message }: { effect: string; message: string }) {
  const jobs: string[] = []
  Object.assign(window, { fxJobs: jobs })
  const proto = Worker.prototype as { postMessage(data: unknown, transfer?: Transferable[]): void }
  const post = proto.postMessage
  proto.postMessage = function (this: Worker, data: unknown, transfer?: Transferable[]) {
    const sent = data as { type: string; job: number; steps: { effect: string }[] }
    if (sent.type !== 'job') return post.call(this, data, transfer)
    const name = sent.steps[0].effect
    if (name === effect) {
      jobs.push(`${name}: error`)
      const reply = new MessageEvent('message', { data: { type: 'error', job: sent.job, message } })
      return queueMicrotask(() => void this.onmessage?.(reply))
    }
    this.addEventListener('message', ({ data: got }: MessageEvent<{ type: string; job: number }>) => {
      if (got.job === sent.job && (got.type === 'done' || got.type === 'error')) jobs.push(`${name}: ${got.type}`)
    })
    post.call(this, data, transfer)
  }
}

const fxJobs = (page: Page) => page.evaluate(() => (window as unknown as { fxJobs: string[] }).fxJobs)

/** Adds the first preset of `effect` to the rack of track `number`, through its FX button. */
async function addToRack(page: Page, number: number, effect: string) {
  const fx = page.getByRole('button', { name: /^FX/ }).nth(number - 1)
  await fx.click()
  const dialog = page.getByRole('dialog')
  const available = dialog.locator('select[data-id="3065"]')
  const option = available.locator('option', { hasText: `${effect}:` }).first()
  await available.selectOption({ label: await option.innerText() })
  await dialog.getByRole('button', { name: 'Add >>' }).click()
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(fx).toHaveText('FX 1')
}

test('names the track whose effects rack fails, after another track renders', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.addInitScript(failEffect, { effect: 'dynamics', message: 'forced failure' })
  await firstVisit(page)
  await openWav(page, 'rack.wav', buildWav(44100, 1, noise(8, 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')

  await menu(page, 'Edit', /^Insert in Multitrack/)
  const third = page.getByRole('textbox', { name: 'Track 3 name', exact: true })
  await third.click()
  await page.getByRole('button', { name: 'Switch to Edit View' }).click()
  await menu(page, 'Edit', /^Insert in Multitrack/)
  await expect(third).toBeVisible()

  const status = page.locator('#status')
  const failed = 'Background mixing failed on track 1: forced failure'
  await addToRack(page, 1, 'Dynamics')
  await expect(status).toHaveText(failed)

  // Every status from here on, so a later retry can't hide what the job said after track 3.
  await status.evaluate((el) => {
    const seen: string[] = []
    Object.assign(window, { statuses: seen })
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) seen.push(n.textContent ?? '')
    }).observe(el, { childList: true })
  })
  await addToRack(page, 3, 'FFT Filter')
  await expect.poll(() => fxJobs(page)).toContain('fft-filter: done')
  await expect(status).toHaveText(failed)
  const statuses = await page.evaluate(() => (window as unknown as { statuses: string[] }).statuses)
  const after = statuses.slice(statuses.indexOf('Background mixing track 3...') + 1)
  expect(statuses).toContain('Background mixing track 3...')
  expect(new Set(after.filter((t) => !t.startsWith('Background mixing track ')))).toEqual(new Set([failed]))
  expect(errors).toEqual([])
})
