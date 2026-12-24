import { FA_ID } from '../../src/presentation/analysis/frequency-analysis-layout.ts'
import { buildWav, expect, firstVisit, menu, noise, openWav, painted, pixels, test } from './fixtures.ts'

for (const channels of [1, 2]) {
  const kind = channels === 1 ? 'mono' : 'stereo'

  test(`draws the same graph after Advanced hides its controls (${kind})`, async ({ page }) => {
    await firstVisit(page)
    await openWav(page, 'noise.wav', buildWav(44100, channels, noise(64, channels * 44100)))
    await expect(page.locator('#len')).toHaveText('0:01.000')
    await menu(page, 'Analyze', /^Show Frequency Analysis/)
    const dialog = page.getByRole('dialog', { name: 'Frequency Analysis', exact: true })
    // The graph is hidden from the accessibility tree, and the rulers are canvases too, so pick it by control id.
    const graph = dialog.locator(`canvas[data-id="${FA_ID.graph}"]`)
    const advanced = dialog.getByRole('button', { name: 'Advanced', exact: true })
    await expect.poll(() => painted(graph)).toBe(true)
    const before = await pixels(graph)
    const pressed = await advanced.getAttribute('aria-pressed')

    await advanced.click()
    await expect(advanced).toHaveAttribute('aria-pressed', String(pressed !== 'true'))
    await expect.poll(() => pixels(graph)).not.toBe(before)

    await advanced.click()
    await expect(advanced).toHaveAttribute('aria-pressed', pressed!)
    await expect.poll(() => pixels(graph)).toBe(before)
  })
}
