// The edges of drawing on the phase plot with a real mouse: a mono file, leaving the plot mid-stroke, the end of
// the file, the selection a stroke leaves, and touch.
import type { Locator, Page } from '@playwright/test'
import {
  allowDrawing,
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  menu,
  noise,
  openWav,
  parseWav,
  pointIn,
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

/** A touch point, in page pixels. */
interface Finger {
  id: number
  x: number
  y: number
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
  // One jump out, so no move on the way counts, then several moves that stay outside.
  const outside = await pointIn(plot, -0.2, 0.5)
  await page.mouse.move(outside.x, outside.y)
  const further = await pointIn(plot, -0.2, 0.8)
  await page.mouse.move(further.x, further.y, { steps: 8 })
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

test('starts at a time still being typed in Sel begin', async ({ page }) => {
  const source = noise(64, 2 * RATE)
  await open(page, 2, source)
  const plot = await startDrawing(page)
  // No Enter: the field still has the focus when the press lands on the plot.
  await page.locator('#sel-begin').fill('0:00.500')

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

test('the undo key works after a stroke that took the focus from a Sel field', async ({ page }) => {
  const source = noise(64, 2 * RATE)
  await open(page, 2, source)
  const plot = await startDrawing(page)
  await page.locator('#sel-begin').fill('0:00.500')

  await press(page, plot, 40)
  await page.mouse.up()
  await expect(page.locator('#sel-end')).toHaveValue('0:00.505')
  await page.keyboard.press('ControlOrMeta+Z')

  expect(firstDifference(await saved(page), source)).toBe(-1)
})

test('the phase plot leaves touch gestures to the app', async ({ page }) => {
  await open(page, 2, noise(64, 2 * RATE))
  const { plot } = await allowDrawing(page)
  await expect(plot).toHaveCSS('touch-action', 'none')
})

test('a press on the plot closes the right-click menu', async ({ page }) => {
  await open(page, 2, noise(64, 2 * RATE))
  const plot = await startDrawing(page)
  const corner = await pointIn(plot, 0.1, 0.1)
  await page.mouse.click(corner.x, corner.y, { button: 'right' })
  const item = page.getByRole('menuitemcheckbox', { name: /Allow Drawing$/ })
  await expect(item).toBeVisible()

  const away = await pointIn(plot, 0.9, 0.9)
  await page.mouse.move(away.x, away.y)
  await page.mouse.down()
  await expect(item).toBeHidden()
  await page.mouse.up()
})

test('a press on the plot closes an open menu bar menu', async ({ page }) => {
  await open(page, 2, noise(64, 2 * RATE))
  const plot = await startDrawing(page)
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name: 'Edit', exact: true }).click()
  const item = bar.getByRole('menuitem', { name: /^Undo/ })
  await expect(item).toBeVisible()

  const away = await pointIn(plot, 0.9, 0.9)
  await page.mouse.move(away.x, away.y)
  await page.mouse.down()
  await expect(item).toBeHidden()
  await page.mouse.up()
})

test('a second finger neither writes into a stroke nor ends it', async ({ page }) => {
  const source = noise(64, 2 * RATE)
  await open(page, 2, source)
  const plot = await startDrawing(page)
  const cdp = await page.context().newCDPSession(page)
  // A start or move lists the fingers down. An end lists the fingers lifting, and none lifts them all.
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: Finger[]) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  }
  const finger = async (id: number, across: number, down: number): Promise<Finger> => ({
    id,
    ...(await pointIn(plot, across, down)),
  })

  let first = await finger(1, 0.1, 0.2)
  await touch('touchStart', first)
  for (let i = 1; i <= 8; i++) await touch('touchMove', (first = await finger(1, 0.1 + i * 0.05, 0.2)))
  let second = await finger(2, 0.1, 0.8)
  await touch('touchStart', first, second)
  for (let i = 1; i <= 8; i++) await touch('touchMove', first, (second = await finger(2, 0.1 + i * 0.05, 0.8)))
  await touch('touchEnd', second)
  for (let i = 1; i <= 24; i++) await touch('touchMove', await finger(1, 0.5 + i * 0.015, 0.2))
  await touch('touchEnd')

  // 8 frames before the second finger and 24 after it: 32 in all.
  await expect(page.locator('#sel-len')).toHaveValue('0:00.004')
  await undoTheOnlyStep(page)
  expect(firstDifference(await saved(page), source)).toBe(-1)
})

test('closing the window ends a stroke', async ({ page }) => {
  const source = noise(64, 2 * RATE)
  await open(page, 2, source)
  const plot = await startDrawing(page)

  await press(page, plot, 16)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Phase Analysis', exact: true })).toBeHidden()
  await page.mouse.up()

  await expect(page.locator('#sel-len')).toHaveValue('0:00.002')
  await undoTheOnlyStep(page)
  expect(firstDifference(await saved(page), source)).toBe(-1)
})
