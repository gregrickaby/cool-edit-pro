import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AudioCodec } from '../../src/application/audio-codec.ts'
import type { AudioEncoders } from '../../src/application/ports.ts'
import type { Audio } from '../../src/domain/audio.ts'
import {
  createDiskFiles,
  type DiskFallback,
  type DiskHost,
  type HandleLike,
} from '../../src/infrastructure/disk-files.ts'
import { decodeWav, encodeWav } from '../../src/infrastructure/wav.ts'

const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array([0.5, -0.5])] }

function fakeHandle(name: string, content = new Uint8Array([1, 2, 3])) {
  const state = { written: null as ArrayBuffer | null, closed: false, aborted: false, failWrite: false }
  const handle: HandleLike = {
    name,
    getFile: async () => ({ size: content.length, arrayBuffer: async () => content.slice().buffer as ArrayBuffer }),
    createWritable: async () => ({
      write: async (d) => {
        if (state.failWrite) throw new Error('disk full')
        state.written = d
      },
      close: async () => {
        state.closed = true
      },
      abort: async () => {
        state.aborted = true
      },
    }),
  }
  return { handle, state }
}

function fallback() {
  const log: string[] = []
  const fb: DiskFallback = {
    pick: async (max) => {
      log.push(`pick ${max}`)
      return { name: 'f.wav', bytes: new Uint8Array([7]) }
    },
    download: (name) => log.push(`download ${name}`),
    downloadBytes: (name, bytes) => log.push(`bytes ${name} ${[...bytes].join(',')}`),
  }
  return { fb, log }
}

const abort = () => Object.assign(new Error('cancelled'), { name: 'AbortError' })

test('without the API, pick and save as use the fallback', async () => {
  const { fb, log } = fallback()
  const disk = createDiskFiles({}, fb)
  const pick = await disk.pick(50)
  assert.deepEqual(pick, { name: 'f.wav', bytes: new Uint8Array([7]), file: null, exact: false })
  assert.deepEqual(await disk.saveAs('x.wav', audio), { kind: 'download', name: 'x.wav' })
  assert.deepEqual(log, ['pick 50', 'download x.wav'])
})

test('pick reads the chosen handle and keeps it as the file', async () => {
  const { handle } = fakeHandle('a.wav')
  const host: DiskHost = { showOpenFilePicker: async () => [handle] }
  const pick = await createDiskFiles(host, fallback().fb).pick(100)
  assert.equal(pick?.name, 'a.wav')
  assert.deepEqual(pick?.bytes, new Uint8Array([1, 2, 3]))
  assert.equal(pick?.file?.name, 'a.wav')
  assert.equal(pick?.exact, false)
})

test('pick marks a WAV that saves back in its own format as exact', async () => {
  const wav = new Uint8Array(
    encodeWav({
      format: { sampleRate: 48000, bits: 16, channels: 2 },
      data: [new Float32Array(1), new Float32Array(1)],
    }),
  )
  const handle = {
    ...fakeHandle('a.wav').handle,
    getFile: async () => ({ size: wav.length, arrayBuffer: async () => wav.slice().buffer as ArrayBuffer }),
  }
  const host: DiskHost = { showOpenFilePicker: async () => [handle] }
  const pick = await createDiskFiles(host, fallback().fb).pick(1000)
  assert.equal(pick?.exact, true)
})

test('pick resolves null on cancel and rethrows other errors', async () => {
  const cancel: DiskHost = {
    showOpenFilePicker: async () => {
      throw abort()
    },
  }
  assert.equal(await createDiskFiles(cancel, fallback().fb).pick(100), null)
  const boom: DiskHost = {
    showOpenFilePicker: async () => {
      throw new Error('denied')
    },
  }
  await assert.rejects(createDiskFiles(boom, fallback().fb).pick(100), /denied/)
})

test('pick rejects a file over the limit', async () => {
  const { handle } = fakeHandle('big.wav')
  const host: DiskHost = { showOpenFilePicker: async () => [handle] }
  await assert.rejects(createDiskFiles(host, fallback().fb).pick(2), /big\.wav is too large/)
})

test('save as writes a WAV to the picked handle and returns it', async () => {
  const { handle, state } = fakeHandle('out.wav')
  let options: unknown
  const host: DiskHost = {
    showSaveFilePicker: async (o) => {
      options = o
      return handle
    },
  }
  const result = await createDiskFiles(host, fallback().fb).saveAs('Take 1.wav', audio)
  assert.equal(result?.kind, 'disk')
  assert.equal((options as { suggestedName: string }).suggestedName, 'Take 1.wav')
  assert.ok(state.closed)
  const decoded = decodeWav(state.written!)
  assert.equal(decoded.data[0]?.length, 2)
})

test('save as resolves null when the user cancels', async () => {
  const host: DiskHost = {
    showSaveFilePicker: async () => {
      throw abort()
    },
  }
  assert.equal(await createDiskFiles(host, fallback().fb).saveAs('x.wav', audio), null)
})

test('write goes to the file from a pick, and a failed write aborts the stream', async () => {
  const { handle, state } = fakeHandle('a.wav')
  const host: DiskHost = { showOpenFilePicker: async () => [handle] }
  const disk = createDiskFiles(host, fallback().fb)
  const pick = await disk.pick(100)
  assert.ok(pick?.file)
  await disk.write(pick.file, audio)
  assert.ok(state.written && state.closed)
  state.failWrite = true
  await assert.rejects(disk.write(pick.file, audio), /disk full/)
  assert.ok(state.aborted)
})

const BYTE: Record<AudioCodec, number> = { opus: 1, aac: 2, flac: 3, mp3: 4 }

function fakeEncoders(supported: AudioCodec[]) {
  const calls: string[] = []
  const encoders: AudioEncoders = {
    supported: async () => supported,
    encode: async (_a, codec) => {
      calls.push(codec)
      return new Uint8Array([9, 9, BYTE[codec]])
    },
  }
  return { encoders, calls }
}

test('save as offers WAV plus each supported codec as a file type', async () => {
  const { handle } = fakeHandle('out.wav')
  let types: { description: string; accept: Record<string, string[]> }[] = []
  const host: DiskHost = {
    showSaveFilePicker: async (o) => {
      types = o.types
      return handle
    },
  }
  await createDiskFiles(host, fallback().fb, fakeEncoders(['opus']).encoders).saveAs('x.wav', audio)
  assert.deepEqual(
    types.map((t) => Object.values(t.accept).flat()),
    [['.wav'], ['.opus', '.ogg']],
  )
  await createDiskFiles(host, fallback().fb, fakeEncoders(['opus', 'aac']).encoders).saveAs('x.wav', audio)
  assert.deepEqual(
    types.map((t) => Object.values(t.accept).flat()),
    [['.wav'], ['.opus', '.ogg'], ['.m4a']],
  )
  await createDiskFiles(host, fallback().fb, fakeEncoders(['flac']).encoders).saveAs('x.wav', audio)
  assert.deepEqual(
    types.map((t) => Object.values(t.accept).flat()),
    [['.wav'], ['.flac']],
  )
  await createDiskFiles(host, fallback().fb, fakeEncoders(['mp3']).encoders).saveAs('x.wav', audio)
  assert.deepEqual(
    types.map((t) => Object.values(t.accept).flat()),
    [['.wav'], ['.mp3']],
  )
  await createDiskFiles(host, fallback().fb).saveAs('x.wav', audio)
  assert.equal(types.length, 1)
})

test('save as encodes by the picked name: .opus and .m4a go through the encoder, .wav stays WAV', async () => {
  for (const [name, codec] of [
    ['a.opus', 'opus'],
    ['a.ogg', 'opus'],
    ['a.m4a', 'aac'],
    ['a.flac', 'flac'],
    ['a.mp3', 'mp3'],
  ] as const) {
    const { handle, state } = fakeHandle(name)
    const host: DiskHost = { showSaveFilePicker: async () => handle }
    const { encoders, calls } = fakeEncoders(['opus', 'aac', 'flac', 'mp3'])
    const result = await createDiskFiles(host, fallback().fb, encoders).saveAs('x.wav', audio)
    assert.equal(result?.kind, 'disk')
    assert.deepEqual(calls, [codec])
    assert.deepEqual([...new Uint8Array(state.written!)], [9, 9, BYTE[codec]])
  }
  const { handle, state } = fakeHandle('a.wav')
  const host: DiskHost = { showSaveFilePicker: async () => handle }
  const { encoders, calls } = fakeEncoders(['opus', 'aac'])
  await createDiskFiles(host, fallback().fb, encoders).saveAs('x.wav', audio)
  assert.deepEqual(calls, [])
  assert.equal(decodeWav(state.written!).data[0]?.length, 2)
})

test('without the picker, a .flac name downloads the encoded bytes and a .wav name the WAV', async () => {
  const { fb, log } = fallback()
  const { encoders, calls } = fakeEncoders(['flac'])
  const disk = createDiskFiles({}, fb, encoders)
  assert.deepEqual(await disk.saveAs('x.flac', audio), { kind: 'download', name: 'x.flac' })
  assert.deepEqual(calls, ['flac'])
  assert.deepEqual(log, ['bytes x.flac 9,9,3'])
  await disk.saveAs('y.wav', audio)
  assert.deepEqual(log, ['bytes x.flac 9,9,3', 'download y.wav'])
  assert.deepEqual(calls, ['flac'])
})

test('without the picker, an .mp3 name downloads the encoded bytes', async () => {
  const { fb, log } = fallback()
  const { encoders, calls } = fakeEncoders(['mp3'])
  assert.deepEqual(await createDiskFiles({}, fb, encoders).saveAs('x.mp3', audio), { kind: 'download', name: 'x.mp3' })
  assert.deepEqual(calls, ['mp3'])
  assert.deepEqual(log, ['bytes x.mp3 9,9,4'])
  await assert.rejects(createDiskFiles({}, fb).saveAs('y.mp3', audio), /MP3 export is not supported/)
})

test('without the picker, a codec name the encoders cannot make is refused', async () => {
  const { fb, log } = fallback()
  await assert.rejects(
    createDiskFiles({}, fb, fakeEncoders(['flac']).encoders).saveAs('x.m4a', audio),
    /AAC export is not supported/,
  )
  await assert.rejects(createDiskFiles({}, fb).saveAs('x.flac', audio), /FLAC export is not supported/)
  assert.deepEqual(log, [])
})

test('save as refuses a compressed name the browser cannot encode, and writes nothing', async () => {
  const { handle, state } = fakeHandle('a.m4a')
  const host: DiskHost = { showSaveFilePicker: async () => handle }
  await assert.rejects(
    createDiskFiles(host, fallback().fb, fakeEncoders(['opus']).encoders).saveAs('x.wav', audio),
    /AAC export is not supported/,
  )
  assert.equal(state.written, null)
  await assert.rejects(createDiskFiles(host, fallback().fb).saveAs('x.wav', audio), /AAC export is not supported/)
})

test('a failed encode writes nothing', async () => {
  const { handle, state } = fakeHandle('a.opus')
  const host: DiskHost = { showSaveFilePicker: async () => handle }
  const encoders: AudioEncoders = {
    supported: async () => ['opus'],
    encode: async () => {
      throw new Error('encoder broke')
    },
  }
  await assert.rejects(createDiskFiles(host, fallback().fb, encoders).saveAs('x.wav', audio), /encoder broke/)
  assert.equal(state.written, null)
})

function fakeDir(name: string, existing: string[] = []) {
  const files = new Map<string, ReturnType<typeof fakeHandle>>()
  const dir = {
    name,
    async *entries(): AsyncIterable<[string, { kind: string }]> {
      for (const n of existing) yield [n, { kind: 'file' }]
      yield ['sub', { kind: 'directory' }]
    },
    getFileHandle: async (n: string) => {
      const h = fakeHandle(n)
      files.set(n, h)
      return h.handle
    },
  }
  return { dir, files }
}

test('save to folder picks one folder and writes each file as a WAV under a free name', async () => {
  const { dir, files } = fakeDir('Out', ['Take 1.wav'])
  let mode: unknown
  const host: DiskHost = {
    showDirectoryPicker: async (o) => {
      mode = o.mode
      return dir
    },
  }
  const disk = createDiskFiles(host, fallback().fb)
  assert.equal(disk.canSaveToFolder, true)
  const loaded: string[] = []
  const load = (n: string) => async () => {
    loaded.push(n)
    return audio
  }
  const folder = await disk.saveToFolder([
    { name: 'Take 1', load: load('Take 1') },
    { name: 'Take 1', load: load('Take 1') },
    { name: 'a/b', load: load('a/b') },
  ])
  assert.equal(folder, 'Out')
  assert.equal(mode, 'readwrite')
  assert.deepEqual([...files.keys()], ['Take 1 (2).wav', 'Take 1 (3).wav', 'a-b.wav'])
  for (const f of files.values()) assert.ok(f.state.closed)
  assert.equal(decodeWav(files.get('a-b.wav')!.state.written!).data[0]?.length, 2)
  assert.equal(loaded.length, 3)
})

test('save to folder resolves null on cancel, and is not offered without the API', async () => {
  const host: DiskHost = {
    showDirectoryPicker: async () => {
      throw abort()
    },
  }
  assert.equal(await createDiskFiles(host, fallback().fb).saveToFolder([{ name: 'x', load: async () => audio }]), null)
  const none = createDiskFiles({}, fallback().fb)
  assert.equal(none.canSaveToFolder, false)
  await assert.rejects(none.saveToFolder([]), /folder/)
})

test('save to folder fails when a file is gone, before writing it', async () => {
  const { dir, files } = fakeDir('Out')
  const disk = createDiskFiles({ showDirectoryPicker: async () => dir }, fallback().fb)
  await assert.rejects(disk.saveToFolder([{ name: 'gone', load: async () => null }]), /gone/)
  assert.equal(files.size, 0)
})
