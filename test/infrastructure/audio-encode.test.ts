import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Audio } from '../../src/domain/audio.ts'
import { createAudioEncoders, type EncoderHost } from '../../src/infrastructure/audio-encode.ts'

interface Config {
  codec: string
  sampleRate: number
  numberOfChannels: number
  bitrate: number
  aac?: { format: string }
}

/** A fake AudioEncoder that emits one packet per `packetFrames` input frames, and records its input. */
function fakeHost(opts: { opus?: boolean; aac?: boolean; description?: Uint8Array | null; packetFrames: number }) {
  const log = { configs: [] as Config[], datas: [] as { frames: number; ts: number; channels: number }[], closed: 0 }
  class FakeData {
    numberOfFrames: number
    timestamp: number
    numberOfChannels: number
    constructor(init: { numberOfFrames: number; timestamp: number; numberOfChannels: number; data: Float32Array }) {
      this.numberOfFrames = init.numberOfFrames
      this.timestamp = init.timestamp
      this.numberOfChannels = init.numberOfChannels
      assert.equal(init.data.length, init.numberOfFrames * init.numberOfChannels)
    }
    close() {
      log.closed++
    }
  }
  class FakeEncoder {
    static async isConfigSupported(c: Config) {
      return { supported: c.codec === 'opus' ? !!opts.opus : !!opts.aac, config: c }
    }
    encodeQueueSize = 0
    #out: (chunk: unknown, meta?: unknown) => void
    #pending = 0
    #n = 0
    constructor(init: { output: (chunk: unknown, meta?: unknown) => void; error: (e: Error) => void }) {
      this.#out = init.output
    }
    configure(c: Config) {
      log.configs.push(c)
    }
    #emit(byte: number, withMeta: boolean) {
      const meta = withMeta && opts.description ? { decoderConfig: { description: opts.description } } : undefined
      this.#out(
        {
          byteLength: 2,
          duration: Math.round((opts.packetFrames / log.configs[0]!.sampleRate) * 1e6),
          copyTo: (dest: Uint8Array) => dest.set([byte & 0xff, 9]),
        },
        meta,
      )
    }
    encode(d: FakeData) {
      log.datas.push({ frames: d.numberOfFrames, ts: d.timestamp, channels: d.numberOfChannels })
      this.#pending += d.numberOfFrames
      while (this.#pending >= opts.packetFrames) {
        this.#pending -= opts.packetFrames
        this.#emit(this.#n, this.#n === 0)
        this.#n++
      }
    }
    async flush() {
      if (this.#pending > 0) {
        this.#pending = 0
        this.#emit(255, false)
      }
    }
    close() {}
  }
  return { host: { AudioEncoder: FakeEncoder, AudioData: FakeData } as unknown as EncoderHost, log }
}

const tone = (rate: number, seconds: number, channels: 1 | 2): Audio => ({
  format: { sampleRate: rate, bits: 16, channels },
  data: Array.from({ length: channels }, () => new Float32Array(Math.round(rate * seconds)).fill(0.25)),
})

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

test('supported lists the codecs the browser reports, then FLAC and MP3, which need no WebCodecs', async () => {
  const { host } = fakeHost({ opus: true, aac: false, packetFrames: 960 })
  assert.deepEqual(await createAudioEncoders(host).supported(), ['opus', 'flac', 'mp3'])
  const both = fakeHost({ opus: true, aac: true, packetFrames: 960 })
  assert.deepEqual(await createAudioEncoders(both.host).supported(), ['opus', 'aac', 'flac', 'mp3'])
  assert.deepEqual(await createAudioEncoders(undefined).supported(), ['flac', 'mp3'])
  await assert.rejects(createAudioEncoders(undefined).encode(tone(48000, 1, 1), 'opus'), /not supported/)
})

test('flac: the domain encoder makes the file, and WebCodecs is never used', async () => {
  const { host, log } = fakeHost({ opus: true, aac: true, packetFrames: 960 })
  const out = await createAudioEncoders(host).encode(tone(44100, 1, 2), 'flac')
  assert.equal(String.fromCharCode(...out.slice(0, 4)), 'fLaC')
  assert.equal(log.configs.length, 0)
  assert.equal(log.datas.length, 0)
  const bare = await createAudioEncoders(undefined).encode(tone(44100, 1, 2), 'flac')
  assert.equal(String.fromCharCode(...bare.slice(0, 4)), 'fLaC')
})

test('mp3: the domain encoder makes the file, and WebCodecs is never used', async () => {
  const { host, log } = fakeHost({ opus: true, aac: true, packetFrames: 960 })
  const out = await createAudioEncoders(host).encode(tone(44100, 1, 2), 'mp3')
  assert.equal(out[0], 0xff)
  assert.equal(out[1]! & 0xe0, 0xe0)
  assert.equal(log.configs.length, 0)
  assert.equal(log.datas.length, 0)
  const bare = await createAudioEncoders(undefined).encode(tone(44100, 1, 2), 'mp3')
  assert.equal(bare[0], 0xff)
  assert.equal(String.fromCharCode(...bare.slice(36, 40)), 'Info')
})

test('opus: encodes 48 kHz audio at 128 kbps in 1 s chunks and wraps it in Ogg', async () => {
  const { host, log } = fakeHost({ opus: true, description: null, packetFrames: 960 })
  const out = await createAudioEncoders(host).encode(tone(48000, 2.5, 2), 'opus')
  const config = log.configs.at(-1)!
  assert.equal(config.codec, 'opus')
  assert.equal(config.bitrate, 128000)
  assert.equal(config.sampleRate, 48000)
  assert.deepEqual(
    log.datas.map((d) => d.frames),
    [48000, 48000, 24000],
  )
  assert.deepEqual(
    log.datas.map((d) => d.ts),
    [0, 1_000_000, 2_000_000],
  )
  assert.equal(log.closed, 3)
  assert.equal(String.fromCharCode(...out.slice(0, 4)), 'OggS')
  assert.equal(new TextDecoder().decode(out.slice(28, 36)), 'OpusHead')
})

test('opus: other rates are resampled to 48 kHz first, and the header keeps the original rate', async () => {
  const { host, log } = fakeHost({ opus: true, description: null, packetFrames: 960 })
  const out = await createAudioEncoders(host).encode(tone(44100, 1, 1), 'opus')
  assert.equal(log.configs.at(-1)!.sampleRate, 48000)
  assert.equal(
    log.datas.reduce((a, d) => a + d.frames, 0),
    48000,
  )
  assert.equal(view(out).getUint32(28 + 12, true), 44100)
})

test('opus: pre-skip comes from the encoder description, else 312', async () => {
  const desc = new Uint8Array(19)
  view(desc).setUint16(10, 400, true)
  const a = fakeHost({ opus: true, description: desc, packetFrames: 960 })
  const withDesc = await createAudioEncoders(a.host).encode(tone(48000, 1, 1), 'opus')
  assert.equal(view(withDesc).getUint16(28 + 10, true), 400)
  const b = fakeHost({ opus: true, description: null, packetFrames: 960 })
  const without = await createAudioEncoders(b.host).encode(tone(48000, 1, 1), 'opus')
  assert.equal(view(without).getUint16(28 + 10, true), 312)
})

test('aac: raw AAC-LC at 192 kbps, in an M4A that carries the encoder config', async () => {
  const { host, log } = fakeHost({ aac: true, description: new Uint8Array([0x12, 0x10]), packetFrames: 1024 })
  const out = await createAudioEncoders(host).encode(tone(44100, 1, 2), 'aac')
  const config = log.configs.at(-1)!
  assert.equal(config.codec, 'mp4a.40.2')
  assert.equal(config.bitrate, 192000)
  assert.deepEqual(config.aac, { format: 'aac' })
  assert.equal(config.sampleRate, 44100)
  assert.equal(String.fromCharCode(...out.slice(4, 8)), 'ftyp')
})

test('aac: an encoder that gives no config is an error', async () => {
  const { host } = fakeHost({ aac: true, description: null, packetFrames: 1024 })
  await assert.rejects(createAudioEncoders(host).encode(tone(44100, 1, 1), 'aac'), /config/)
})

test('an unsupported codec rejects before encoding', async () => {
  const { host, log } = fakeHost({ opus: true, packetFrames: 960 })
  await assert.rejects(createAudioEncoders(host).encode(tone(44100, 1, 1), 'aac'), /AAC.*not supported/)
  assert.equal(log.datas.length, 0)
})

test('FLAC goes to the encoder it is given', async () => {
  const seen: Audio[] = []
  const encoders = createAudioEncoders(undefined, async (audio) => (seen.push(audio), new Uint8Array([7])))
  const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array(4)] }
  assert.deepEqual(Array.from(await encoders.encode(audio, 'flac')), [7])
  assert.equal(seen[0], audio)
})

test('MP3 goes to the encoder it is given, with its codec', async () => {
  const seen: [Audio, string][] = []
  const encoders = createAudioEncoders(
    undefined,
    async (audio, codec) => (seen.push([audio, codec]), new Uint8Array([8])),
  )
  const audio: Audio = { format: { sampleRate: 48000, bits: 16, channels: 1 }, data: [new Float32Array(4)] }
  assert.deepEqual(Array.from(await encoders.encode(audio, 'mp3')), [8])
  assert.equal(seen[0]![0], audio)
  assert.equal(seen[0]![1], 'mp3')
})
