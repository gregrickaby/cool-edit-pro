// What the browser tests share: the page guard, the stand-in file pickers, the app's steps, and a WAV builder and
// parser that don't use the app's codec, since that is what the tests check.
import { test as base, expect, type Locator, type Page } from '@playwright/test'

export { expect }

/**
 * Stands in the file pickers on `page`, and collects its uncaught errors and Content Security Policy violations in
 * `problems`, from the first load on. Returns the check to run at the end.
 */
export async function guardPage(page: Page, problems: string[] = []): Promise<() => Promise<void>> {
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  // A binding and an init script both survive a reload.
  await page.exposeBinding('reportViolation', (_source, text: string) => void problems.push(text))
  await page.addInitScript(() => {
    const report = (window as unknown as { reportViolation: (text: string) => void }).reportViolation
    document.addEventListener('securitypolicyviolation', (e) =>
      report(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI}`),
    )
  })
  await page.addInitScript(stubPickers)
  return async () => {
    // Violation events are queued tasks, so let the queued ones run before reading the list.
    // A test may have closed the page itself.
    if (!page.isClosed()) await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
    expect(problems).toEqual([])
  }
}

/** Fails a test on any uncaught page error or Content Security Policy violation, from the first load on. */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page }, use) => {
      const check = await guardPage(page)
      await use()
      await check()
    },
    { auto: true },
  ],
})

/** `test` that also fails on any console error. */
export const consoleTest = test.extend<{ consoleErrors: void }>({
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

/**
 * Playwright can't drive the native file pickers. These return real handles in the origin's private file system, so
 * the app's own read, encode and write run as usual. Open picks the file `openWav` put there.
 */
function stubPickers() {
  Object.assign(window, {
    showOpenFilePicker: async () => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('open')
      return [await dir.getFileHandle(sessionStorage.getItem('pick') ?? '')]
    },
    showSaveFilePicker: async (options: { suggestedName: string }) => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('saved', { create: true })
      return dir.getFileHandle(options.suggestedName, { create: true })
    },
  })
}

/** Loads the app and waits for startup to finish. */
export async function ready(page: Page): Promise<void> {
  await expect(page.locator('html')).not.toHaveClass(/booting/)
}

/** A first visit: loads the app and checks that storage starts empty. */
export async function firstVisit(page: Page): Promise<void> {
  await page.goto('/')
  await ready(page)
  await expect(page.locator('#files')).toHaveText('No files yet.')
  await expect(page.locator('#len')).toHaveText('0:00.000')
}

/** The pixels of `canvas`, to compare one drawing with another. */
export const pixels = (canvas: Locator) => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL())

/** Whether any pixel of `canvas` has been painted. A cleared canvas is transparent all over. */
export const painted = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height)
    return data.some((value, i) => i % 4 === 3 && value > 0)
  })

/** Picks `item` from the menu bar's `name` menu. */
export async function menu(page: Page, name: string, item: RegExp): Promise<void> {
  const bar = page.locator('#menubar')
  await bar.getByRole('button', { name, exact: true }).click()
  await bar.getByRole('menuitem', { name: item }).click()
}

/** The point the given fractions of the way across and down `target`, in page pixels. */
export async function pointIn(target: Locator, across: number, down: number) {
  const box = (await target.boundingBox())!
  return { x: box.x + box.width * across, y: box.y + box.height * down }
}

/** Analyze > Show Phase Analysis, then waits for the plot. An open window is focused instead. */
export async function openPhaseAnalysis(page: Page): Promise<{ dialog: Locator; plot: Locator }> {
  await menu(page, 'Analyze', /^Show Phase Analysis/)
  const dialog = page.getByRole('dialog', { name: 'Phase Analysis', exact: true })
  // The plot is hidden from assistive technology, so it has no role to find it by.
  const plot = dialog.locator('.dlg-ctl canvas')
  await expect.poll(() => painted(plot)).toBe(true)
  return { dialog, plot }
}

/** Picks Allow Drawing from the right-click menu of `plot`. */
export async function pickAllowDrawing(page: Page, plot: Locator): Promise<void> {
  await plot.click({ button: 'right' })
  // A checked item's name starts with its check mark.
  await page.getByRole('menuitemcheckbox', { name: /Allow Drawing$/ }).click()
}

/** Opens Phase Analysis and turns Allow Drawing on through its confirm, which shows the Draw button. */
export async function allowDrawing(page: Page): Promise<{ plot: Locator; draw: Locator }> {
  const { dialog, plot } = await openPhaseAnalysis(page)
  await pickAllowDrawing(page, plot)
  const confirm = page.getByRole('dialog', { name: 'Power User feature', exact: true })
  await confirm.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(confirm).toBeHidden()
  const draw = dialog.getByRole('button', { name: 'Draw', exact: true })
  await expect(draw).toBeVisible()
  return { plot, draw }
}

/** File > Open on a WAV holding `bytes`. */
export async function openWav(page: Page, name: string, bytes: Uint8Array): Promise<void> {
  await page.evaluate(
    async (input) => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('open', { create: true })
      const writable = await (await dir.getFileHandle(input.name, { create: true })).createWritable()
      await writable.write(new Uint8Array(input.bytes))
      await writable.close()
      sessionStorage.setItem('pick', input.name)
    },
    { name, bytes: [...bytes] },
  )
  await menu(page, 'File', /^Open\.\.\./)
}

/** File > Save As, then the bytes the app wrote to `name`. */
export async function saveAs(page: Page, name: string): Promise<Uint8Array> {
  // An earlier save of the same name leaves the same message, so clear it to wait for this save's own.
  await page.locator('#status').evaluate((el) => (el.textContent = ''))
  await menu(page, 'File', /^Save As/)
  await expect(page.locator('#status')).toHaveText(`Saved “${name}” to disk.`)
  const written = await page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory()
    const saved = await (await (await root.getDirectoryHandle('saved')).getFileHandle(file)).getFile()
    return [...new Uint8Array(await saved.arrayBuffer())]
  }, name)
  return new Uint8Array(written)
}

/** From now on a file written to disk stays unclosed until `window.releaseClose` is called. */
export function holdClose() {
  const flags = window as unknown as { heldCloses: number; releaseClose: () => void }
  flags.heldCloses = 0
  const released = new Promise<void>((resolve) => (flags.releaseClose = resolve))
  const close = FileSystemWritableFileStream.prototype.close
  FileSystemWritableFileStream.prototype.close = async function (this: FileSystemWritableFileStream) {
    flags.heldCloses++
    await released
    return close.call(this)
  }
}

/** Waits until a held file has reached its close. */
export const closeStarted = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { heldCloses: number }).heldCloses > 0)

/** Lets the held files close. */
export const releaseClose = (page: Page) =>
  page.evaluate(() => (window as unknown as { releaseClose: () => void }).releaseClose())

/** Types a selection into the Sel fields, as "m:ss.mmm" times. */
export async function select(page: Page, begin: string, end: string): Promise<void> {
  for (const [id, time] of [
    ['#sel-begin', begin],
    ['#sel-end', end],
  ]) {
    await page.locator(id).fill(time)
    await page.locator(id).press('Enter')
  }
  await expect(page.locator('#sel-begin')).toHaveValue(begin)
  await expect(page.locator('#sel-end')).toHaveValue(end)
}

/** Seconds from an "m:ss.mmm" time. */
export function seconds(time: string): number {
  const [minutes, rest] = time.split(':')
  return Number(minutes) * 60 + Number(rest)
}

export interface Wav {
  formatTag: number
  channels: number
  sampleRate: number
  bits: number
  dataBytes: number
  /** Interleaved 16-bit samples. */
  samples: number[]
}

/** A 16-bit PCM WAV of interleaved `samples`. */
export function buildWav(sampleRate: number, channels: number, samples: readonly number[]): Uint8Array {
  const dataBytes = samples.length * 2
  const b = Buffer.alloc(44 + dataBytes)
  b.write('RIFF', 0, 'ascii')
  b.writeUInt32LE(36 + dataBytes, 4)
  b.write('WAVEfmt ', 8, 'ascii')
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(channels, 22)
  b.writeUInt32LE(sampleRate, 24)
  b.writeUInt32LE(sampleRate * channels * 2, 28)
  b.writeUInt16LE(channels * 2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36, 'ascii')
  b.writeUInt32LE(dataBytes, 40)
  samples.forEach((s, i) => b.writeInt16LE(s, 44 + i * 2))
  return new Uint8Array(b)
}

/** Reads a 16-bit WAV's format and samples. */
export function parseWav(bytes: Uint8Array): Wav {
  const b = Buffer.from(bytes)
  expect(b.toString('ascii', 0, 4)).toBe('RIFF')
  expect(b.toString('ascii', 8, 12)).toBe('WAVE')
  const chunks = new Map<string, Buffer>()
  for (let at = 12; at + 8 <= b.length;) {
    const size = b.readUInt32LE(at + 4)
    chunks.set(b.toString('ascii', at, at + 4), b.subarray(at + 8, at + 8 + size))
    at += 8 + size + (size % 2)
  }
  const fmt = chunks.get('fmt ')!
  const data = chunks.get('data')!
  return {
    formatTag: fmt.readUInt16LE(0),
    channels: fmt.readUInt16LE(2),
    sampleRate: fmt.readUInt32LE(4),
    bits: fmt.readUInt16LE(14),
    dataBytes: data.length,
    samples: Array.from({ length: data.length / 2 }, (_, i) => data.readInt16LE(i * 2)),
  }
}

/**
 * The first index where two sample lists differ, or -1 when they are identical. A deep-equality diff of this many
 * samples takes minutes to print.
 */
export function firstDifference(actual: readonly number[], expected: readonly number[]): number {
  const length = Math.max(actual.length, expected.length)
  for (let i = 0; i < length; i++) if (actual[i] !== expected[i]) return i
  return -1
}

/** `count` pseudo-random 16-bit samples that don't repeat within a test file, the same for the same seed. */
export function noise(seed: number, count: number): number[] {
  let x = seed
  return Array.from({ length: count }, () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return (x >>> 16) - 32768
  })
}
