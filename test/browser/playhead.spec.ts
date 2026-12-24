import type { Page } from '@playwright/test'
import { buildWav, expect, firstVisit, menu, noise, openWav, seconds, test } from './fixtures.ts'

const pixels = (page: Page, id: string) => page.locator(id).evaluate((c: HTMLCanvasElement) => c.toDataURL())

/** True when anything on the canvas is opaque. */
const marked = (page: Page, id: string) =>
  page.locator(id).evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    return data.some((v, i) => i % 4 === 3 && v > 0)
  })

test('during playback the playhead moves, the wave keeps its pixels, and a press or drag on it selects', async ({
  page,
}) => {
  await firstVisit(page)
  await openWav(page, 'long.wav', buildWav(8000, 1, noise(7, 8000 * 60)))
  await expect(page.locator('#len')).toHaveText('1:00.000')
  const wave = await pixels(page, '#wave')

  await page.locator('#play').click()
  await expect.poll(() => marked(page, '#wave-playhead')).toBe(true)
  const first = await pixels(page, '#wave-playhead')
  await expect.poll(() => pixels(page, '#wave-playhead')).not.toBe(first)
  expect((await pixels(page, '#wave')) === wave, 'the wave canvas was redrawn differently').toBe(true)

  const box = (await page.locator('#wave').boundingBox())!
  expect(await page.locator('#wave-playhead').boundingBox()).toEqual(box)
  const x = (share: number) => box.x + box.width * share
  const y = box.y + box.height / 2
  const play = page.locator('#play')
  // A press on the wave stops playback, and the playhead goes with it.
  await page.mouse.click(x(0.5), y)
  // Within 0.5 s, here and for the drag below: one pixel is about 0.06 s of this view, so this allows a few of rounding.
  await expect.poll(async () => seconds(await page.locator('#sel-begin').inputValue())).toBeCloseTo(30, 0)
  await expect(play).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => marked(page, '#wave-playhead')).toBe(false)

  await play.click()
  await expect.poll(() => marked(page, '#wave-playhead')).toBe(true)
  await page.mouse.move(x(0.25), y)
  await page.mouse.down()
  await page.mouse.move(x(0.75), y)
  await page.mouse.up()
  await expect.poll(async () => seconds(await page.locator('#sel-len').inputValue())).toBeCloseTo(30, 0)
  await expect(play).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => marked(page, '#wave-playhead')).toBe(false)
})

test('a click on the tracks during playback reaches them', async ({ page }) => {
  await firstVisit(page)
  await openWav(page, 'long.wav', buildWav(8000, 1, noise(7, 8000 * 60)))
  await expect(page.locator('#len')).toHaveText('1:00.000')
  await menu(page, 'Edit', /^Insert in Multitrack/)
  await page.locator('#play').click()
  await expect.poll(() => marked(page, '#mt-playhead')).toBe(true)

  const box = (await page.locator('#mt-tracks').boundingBox())!
  expect(await page.locator('#mt-playhead').boundingBox()).toEqual(box)
  // The second track, a quarter of the way along the view.
  const pitch = (await page.locator('.mt-track').first().boundingBox())!.height
  await page.mouse.click(box.x + box.width / 4, box.y + pitch * 1.5)
  await expect(page.locator('.mt-track').nth(1)).toHaveClass(/current/)
  await expect(page.locator('#sel-begin')).not.toHaveValue('0:00.000')
})
