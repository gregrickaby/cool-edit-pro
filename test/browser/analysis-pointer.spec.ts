// The edges of drawing on the phase plot with a real mouse: a mono file, leaving the plot mid-stroke, the end of
// the file, the selection a stroke leaves, and touch.
import type { Locator, Page } from '@playwright/test'
import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  menu,
  noise,
  openWav,
  painted,
  parseWav,
  saveAs,
  test,
} from './fixtures.ts'

/** At 8000 Hz eight frames make one millisecond, so the Sel fields can count the frames written. */
const RATE = 8000

/** Opens `source` as a WAV of `channels` at `RATE`. */
async function open(page: Page, channels: number, source: number[]): Promise<void> {
  await firstVisit(page)
  await openWav(page, 'draw.wav', buildWav(RATE, channels, source))
  await expect(page.locator('#files')).not.toHaveText('No files yet.')
}

/** The point the given fractions of the way across and down `target`, in page pixels. */
async function pointIn(target: Locator, across: number, down: number) {
  const box = (await target.boundingBox())!
  return { x: box.x + box.width * across, y: box.y + box.height * down }
}

/** Opens Phase Analysis and turns Allow Drawing on through the plot's right-click menu. */
async function allowDrawing(page: Page) {
  await menu(page, 'Analyze', /^Show Phase Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Phase Analysis', exact: true })
  // The plot is hidden from assistive technology, so it has no role to find it by.
  const plot = dialog.locator('.dlg-ctl canvas')
  await expect.poll(() => painted(plot)).toBe(true)

  const centre = await pointIn(plot, 0.5, 0.5)
  await page.mouse.click(centre.x, centre.y, { button: 'right' })
  // A checked item's name starts with its check mark.
  await page.getByRole('menuitemcheckbox', { name: /Allow Drawing$/ }).click()
  const confirm = page.getByRole('dialog', { name: 'Power User feature', exact: true })
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(confirm).toBeHidden()
  const draw = dialog.getByRole('button', { name: 'Draw', exact: true })
  await expect(draw).toBeVisible()
  return { plot, draw }
}

/** Turns drawing on and presses Draw. */
async function startDrawing(page: Page): Promise<Locator> {
  const { plot, draw } = await allowDrawing(page)
  await draw.click()
  await expect(draw).toHaveAttribute('aria-pressed', 'true')
  return plot
}

/** Puts the button down in `plot` and moves `moves` times across it, without letting go. */
async function press(page: Page, plot: Locator, moves: number): Promise<void> {
  const from = await pointIn(plot, 0.3, 0.3)
  const to = await pointIn(plot, 0.7, 0.6)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: moves })
}

/** Edit > Undo, then checks that no undo step is left. */
async function undoTheOnlyStep(page: Page): Promise<void> {
  await menu(page, 'Edit', /^Undo/)
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(bar.getByRole('menuitem', { name: /^Undo/ })).toBeDisabled()
  await page.keyboard.press('Escape')
}

/** The samples of the file as saved. */
const saved = async (page: Page) => parseWav(await saveAs(page, 'draw.wav')).samples

test('Draw is disabled for a mono file', async ({ page }) => {
  await open(page, 1, noise(64, RATE))
  const { draw } = await allowDrawing(page)
  await expect(draw).toBeDisabled()
})

test('a drag that leaves the plot and comes back is one stroke', async ({ page }) => {
  const source = noise(64, 2 * RATE)
  await open(page, 2, source)
  const plot = await startDrawing(page)

  await press(page, plot, 16)
  const outside = await pointIn(plot, -0.2, 0.5)
  await page.mouse.move(outside.x, outside.y)
  const back = await pointIn(plot, 0.5, 0.5)
  await page.mouse.move(back.x, back.y)
  const on = await pointIn(plot, 0.3, 0.6)
  await page.mouse.move(on.x, on.y, { steps: 23 })
  await page.mouse.up()

  // 16 frames before leaving, one on coming back and 23 after: 40 in all, and none while outside.
  await expect(page.locator('#sel-len')).toHaveValue('0:00.005')
  await undoTheOnlyStep(page)
  expect(firstDifference(await saved(page), source)).toBe(-1)
})

test('a stroke stops at the last sample, and one undo restores it', async ({ page }) => {
  const source = noise(64, 2 * 16)
  await open(page, 2, source)
  const plot = await startDrawing(page)

  await press(page, plot, 25)
  await page.mouse.up()

  await expect(page.locator('#sel-len')).toHaveValue('0:00.002')
  const drawn = await saved(page)
  expect(drawn).toHaveLength(source.length)
  expect(drawn.slice(-2)).not.toEqual(source.slice(-2))

  await undoTheOnlyStep(page)
  expect(firstDifference(await saved(page), source)).toBe(-1)
})

test('selects the written samples, starting at the cursor', async ({ page }) => {
  const source = noise(64, 2 * RATE)
  await open(page, 2, source)
  // Sel begin with nothing selected moves the cursor.
  await page.locator('#sel-begin').fill('0:00.500')
  await page.locator('#sel-begin').press('Enter')
  await expect(page.locator('#sel-begin')).toHaveValue('0:00.500')
  const plot = await startDrawing(page)

  await press(page, plot, 40)
  await page.mouse.up()

  await expect(page.locator('#sel-begin')).toHaveValue('0:00.500')
  await expect(page.locator('#sel-end')).toHaveValue('0:00.505')
  const drawn = await saved(page)
  // Frames 4000 to 4040 of two channels are samples 8000 to 8080.
  expect(firstDifference(drawn.slice(0, 8000), source.slice(0, 8000))).toBe(-1)
  expect(drawn.slice(8000, 8002)).not.toEqual(source.slice(8000, 8002))
  expect(firstDifference(drawn.slice(8080), source.slice(8080))).toBe(-1)
})

test('a touch drag on the phase plot does not scroll or zoom the page', async ({ page }) => {
  await open(page, 2, noise(64, 2 * RATE))
  const { plot } = await allowDrawing(page)
  await expect(plot).toHaveCSS('touch-action', 'none')
})
