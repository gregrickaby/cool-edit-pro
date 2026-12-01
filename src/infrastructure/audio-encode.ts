// AudioEncoders. Opus and AAC go through WebCodecs, which gives raw packets that the domain muxers wrap in Ogg or MP4.
// FLAC and MP3 are encoded in the domain, so they need no WebCodecs.

import type { AudioCodec, DomainCodec } from '../application/audio-codec.ts'
import type { AbortSignalLike, AudioEncoders } from '../application/ports.ts'
import type { Audio } from '../domain/audio.ts'
import { muxM4a } from '../domain/mp4-aac.ts'
import { encodeDomain } from './domain-encode.ts'
import { muxOggOpus, type OpusPacket } from '../domain/ogg-opus.ts'
import { resample } from '../domain/resample.ts'

export const OPUS_BITRATE = 128000
export const AAC_BITRATE = 192000
/** Encoder delay in frames: libopus at 48 kHz, and AAC-LC as AudioToolbox and iTunes write it. */
const OPUS_DEFAULT_PRE_SKIP = 312
const AAC_PRIMING_FRAMES = 2112
const OPUS_RATE = 48000
const CHUNK_SECONDS = 1
const MAX_QUEUE = 8

/** The parts of a WebCodecs encoded audio chunk this module reads. */
interface Chunk {
  byteLength: number
  duration?: number | null
  copyTo(dest: Uint8Array): void
}

interface EncoderConfig {
  codec: string
  sampleRate: number
  numberOfChannels: number
  bitrate: number
  aac?: { format: 'aac' }
}

interface EncoderLike {
  encodeQueueSize: number
  configure(config: EncoderConfig): void
  encode(data: unknown): void
  flush(): Promise<void>
  close(): void
  addEventListener?(type: 'dequeue', listener: () => void, options?: { once: boolean }): void
}

interface EncoderInit {
  output: (chunk: Chunk, meta?: { decoderConfig?: { description?: BufferSource } }) => void
  error: (e: Error) => void
}

/** The WebCodecs constructors, from `globalThis` in the browser. */
export interface EncoderHost {
  AudioEncoder: {
    new (init: EncoderInit): EncoderLike
    isConfigSupported(config: EncoderConfig): Promise<{ supported?: boolean }>
  }
  AudioData: new (init: {
    format: 'f32-planar'
    sampleRate: number
    numberOfFrames: number
    numberOfChannels: number
    timestamp: number
    data: Float32Array
  }) => { close(): void }
}

/** The codecs WebCodecs encodes. */
type WebCodec = Exclude<AudioCodec, DomainCodec>

const NAMES: Record<WebCodec, string> = { opus: 'Opus', aac: 'AAC' }

function configFor(codec: WebCodec, sampleRate: number, channels: number): EncoderConfig {
  return codec === 'opus'
    ? { codec: 'opus', sampleRate, numberOfChannels: channels, bitrate: OPUS_BITRATE }
    : { codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate: AAC_BITRATE, aac: { format: 'aac' } }
}

const toBytes = (b: BufferSource) =>
  b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength)

/** `domain` encodes FLAC and MP3 files; main.ts passes one that runs on a worker and stops when `signal` aborts. */
export function createAudioEncoders(
  host: EncoderHost | undefined,
  domain: (audio: Audio, codec: DomainCodec, signal?: AbortSignalLike) => Promise<Uint8Array> = async (audio, codec) =>
    encodeDomain(audio, codec),
): AudioEncoders {
  async function canEncode(codec: WebCodec, rate: number, channels: number): Promise<boolean> {
    if (!host?.AudioEncoder || !host.AudioData) return false
    try {
      return (await host.AudioEncoder.isConfigSupported(configFor(codec, rate, channels))).supported === true
    } catch {
      return false
    }
  }

  return {
    async supported() {
      const out: AudioCodec[] = []
      if (await canEncode('opus', OPUS_RATE, 2)) out.push('opus')
      if (await canEncode('aac', 44100, 2)) out.push('aac')
      out.push('flac', 'mp3')
      return out
    },

    async encode(audio: Audio, codec: AudioCodec, signal?: AbortSignalLike): Promise<Uint8Array> {
      if (codec === 'flac' || codec === 'mp3') return domain(audio, codec, signal)
      const { channels, sampleRate: inputRate } = audio.format
      const rate = codec === 'opus' ? OPUS_RATE : inputRate
      if (!host || !(await canEncode(codec, rate, channels)))
        throw new Error(`${NAMES[codec]} export is not supported in this browser.`)
      const data =
        rate === inputRate
          ? audio.data
          : audio.data.map((ch) => resample(ch, { fromHz: inputRate, toHz: rate, quality: 400, prePost: true }))
      const total = data[0]?.length ?? 0

      const packets: OpusPacket[] = []
      const frames: Uint8Array[] = []
      let description: Uint8Array | null = null
      let failure: Error | null = null
      const encoder = new host.AudioEncoder({
        output: (chunk, meta) => {
          const bytes = new Uint8Array(chunk.byteLength)
          chunk.copyTo(bytes)
          if (codec === 'opus')
            packets.push({ data: bytes, frames: chunk.duration ? Math.round((chunk.duration * OPUS_RATE) / 1e6) : 960 })
          else frames.push(bytes)
          const d = meta?.decoderConfig?.description
          if (d && !description) description = toBytes(d).slice()
        },
        error: (e) => {
          failure = e
        },
      })
      try {
        encoder.configure(configFor(codec, rate, channels))
        const step = Math.round(rate * CHUNK_SECONDS)
        for (let at = 0; at < total; at += step) {
          if (failure) throw failure
          const n = Math.min(step, total - at)
          const planar = new Float32Array(n * channels)
          data.forEach((ch, c) => planar.set(ch.subarray(at, at + n), c * n))
          const chunk = new host.AudioData({
            format: 'f32-planar',
            sampleRate: rate,
            numberOfFrames: n,
            numberOfChannels: channels,
            timestamp: Math.round((at * 1e6) / rate),
            data: planar,
          })
          encoder.encode(chunk)
          chunk.close()
          while (encoder.encodeQueueSize > MAX_QUEUE && encoder.addEventListener)
            await new Promise<void>((resolve) => encoder.addEventListener?.('dequeue', () => resolve(), { once: true }))
        }
        await encoder.flush()
        if (failure) throw failure
      } finally {
        encoder.close()
      }

      const config = description as Uint8Array | null
      if (codec === 'opus') {
        const preSkip =
          config && config.length >= 12
            ? new DataView(config.buffer, config.byteOffset).getUint16(10, true)
            : OPUS_DEFAULT_PRE_SKIP
        return muxOggOpus(packets, { channels, inputRate, preSkip, totalFrames: total })
      }
      if (!config) throw new Error('The AAC encoder gave no config.')
      return muxM4a(frames, {
        sampleRate: rate,
        channels,
        totalFrames: total,
        primingFrames: AAC_PRIMING_FRAMES,
        config,
        bitrate: AAC_BITRATE,
      })
    },
  }
}

/** The browser's WebCodecs, or undefined where it has none. */
export function browserEncoderHost(g: typeof globalThis): EncoderHost | undefined {
  const h = g as unknown as Partial<EncoderHost>
  return h.AudioEncoder && h.AudioData ? (h as EncoderHost) : undefined
}
