import { rm } from 'node:fs/promises'
import { chromium, type Page } from '@playwright/test'
import {
  buildWav,
  expect,
  firstDifference,
  firstVisit,
  menu,
  noise,
  openWav,
  parseWav,
  ready,
  saveAs,
  select,
  test,
} from './fixtures.ts'

/** Collects the page's console errors and uncaught errors. */
function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

/** The first record of one of the app's IndexedDB stores, read in the page. Audio comes back as its length and picks. */
async function stored<T = unknown>(page: Page, database: string, store: string, picks: number[] = []): Promise<T> {
  return (await page.evaluate(
    async (input) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(input.database)
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const values = await new Promise<unknown[]>((resolve, reject) => {
        const all = db.transaction(input.store).objectStore(input.store).getAll()
        all.onsuccess = () => resolve(all.result)
        all.onerror = () => reject(all.error)
      })
      db.close()
      if (input.store !== 'samples') return values[0]
      // A long file's samples are in chunks instead of one record, and `getAll` returns them in order.
      const parts = (values as Float32Array[][]).map(([channel]) => channel)
      const picked = input.picks.map((pick) => {
        let at = pick
        for (const part of parts) {
          if (at < part.length) return part[at]
          at -= part.length
        }
      })
      return { frames: parts.reduce((frames, part) => frames + part.length, 0), picked }
    },
    { database, store, picks },
  )) as T
}

interface Samples {
  frames: number
  picked: number[]
}

const FILES = 'cool-edit-pro-files'

test('keeps a converted sample rate and an edit across a reload', async ({ page }) => {
  const errors = watchErrors(page)
  await firstVisit(page)
  await openWav(page, 'convert.wav', buildWav(44100, 1, noise(5, 44100)))
  const len = page.locator('#len')
  await expect(len).toHaveText('0:01.000')
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('0:00.700')

  await menu(page, 'Edit', /^Convert Sample Type/)
  const dialog = page.getByRole('dialog', { name: 'Convert Sample Type' })
  await dialog.locator('input[data-id="321"]').fill('22050')
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  const format = page.locator('#st-format')
  await expect(format).toHaveText('22050 · 16-bit · Mono')
  // 0.7 s at the new rate.
  const frames = 15435
  await expect
    .poll(() => stored(page, FILES, 'meta'))
    .toMatchObject({ format: { sampleRate: 22050, bits: 16, channels: 1 }, seconds: frames / 22050 })
  const before = parseWav(await saveAs(page, 'convert.wav'))
  expect(before).toMatchObject({ sampleRate: 22050, dataBytes: frames * 2 })

  await page.reload()
  await ready(page)
  await expect(format).toHaveText('22050 · 16-bit · Mono')
  await expect(len).toHaveText('0:00.700')
  const picks = [0, 1, 5000, frames - 1]
  const samples = await stored<Samples>(page, FILES, 'samples', picks)
  expect(samples.frames).toBe(frames)
  const after = parseWav(await saveAs(page, 'convert.wav'))
  expect(after.sampleRate).toBe(22050)
  expect(firstDifference(after.samples, before.samples)).toBe(-1)
  // One 16-bit step: the export rounds the stored float samples.
  for (const [k, i] of picks.entries()) {
    expect(Math.abs(samples.picked[k] * 32768 - after.samples[i])).toBeLessThanOrEqual(1)
  }
  expect(errors).toEqual([])
})

/**
 * While `window.holdPuts` is on, a put keeps its transaction open by asking for a record again and again, so the save
 * it belongs to is still running. `window.heldPuts` counts the puts held.
 */
function patchPut() {
  const flags = window as unknown as { holdPuts: boolean; heldPuts: number }
  flags.holdPuts = false
  flags.heldPuts = 0
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key)
    if (flags.holdPuts) {
      flags.heldPuts++
      const spin = () => {
        if (flags.holdPuts) this.get(0).onsuccess = spin
      }
      spin()
    }
    return request
  }
}

const hold = (page: Page, on: boolean) => page.evaluate((value) => void Object.assign(window, { holdPuts: value }), on)

/** Waits until a save has reached storage and is being held there. */
const saveStarted = (page: Page) => page.waitForFunction(() => (window as unknown as { heldPuts: number }).heldPuts > 0)

/** Closing the tab now must ask first. Stays on the page. */
async function expectCloseWarning(page: Page) {
  // A click is the user gesture the browser needs before it shows the warning.
  await page.locator('#status').click()
  const shown = page.waitForEvent('dialog', { timeout: 5000 })
  await page.close({ runBeforeUnload: true })
  const dialog = await shown
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
}

/** Closing the tab now must close it without asking. */
async function expectClose(page: Page) {
  const outcome = Promise.race([
    page.waitForEvent('close').then(() => 'closed'),
    page.waitForEvent('dialog').then((d) => d.type()),
  ])
  await page.close({ runBeforeUnload: true })
  expect(await outcome).toBe('closed')
}

test('warns before closing the tab while an edit is being saved', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)
  await openWav(page, 'held.wav', buildWav(44100, 1, noise(6, 44100)))
  await expect(page.locator('#len')).toHaveText('0:01.000')

  await hold(page, true)
  await select(page, '0:00.200', '0:00.500')
  await page.keyboard.press('Delete')
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  // Drawn from the stored file once the save has finished.
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^0:00\.700 /)
  await expectClose(page)
  expect(errors).toEqual([])
})

test('warns before closing the tab while a session change is being saved', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)
  await menu(page, 'View', /^Multitrack View/)
  const name = page.getByRole('textbox', { name: 'Track 1 name', exact: true })
  await expect(name).toBeVisible()

  await hold(page, true)
  await name.fill('Drums')
  await name.press('Enter')
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  await expect
    .poll(() => stored(page, 'cool-edit-pro-sessions', 'sessions'))
    .toMatchObject({ session: { tracks: expect.arrayContaining([expect.objectContaining({ name: 'Drums' })]) } })
  await expectClose(page)
  expect(errors).toEqual([])
})

/** The names in the Files tab, which lists a new file once storage has it. */
const fileRows = (page: Page) => page.locator('#files .file .name')

test('warns before closing the tab while a new file is being created', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)

  await hold(page, true)
  await menu(page, 'File', /^New/)
  await page.getByRole('dialog', { name: 'New Waveform' }).getByRole('button', { name: 'OK', exact: true }).click()
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  await expect(fileRows(page)).toHaveText(['Untitled 1'])
  await expectClose(page)
  expect(errors).toEqual([])
})

test('warns before closing the tab while an opened file is being imported', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)

  await hold(page, true)
  await openWav(page, 'import.wav', buildWav(44100, 1, noise(7, 44100)))
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  await expect(page.locator('#status')).toHaveText('Opened “import”.')
  await expectClose(page)
  expect(errors).toEqual([])
})

/** Opens a file, puts it on a track and leaves the Multitrack View showing, with that session stored. */
async function sessionWithBlock(page: Page) {
  await openWav(page, 'block.wav', buildWav(44100, 1, noise(8, 44100)))
  await expect(page.locator('#status')).toHaveText('Opened “block”.')
  await menu(page, 'Edit', /^Insert in Multitrack/)
  const view = page.getByRole('textbox', { name: 'Track 1 name', exact: true })
  await expect(view).toBeVisible()
  // The session with its block is stored first, so only the mixdown is left to write.
  await expect
    .poll(() => stored(page, 'cool-edit-pro-sessions', 'sessions'))
    .toMatchObject({
      session: { tracks: expect.arrayContaining([expect.objectContaining({ blocks: [expect.anything()] })]) },
    })
}

test('warns before closing the tab while a mixdown file is being created', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(patchPut)
  await firstVisit(page)
  await sessionWithBlock(page)

  await hold(page, true)
  // The Multitrack View has its own menu bar.
  const bar = page.locator('#menubar-mt')
  await bar.getByRole('button', { name: 'Edit', exact: true }).click()
  await bar.getByRole('menuitem', { name: /^Mix Down to File/ }).click()
  await bar.getByRole('menuitem', { name: 'All Waves', exact: true }).first().click()
  await saveStarted(page)
  await expectCloseWarning(page)

  await hold(page, false)
  await expect(fileRows(page)).toHaveCount(2)
  await expectClose(page)
  expect(errors).toEqual([])
})

/** From now on a file written to disk stays unclosed until `window.releaseClose` is called. */
function holdClose() {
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

test('warns before closing the tab while Save As is writing to disk', async ({ page }) => {
  const errors = watchErrors(page)
  await firstVisit(page)
  await openWav(page, 'disk.wav', buildWav(44100, 1, noise(9, 44100)))
  await expect(page.locator('#status')).toHaveText('Opened “disk”.')

  // Only now, since `openWav` writes its file through the same API.
  await page.evaluate(holdClose)
  await menu(page, 'File', /^Save As/)
  await closeStarted(page)
  await expectCloseWarning(page)

  await releaseClose(page)
  await expect(page.locator('#status')).toHaveText('Saved “disk.wav” to disk.')
  await expectClose(page)
  expect(errors).toEqual([])
})

/** Every folder pick gets one real folder in the private file system, which `guardPage`'s pickers don't include. */
function stubFolderPicker() {
  Object.assign(window, {
    showDirectoryPicker: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle('out', { create: true })
    },
  })
}

const closeStarted = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { heldCloses: number }).heldCloses > 0)

const releaseClose = (page: Page) =>
  page.evaluate(() => (window as unknown as { releaseClose: () => void }).releaseClose())

test('warns before closing the tab while Save Session As is writing to disk', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(stubFolderPicker)
  await firstVisit(page)
  await sessionWithBlock(page)

  await page.evaluate(holdClose)
  page.once('dialog', (prompt) => void prompt.accept('Mix'))
  const bar = page.locator('#menubar-mt')
  await bar.getByRole('button', { name: 'File', exact: true }).click()
  await bar.getByRole('menuitem', { name: /^Save Session As/ }).click()
  await closeStarted(page)
  await expectCloseWarning(page)

  await releaseClose(page)
  await expect(page.locator('#status')).toHaveText(/Mix\.ses/)
  // The session's new name is autosaved too.
  await expect
    .poll(() => stored(page, 'cool-edit-pro-sessions', 'sessions'))
    .toMatchObject({ session: { name: 'Mix.ses' } })
  await expectClose(page)
  expect(errors).toEqual([])
})

test('warns before closing the tab while a batch output is being written to a folder', async ({ page }) => {
  const errors = watchErrors(page)
  await page.addInitScript(stubFolderPicker)
  await firstVisit(page)

  await menu(page, 'Options', /^Scripts & Batch Processing/)
  const scripts = page.getByRole('dialog', { name: /Scripts/ })
  // An empty name in the prompt opens a script file: here, one script with no steps.
  page.once('dialog', (prompt) => void prompt.accept(''))
  const scriptFile = page.waitForEvent('filechooser')
  await scripts.locator('button[data-id="3072"]').click()
  await (
    await scriptFile
  ).setFiles({
    name: 'Nothing.scp',
    mimeType: 'text/plain',
    buffer: Buffer.from('Title: Nothing\r\nMode: 2\r\n\r\nEnd:\r\n'),
  })
  await scripts.locator('select[data-id="3065"]').selectOption({ label: 'Nothing' })
  await scripts.locator('button[data-id="3074"]').click()

  const dialog = page.getByRole('dialog', { name: /Batch/ })
  const sources = page.waitForEvent('filechooser')
  await dialog.locator('button[data-id="3088"]').click()
  await (
    await sources
  ).setFiles({
    name: 'in.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from(buildWav(44100, 1, noise(10, 44100))),
  })
  await dialog.locator('button[data-id="2040"]').click()
  await expect(dialog.locator('input[data-id="1020"]')).toHaveValue(/out/)

  await page.evaluate(holdClose)
  await dialog.locator('button[data-id="1"]').click()
  await closeStarted(page)
  await expectCloseWarning(page)

  await releaseClose(page)
  await expect(page.locator('#status')).toHaveText('Batch done: 1 saved, 0 skipped, 0 failed.')
  await expectClose(page)
  expect(errors).toEqual([])
})

test('edits, saves and reopens a few minutes of audio', async ({ page }) => {
  const errors = watchErrors(page)
  await firstVisit(page)
  const rate = 44100
  // Three minutes of 16-bit mono, written in the page: too big to pass in from the test.
  await page.evaluate(async (frames) => {
    const view = new DataView(new ArrayBuffer(44 + frames * 2))
    const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
    text(0, 'RIFF')
    view.setUint32(4, 36 + frames * 2, true)
    text(8, 'WAVEfmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 44100, true)
    view.setUint32(28, 88200, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    text(36, 'data')
    view.setUint32(40, frames * 2, true)
    for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, ((i * 7919) % 65536) - 32768, true)
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('open', { create: true })
    const writable = await (await dir.getFileHandle('long.wav', { create: true })).createWritable()
    await writable.write(view)
    await writable.close()
    sessionStorage.setItem('pick', 'long.wav')
  }, 180 * rate)
  await menu(page, 'File', /^Open\.\.\./)
  const len = page.locator('#len')
  await expect(len).toHaveText('3:00.000')

  await select(page, '1:00.000', '2:00.000')
  await page.keyboard.press('Delete')
  await expect(len).toHaveText('2:00.000')
  await expect(page.locator('#files .file')).toHaveAttribute('title', /^2:00\.000 /)

  await page.reload()
  await ready(page)
  await expect(len).toHaveText('2:00.000')
  // Positions well away from the cut, which Smooth Delete redraws, on both sides of it.
  const picks = [0, 12345, 30 * rate, 90 * rate, 120 * rate - 1]
  const samples = await stored<Samples>(page, FILES, 'samples', picks)
  expect(samples.frames).toBe(120 * rate)
  const source = picks.map((i) => (i < 60 * rate ? i : i + 60 * rate))
  expect(samples.picked).toEqual(source.map((i) => (((i * 7919) % 65536) - 32768) / 32768))
  expect(errors).toEqual([])
})

/** Writes a 16-bit WAV of `frames` of random samples into the private file system, for `showOpenFilePicker`. */
async function writeLongWav(page: Page, frames: number, channels: number) {
  await page.goto('/')
  await ready(page)
  await page.evaluate(
    async ([frameCount, channelCount]) => {
      const count = frameCount * channelCount
      const header = new DataView(new ArrayBuffer(44))
      const text = (at: number, s: string) => [...s].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)))
      text(0, 'RIFF')
      header.setUint32(4, 36 + count * 2, true)
      text(8, 'WAVEfmt ')
      header.setUint32(16, 16, true)
      header.setUint16(20, 1, true)
      header.setUint16(22, channelCount, true)
      header.setUint32(24, 44100, true)
      header.setUint32(28, 44100 * channelCount * 2, true)
      header.setUint16(32, channelCount * 2, true)
      header.setUint16(34, 16, true)
      text(36, 'data')
      header.setUint32(40, count * 2, true)
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('open', { create: true })
      const writable = await (await dir.getFileHandle('long.wav', { create: true })).createWritable()
      await writable.write(header)
      // Random, since Chromium compresses a value. 65536 bytes is the most `getRandomValues` fills in one call.
      const block = new Uint8Array(4 * 1024 * 1024)
      for (let left = count * 2; left > 0; left -= block.length) {
        for (let i = 0; i < block.length; i += 65536) crypto.getRandomValues(block.subarray(i, i + 65536))
        await writable.write(block.subarray(0, left))
      }
      await writable.close()
    },
    [frames, channels],
  )
}

// A freshly started Chromium takes about 500 MB of values in one transaction until it can page them to disk. So this
// test writes its WAV in one launch and opens it right after another. It needs full Chromium (the headless shell takes
// more) and a profile on disk (an off-the-record context caps each value far lower).
const freshStart = test.extend<{ wav: { frames: number; channels: number } }>({
  // 28 minutes of mono is 296 MB as Float32: one copy fits in the transaction, two don't.
  wav: [{ frames: 28 * 60 * 44100, channels: 1 }, { option: true }],
  context: [
    async ({ baseURL, wav }, use, testInfo) => {
      // In the test's output folder, so the next run clears it even when this one couldn't.
      const profile = testInfo.outputPath('profile')
      const launch = () => chromium.launchPersistentContext(profile, { baseURL, channel: 'chromium' })
      try {
        const first = await launch()
        try {
          await writeLongWav(await first.newPage(), wav.frames, wav.channels)
        } finally {
          await first.close()
        }
        const context = await launch()
        try {
          await use(context)
        } finally {
          await context.close()
        }
      } finally {
        // Chromium's helper processes may still be writing.
        await rm(profile, { recursive: true, force: true, maxRetries: 10 })
      }
    },
    // Writing the WAV and starting twice doesn't fit in the test's own time.
    { scope: 'test', timeout: 60_000 },
  ],
})

freshStart('creates and reopens a file of about 300 MB of samples', async ({ page }) => {
  freshStart.setTimeout(60_000)
  const errors = watchErrors(page)
  await firstVisit(page)
  await page.evaluate(() => sessionStorage.setItem('pick', 'long.wav'))
  await menu(page, 'File', /^Open\.\.\./)
  const status = page.locator('#status')
  await expect
    .poll(async () => [await status.innerText(), ...errors].join('\n'), { timeout: 20_000 })
    .toMatch(/Opened|failed/)
  await expect(status).toHaveText('Opened “long”.')

  await page.reload()
  await ready(page)
  await expect(page.locator('#len')).toHaveText('28:00.000', { timeout: 15_000 })
  await expect(page.locator('#st-format')).toHaveText('44100 · 16-bit · Mono')
  expect(errors).toEqual([])
})

/**
 * Compares both copies of the only stored file with `long.wav`, a chunk at a time in the page: the raw copy sample for
 * sample, and the edited one with zeros from frame `from` up to `to`. Returns what differs, or the frames compared.
 */
function compareStored(page: Page, from: number, to: number) {
  return page.evaluate(
    async ([silentFrom, silentTo]) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('cool-edit-pro-files')
        open.onsuccess = () => resolve(open.result)
        open.onerror = () => reject(open.error)
      })
      const read = <T>(store: string, ask: (records: IDBObjectStore) => IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          const request = ask(db.transaction(store).objectStore(store))
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const [meta] = await read('meta', (records) => records.getAll())
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('open')
      const wav = await (await dir.getFileHandle('long.wav')).getFile()
      const compared: Record<string, number> = {}
      for (const store of ['raw', 'samples']) {
        const ref = meta[`${store}Chunks`]
        let at = 0
        for (let index = 0; index < ref.count; index++) {
          const chunk: Float32Array[] = await read(store, (records) => records.get([meta.id, ref.generation, index]))
          const frames = chunk[0].length
          const pcm = new Int16Array(await wav.slice(44 + at * 4, 44 + (at + frames) * 4).arrayBuffer())
          for (let c = 0; c < 2; c++) {
            for (let i = 0; i < frames; i++) {
              const silent = store === 'samples' && at + i >= silentFrom && at + i < silentTo
              if (chunk[c][i] !== (silent ? 0 : pcm[i * 2 + c] / 32768)) return `${store} differs at ${at + i}`
            }
          }
          at += frames
        }
        compared[store] = at
      }
      db.close()
      return compared
    },
    [from, to],
  )
}

// 25 minutes of stereo is 529 MB as Float32: more than one transaction takes just after the browser starts.
freshStart.describe(() => {
  const frames = 25 * 60 * 44100
  freshStart.use({ wav: { frames, channels: 2 } })

  freshStart('saves an edit in 25 minutes of stereo and reopens every sample', async ({ page }) => {
    freshStart.setTimeout(60_000)
    const errors = watchErrors(page)
    await firstVisit(page)
    await page.evaluate(() => sessionStorage.setItem('pick', 'long.wav'))
    await menu(page, 'File', /^Open\.\.\./)
    const status = page.locator('#status')
    await expect
      .poll(async () => [await status.innerText(), ...errors].join('\n'), { timeout: 30_000 })
      .toMatch(/Opened|failed/)
    await expect(status).toHaveText('Opened “long”.')

    await select(page, '10:00.000', '10:01.000')
    await menu(page, 'Effects', /^Silence/)
    // The metadata names the edited samples' chunks once the save has committed.
    await expect
      .poll(() => stored(page, FILES, 'meta'), { timeout: 30_000 })
      .toMatchObject({ samplesChunks: { generation: 1, frames } })

    await page.reload()
    await ready(page)
    await expect(page.locator('#len')).toHaveText('25:00.000', { timeout: 30_000 })
    expect(await compareStored(page, 600 * 44100, 601 * 44100)).toEqual({ raw: frames, samples: frames })
    expect(errors).toEqual([])
  })
})
