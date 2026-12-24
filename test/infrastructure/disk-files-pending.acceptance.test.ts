import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createPendingWrites, type PendingWrites } from '../../src/application/pending-writes.ts'
import type { AudioEncoders } from '../../src/application/ports.ts'
import type { Audio } from '../../src/domain/audio.ts'
import {
  createDiskFiles,
  type DiskFallback,
  type DiskHost,
  type HandleLike,
} from '../../src/infrastructure/disk-files.ts'

const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array([0.5, -0.5])] }

const fallback: DiskFallback = { pick: async () => null, download: () => {}, downloadBytes: () => {} }

const abort = () => Object.assign(new Error('cancelled'), { name: 'AbortError' })

const noop = () => {}

/** Holds whoever calls `wait` until the test calls `release`. `reached` resolves once they are there. */
function gate() {
  let arrive: () => void = noop
  let release: () => void = noop
  const reached = new Promise<void>((r) => (arrive = r))
  const released = new Promise<void>((r) => (release = r))
  return {
    reached,
    release: () => release(),
    wait() {
      arrive()
      return released
    },
  }
}

function handle(name: string, steps: { write?: () => Promise<void>; close?: () => Promise<void> } = {}): HandleLike {
  return {
    name,
    getFile: async () => ({ size: 1, arrayBuffer: async () => new ArrayBuffer(1) }),
    createWritable: async () => ({
      write: async () => steps.write?.(),
      close: async () => steps.close?.(),
      abort: async () => {},
    }),
  }
}

function encoders(encode: () => Promise<void>): AudioEncoders {
  return {
    supported: async () => ['opus'],
    encode: async () => {
      await encode()
      return new Uint8Array([1])
    },
  }
}

test('save as is pending from the pick until the file closes, not while the picker is open', async () => {
  const writes = createPendingWrites()
  const picker = gate()
  const encoding = gate()
  const closing = gate()
  const file = handle('a.opus', { close: () => closing.wait() })
  const host: DiskHost = {
    showSaveFilePicker: async () => {
      await picker.wait()
      return file
    },
  }
  const disk = createDiskFiles(
    host,
    fallback,
    encoders(() => encoding.wait()),
    writes,
  )
  const saved = disk.saveAs('a.opus', audio)
  await picker.reached
  assert.equal(writes.pending, false)
  picker.release()
  await encoding.reached
  assert.equal(writes.pending, true)
  encoding.release()
  await closing.reached
  assert.equal(writes.pending, true)
  closing.release()
  await saved
  assert.equal(writes.pending, false)
})

test('write is pending until the file closes', async () => {
  const writes = createPendingWrites()
  const closing = gate()
  const file = handle('a.wav', { close: () => closing.wait() })
  const disk = createDiskFiles({ showOpenFilePicker: async () => [file] }, fallback, undefined, writes)
  const pick = await disk.pick(100)
  assert.ok(pick?.file)
  const written = disk.write(pick.file, audio)
  await closing.reached
  assert.equal(writes.pending, true)
  closing.release()
  await written
  assert.equal(writes.pending, false)
})

for (const step of ['write', 'close'] as const) {
  test(`a save as whose ${step} fails rejects and leaves nothing pending`, async () => {
    const writes = createPendingWrites()
    const samples: boolean[] = []
    const fail = async () => {
      samples.push(writes.pending)
      throw new Error('disk full')
    }
    const file = handle('a.wav', { [step]: fail })
    const disk = createDiskFiles({ showSaveFilePicker: async () => file }, fallback, undefined, writes)
    await assert.rejects(disk.saveAs('a.wav', audio), /disk full/)
    assert.deepEqual(samples, [true])
    assert.equal(writes.pending, false)
  })
}

test('a save as whose encoding fails rejects and leaves nothing pending', async () => {
  const writes = createPendingWrites()
  const samples: boolean[] = []
  const broken = encoders(async () => {
    samples.push(writes.pending)
    throw new Error('encoder broke')
  })
  const disk = createDiskFiles({ showSaveFilePicker: async () => handle('a.opus') }, fallback, broken, writes)
  await assert.rejects(disk.saveAs('a.opus', audio), /encoder broke/)
  assert.deepEqual(samples, [true])
  assert.equal(writes.pending, false)
})

/** A picker the user cancels, noting whether anything was pending while it was open. */
function cancelled(writes: PendingWrites, samples: boolean[]) {
  return async (): Promise<never> => {
    samples.push(writes.pending)
    throw abort()
  }
}

test('a cancelled save picker never makes anything pending', async () => {
  const writes = createPendingWrites()
  const samples: boolean[] = []
  const host: DiskHost = { showSaveFilePicker: cancelled(writes, samples) }
  assert.equal(await createDiskFiles(host, fallback, undefined, writes).saveAs('a.wav', audio), null)
  samples.push(writes.pending)
  assert.deepEqual(samples, [false, false])
})

test('a cancelled folder picker never makes anything pending', async () => {
  const writes = createPendingWrites()
  const samples: boolean[] = []
  const host: DiskHost = { showDirectoryPicker: cancelled(writes, samples) }
  const disk = createDiskFiles(host, fallback, undefined, writes)
  assert.equal(await disk.saveToFolder([{ name: 'x', load: async () => audio }]), null)
  samples.push(writes.pending)
  assert.deepEqual(samples, [false, false])
})

test('save to folder is pending from the pick until the last file closes', async () => {
  const writes = createPendingWrites()
  const secondLoad = gate()
  const secondClose = gate()
  const samples: boolean[] = []
  const listing: boolean[] = []
  const between: boolean[] = []
  let watching = false
  let ticks = 0
  // Looks on every microtask, so a gap between two files can't slip through.
  const watch = () => {
    if (!watching || ++ticks > 10_000) return
    between.push(writes.pending)
    queueMicrotask(watch)
  }
  const firstClose = async () => {
    watching = true
    watch()
  }
  const dir = {
    name: 'Out',
    async *entries(): AsyncIterable<[string, { kind: string }]> {
      listing.push(writes.pending)
      yield* []
    },
    getFileHandle: async (name: string) =>
      handle(name, { close: name === 'two.wav' ? () => secondClose.wait() : firstClose }),
  }
  const disk = createDiskFiles({ showDirectoryPicker: async () => dir }, fallback, undefined, writes)
  const saved = disk.saveToFolder([
    {
      name: 'one',
      load: async () => {
        samples.push(writes.pending)
        return audio
      },
    },
    {
      name: 'two',
      load: async () => {
        watching = false
        between.push(writes.pending)
        await secondLoad.wait()
        return audio
      },
    },
  ])
  await secondLoad.reached
  assert.deepEqual(listing, [true])
  assert.deepEqual(samples, [true])
  assert.ok(between.length > 1)
  assert.equal(between.indexOf(false), -1)
  assert.equal(writes.pending, true)
  secondLoad.release()
  await secondClose.reached
  assert.equal(writes.pending, true)
  secondClose.release()
  assert.equal(await saved, 'Out')
  assert.equal(writes.pending, false)
})
