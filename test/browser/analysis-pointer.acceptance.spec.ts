// The mouse has to reach the plots in the analysis windows. These move the real mouse, with nothing forced or
// dispatched, so anything that keeps the pointer off a plot fails them.
import type { Locator, Page } from '@playwright/test'
import { FA_ID } from '../../src/presentation/analysis/frequency-analysis-layout.ts'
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

/** One second of stereo noise, interleaved. */
const source = noise(64, 2 * 44100)

/** Opens one second of stereo noise. */
async function openStereo(page: Page): Promise<void> {
  await firstVisit(page)
  await openWav(page, 'stereo.wav', buildWav(44100, 2, source))
  await expect(page.locator('#len')).toHaveText('0:01.000')
}

/** The point the given fractions of the way across and down `target`, in page pixels. */
async function pointIn(target: Locator, across: number, down: number) {
  const box = (await target.boundingBox())!
  return { x: box.x + box.width * across, y: box.y + box.height * down }
}

/** Opens a stereo file and Phase Analysis, then turns Allow Drawing on through the plot's right-click menu. */
async function allowDrawing(page: Page) {
  await openStereo(page)
  await menu(page, 'Analyze', /^Show Phase Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Phase Analysis', exact: true })
  // The plot is hidden from assistive technology, so it has no role to find it by.
  const plot = dialog.locator('.dlg-ctl canvas')
  await expect.poll(() => painted(plot)).toBe(true)

  // A click at the plot's place, whichever element takes it, so this works whether or not the plot does.
  const centre = await pointIn(plot, 0.5, 0.5)
  await page.mouse.click(centre.x, centre.y, { button: 'right' })
  // A checked item's name starts with its check mark.
  await page.getByRole('menuitemcheckbox', { name: /Allow Drawing$/ }).click()
  const confirm = page.getByRole('dialog', { name: 'Power User feature', exact: true })
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(confirm).toBeHidden()
  const draw = dialog.getByRole('button', { name: 'Draw', exact: true })
  await expect(draw).toBeEnabled()
  return { plot, draw }
}

/** Presses Draw and waits for it to stay down. */
async function pressDraw(draw: Locator): Promise<void> {
  await draw.click()
  await expect(draw).toHaveAttribute('aria-pressed', 'true')
}

/** Drags the mouse across `plot` with the left button down. */
async function dragAcross(page: Page, plot: Locator): Promise<void> {
  const from = await pointIn(plot, 0.3, 0.3)
  const to = await pointIn(plot, 0.7, 0.6)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 20 })
  await page.mouse.up()
}

/** Opens the Edit menu, checks whether Undo can be picked, and closes the menu again. */
async function expectUndo(page: Page, enabled: boolean): Promise<void> {
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name: 'Edit', exact: true }).click()
  const undo = bar.getByRole('menuitem', { name: /^Undo/ })
  await expect(undo).toBeEnabled({ enabled })
  await page.keyboard.press('Escape')
  await expect(undo).toBeHidden()
}

/** Saves the file and returns the first sample that differs from the one opened, or -1 when none does. */
async function savedDifference(page: Page): Promise<number> {
  return firstDifference(parseWav(await saveAs(page, 'stereo.wav')).samples, source)
}

test('a drag across the phase plot with Draw pressed changes the file in one undo step', async ({ page }) => {
  const { plot, draw } = await allowDrawing(page)
  await pressDraw(draw)
  await expectUndo(page, false)

  await dragAcross(page, plot)
  await expectUndo(page, true)
  expect(await savedDifference(page)).not.toBe(-1)

  await menu(page, 'Edit', /^Undo/)
  await expectUndo(page, false)
})

test('undo after drawing on the phase plot restores the samples', async ({ page }) => {
  const { plot, draw } = await allowDrawing(page)
  await pressDraw(draw)

  await dragAcross(page, plot)
  await expectUndo(page, true)

  await menu(page, 'Edit', /^Undo/)
  expect(await savedDifference(page)).toBe(-1)
})

test('a drag across the phase plot without Draw pressed leaves the file alone', async ({ page }) => {
  const { plot, draw } = await allowDrawing(page)
  await expect(draw).not.toHaveAttribute('aria-pressed', 'true')

  await dragAcross(page, plot)
  await expectUndo(page, false)
  expect(await savedDifference(page)).toBe(-1)
})

test('the mouse over the frequency graph shows a readout, and leaving empties it', async ({ page }) => {
  await openStereo(page)
  await menu(page, 'Analyze', /^Show Frequency Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Frequency Analysis', exact: true })
  // The graph and the readout have no role or name, so pick them by control id.
  const graph = dialog.locator(`canvas[data-id="${FA_ID.graph}"]`)
  const readout = dialog.locator(`[data-id="${FA_ID.hover}"]`)
  await expect.poll(() => painted(graph)).toBe(true)
  await expect(readout).toHaveText('')

  const over = await pointIn(graph, 0.5, 0.5)
  await page.mouse.move(over.x, over.y)
  await expect(readout).toHaveText(/\d Hz/)

  // The page's top left corner, well clear of the window.
  await page.mouse.move(0, 0)
  await expect(readout).toHaveText('')
})
