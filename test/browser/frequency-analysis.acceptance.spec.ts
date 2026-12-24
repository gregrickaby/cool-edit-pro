import type { Locator, Page } from '@playwright/test'
import { FA_ID } from '../../src/presentation/analysis/frequency-analysis-layout.ts'
import { buildWav, consoleTest, expect, firstVisit, menu, noise, openWav, test } from './fixtures.ts'

/** Whether any pixel of `canvas` has been painted. A cleared canvas is transparent all over. */
const painted = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height)
    return data.some((value, i) => i % 4 === 3 && value > 0)
  })

/** Opens one second of noise, then the Frequency Analysis window, and waits for its graph. */
async function openAnalysis(page: Page, channels: number) {
  await firstVisit(page)
  await openWav(page, 'noise.wav', buildWav(44100, channels, noise(64, channels * 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')
  await menu(page, 'Analyze', /^Show Frequency Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Frequency Analysis', exact: true })
  // The graph is hidden from the accessibility tree, and the rulers are canvases too, so pick it by control id.
  const graph = dialog.locator(`canvas[data-id="${FA_ID.graph}"]`)
  await expect.poll(() => painted(graph)).toBe(true)
  return { graph, advanced: dialog.getByRole('button', { name: 'Advanced', exact: true }) }
}

/** Clicks Advanced and waits until the button has flipped and the graph has a new height. */
async function toggleAdvanced(graph: Locator, advanced: Locator) {
  const pressed = await advanced.getAttribute('aria-pressed')
  const height = await graph.getAttribute('height')
  await advanced.click()
  await expect(advanced).toHaveAttribute('aria-pressed', String(pressed !== 'true'))
  await expect(graph).not.toHaveAttribute('height', height!)
}

for (const channels of [1, 2]) {
  const kind = channels === 1 ? 'mono' : 'stereo'

  test(`keeps the graph visible after Advanced shows its controls (${kind})`, async ({ page }) => {
    const { graph, advanced } = await openAnalysis(page, channels)
    await toggleAdvanced(graph, advanced)
    await expect.poll(() => painted(graph)).toBe(true)
  })

  test(`keeps the graph visible after Advanced hides its controls (${kind})`, async ({ page }) => {
    const { graph, advanced } = await openAnalysis(page, channels)
    const height = await graph.getAttribute('height')
    await toggleAdvanced(graph, advanced)
    await toggleAdvanced(graph, advanced)
    await expect(graph).toHaveAttribute('height', height!)
    await expect.poll(() => painted(graph)).toBe(true)
  })

  consoleTest(`opens without a console error (${kind})`, async ({ page }) => {
    await openAnalysis(page, channels)
  })
}
