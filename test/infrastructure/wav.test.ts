import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Audio, Bits } from '../../src/domain/audio.ts'
import { encodeWav, decodeWav, decodeAudio, wavSavesExactly } from '../../src/infrastructure/wav.ts'

const f32 = (...n: number[]) => new Float32Array(n)
const audio = (bits: Bits, ...data: Float32Array[]): Audio => ({
  format: { sampleRate: 48000, bits, channels: data.length as 1 | 2 },
  data,
})
const ascii = (v: DataView, o: number, n: number) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(o + i)))

function pcmWav(opts: {
  format: number
  bits: number
  channels: number
  rate: number
  frames: number[][]
  extraChunk?: boolean
}) {
  const { format, bits, channels, rate, frames } = opts
  const bps = bits / 8
  const dataBytes = frames.length * channels * bps
  const extra = opts.extraChunk ? 8 + 3 + 1 : 0
  const buf = new ArrayBuffer(44 + extra + dataBytes)
  const v = new DataView(buf)
  const put = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  put(0, 'RIFF')
  v.setUint32(4, buf.byteLength - 8, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, format, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * channels * bps, true)
  v.setUint16(32, channels * bps, true)
  v.setUint16(34, bits, true)
  let o = 36
  if (opts.extraChunk) {
    put(o, 'LIST')
    v.setUint32(o + 4, 3, true)
    o += 8 + 3 + 1
  }
  put(o, 'data')
  v.setUint32(o + 4, dataBytes, true)
  o += 8
  for (const f of frames) {
    for (const s of f) {
      if (format === 3) v.setFloat32(o, s, true)
      else if (bits === 16) v.setInt16(o, Math.round(s * 32767), true)
      else if (bits === 24) {
        const i = Math.round(s * 8388607)
        v.setUint8(o, i & 0xff)
        v.setUint8(o + 1, (i >> 8) & 0xff)
        v.setInt8(o + 2, i >> 16)
      }
      o += bps
    }
  }
  return buf
}

test('encodeWav writes a 32-bit float mono header with a fact chunk', () => {
  const buf = encodeWav(audio(32, f32(0, 0.5, -1, 1.5)))
  const v = new DataView(buf)
  assert.equal(buf.byteLength, 58 + 16)
  assert.equal(ascii(v, 0, 4), 'RIFF')
  assert.equal(v.getUint32(4, true), buf.byteLength - 8)
  assert.equal(ascii(v, 8, 4), 'WAVE')
  assert.equal(ascii(v, 12, 4), 'fmt ')
  assert.equal(v.getUint32(16, true), 18)
  assert.equal(v.getUint16(20, true), 3)
  assert.equal(v.getUint16(22, true), 1)
  assert.equal(v.getUint32(24, true), 48000)
  assert.equal(v.getUint32(28, true), 192000)
  assert.equal(v.getUint16(32, true), 4)
  assert.equal(v.getUint16(34, true), 32)
  assert.equal(ascii(v, 38, 4), 'fact')
  assert.equal(v.getUint32(46, true), 4)
  assert.equal(ascii(v, 50, 4), 'data')
  assert.equal(v.getUint32(54, true), 16)
  assert.equal(v.getFloat32(58 + 12, true), 1.5)
})

test('encodeWav writes a 16-bit stereo header with no fact chunk', () => {
  const buf = encodeWav(audio(16, f32(0, 0.5), f32(-0.5, 0.25)))
  const v = new DataView(buf)
  assert.equal(buf.byteLength, 44 + 8)
  assert.equal(v.getUint32(4, true), buf.byteLength - 8)
  assert.equal(v.getUint32(16, true), 16)
  assert.equal(v.getUint16(20, true), 1)
  assert.equal(v.getUint16(22, true), 2)
  assert.equal(v.getUint32(24, true), 48000)
  assert.equal(v.getUint32(28, true), 48000 * 4)
  assert.equal(v.getUint16(32, true), 4)
  assert.equal(v.getUint16(34, true), 16)
  assert.equal(ascii(v, 36, 4), 'data')
  assert.equal(v.getUint32(40, true), 8)
  assert.equal(v.getInt16(44, true), 0)
  assert.equal(v.getInt16(46, true), -16384)
  assert.equal(v.getInt16(48, true), 16384)
  assert.equal(v.getInt16(50, true), 8192)
})

test('encodeWav writes 8-bit as unsigned PCM around 128', () => {
  const buf = encodeWav(audio(8, f32(0, 0.5, -1)))
  const v = new DataView(buf)
  assert.equal(v.getUint16(20, true), 1)
  assert.equal(v.getUint16(32, true), 1)
  assert.equal(v.getUint16(34, true), 8)
  assert.equal(v.getUint32(28, true), 48000)
  assert.deepEqual([v.getUint8(44), v.getUint8(45), v.getUint8(46)], [128, 192, 0])
})

test('encodeWav clamps PCM to the integer range', () => {
  const v16 = new DataView(encodeWav(audio(16, f32(1, -1, 2, -3))))
  assert.deepEqual(
    [44, 46, 48, 50].map((o) => v16.getInt16(o, true)),
    [32767, -32768, 32767, -32768],
  )
  const v8 = new DataView(encodeWav(audio(8, f32(1, 5))))
  assert.deepEqual([v8.getUint8(44), v8.getUint8(45)], [255, 255])
})

test('stereo round trip at 8, 16 and 32 bits', () => {
  const l = f32(0, 0.5, -0.5, 0.25)
  const r = f32(-0.25, 0.75, 0, -1)
  for (const bits of [8, 16, 32] as const) {
    const out = decodeWav(encodeWav(audio(bits, l, r)))
    assert.deepEqual(out.format, { sampleRate: 48000, bits, channels: 2 })
    assert.deepEqual(Array.from(out.data[0]), Array.from(l), `${bits} left`)
    assert.deepEqual(Array.from(out.data[1]), Array.from(r), `${bits} right`)
  }
})

test('float round trip keeps values over 0 dBFS', () => {
  const src = f32(0, 0.1, -0.25, 1.75, -3)
  const out = decodeWav(encodeWav(audio(32, src)))
  assert.deepEqual(out.format, { sampleRate: 48000, bits: 32, channels: 1 })
  assert.deepEqual(out.data, [src])
})

test('decodeWav reads 16-bit PCM at its own rate', () => {
  const out = decodeWav(pcmWav({ format: 1, bits: 16, channels: 1, rate: 44100, frames: [[0], [0.5], [-1]] }))
  assert.deepEqual(out.format, { sampleRate: 44100, bits: 16, channels: 1 })
  assert.ok(Math.abs(out.data[0][1] - 0.5) < 1e-4)
  assert.ok(Math.abs(out.data[0][2] + 1) < 1e-4)
})

test('decodeWav reads 24-bit PCM as 32-bit and skips unknown odd-sized chunks', () => {
  const out = decodeWav(
    pcmWav({ format: 1, bits: 24, channels: 1, rate: 48000, frames: [[0.25], [-0.5]], extraChunk: true }),
  )
  assert.equal(out.format.bits, 32)
  assert.equal(out.data[0].length, 2)
  assert.ok(Math.abs(out.data[0][0] - 0.25) < 1e-6)
  assert.ok(Math.abs(out.data[0][1] + 0.5) < 1e-6)
})

test('decodeWav keeps both channels of a stereo file', () => {
  const out = decodeWav(
    pcmWav({
      format: 3,
      bits: 32,
      channels: 2,
      rate: 48000,
      frames: [
        [1, 0],
        [0.5, -0.5],
      ],
    }),
  )
  assert.equal(out.format.channels, 2)
  assert.deepEqual(Array.from(out.data[0]), [1, 0.5])
  assert.deepEqual(Array.from(out.data[1]), [0, -0.5])
})

test('decodeWav keeps the first two channels of a multichannel file', () => {
  const out = decodeWav(
    pcmWav({
      format: 3,
      bits: 32,
      channels: 3,
      rate: 48000,
      frames: [
        [1, 2, 3],
        [4, 5, 6],
      ],
    }),
  )
  assert.equal(out.format.channels, 2)
  assert.equal(out.data.length, 2)
  assert.deepEqual(Array.from(out.data[0]), [1, 4])
  assert.deepEqual(Array.from(out.data[1]), [2, 5])
})

test('decodeWav rejects non-WAV data', () => {
  assert.throws(() => decodeWav(new TextEncoder().encode('ID3 not a wav file').buffer), /not a WAV/i)
})

test('decodeWav reads the 24-bit test signal', () => {
  const file = readFileSync(new URL('../fixtures/test-signal-48k.wav', import.meta.url))
  const out = decodeWav(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))
  assert.equal(out.format.sampleRate, 48000)
  assert.equal(out.format.bits, 32)
  assert.equal(out.data[0].length, 24 * 48000)
})

test('decodeWav rejects a sample rate outside 6000 to 192000 Hz', () => {
  for (const rate of [0, 5999, 192001]) {
    const buf = pcmWav({ format: 1, bits: 16, channels: 1, rate, frames: [[0]] })
    assert.throws(() => decodeWav(buf), /sample rate/i)
  }
  for (const rate of [6000, 192000]) {
    const buf = pcmWav({ format: 1, bits: 16, channels: 1, rate, frames: [[0]] })
    assert.equal(decodeWav(buf).format.sampleRate, rate)
  }
})

test('decodeWav rejects a zero bit depth before reading samples', () => {
  const buf = pcmWav({ format: 1, bits: 16, channels: 1, rate: 48000, frames: [[0]] })
  new DataView(buf).setUint16(34, 0, true)
  assert.throws(() => decodeWav(buf), /Unsupported WAV format/)
})

test('decodeWav rejects a block align that does not match channels and bits', () => {
  const buf = pcmWav({ format: 1, bits: 16, channels: 2, rate: 48000, frames: [[0, 0]] })
  new DataView(buf).setUint16(32, 2, true)
  assert.throws(() => decodeWav(buf), /block align/i)
})

test('decodeWav rejects a fmt chunk shorter than 16 bytes', () => {
  const buf = pcmWav({ format: 1, bits: 16, channels: 1, rate: 48000, frames: [[0]] })
  new DataView(buf).setUint32(16, 14, true)
  assert.throws(() => decodeWav(buf), /fmt chunk/i)
})

const header = (format: number, channels: number, bits: number) => {
  const v = new DataView(new ArrayBuffer(44))
  const tag = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  tag(0, 'RIFF')
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, format, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, 48000, true)
  v.setUint16(32, (channels * bits) / 8, true)
  v.setUint16(34, bits, true)
  tag(36, 'data')
  return v.buffer
}

test('only 8 and 16-bit PCM and 32-bit float WAVs of one or two channels save back exactly', () => {
  assert.equal(wavSavesExactly(encodeWav(audio(16, f32(0, 0.5)))), true)
  assert.equal(wavSavesExactly(encodeWav(audio(8, f32(0)))), true)
  assert.equal(wavSavesExactly(encodeWav(audio(32, f32(0)))), true)
  assert.equal(wavSavesExactly(header(1, 2, 24)), false)
  assert.equal(wavSavesExactly(header(1, 1, 32)), false)
  assert.equal(wavSavesExactly(header(3, 2, 64)), false)
  assert.equal(wavSavesExactly(header(1, 4, 16)), false)
  assert.equal(wavSavesExactly(new ArrayBuffer(8)), false)
})

test('a WAV that decodeWav refuses never saves back exactly, since it opens through another decoder', () => {
  const at = (rate: number) => {
    const b = header(1, 2, 16)
    new DataView(b).setUint32(24, rate, true)
    return b
  }
  assert.equal(wavSavesExactly(at(48000)), true)
  assert.equal(wavSavesExactly(at(4000)), false)
  assert.equal(wavSavesExactly(at(384000)), false)
  const misaligned = header(1, 2, 16)
  new DataView(misaligned).setUint16(32, 3, true)
  assert.equal(wavSavesExactly(misaligned), false)
  const noData = header(1, 2, 16).slice(0, 36)
  assert.equal(wavSavesExactly(noData), false)
})

test('a NaN sample is written as silence in 8 and 16-bit PCM', () => {
  for (const bits of [8, 16] as const) {
    const back = decodeWav(encodeWav(audio(bits, f32(Number.NaN, 0.5))))
    assert.deepEqual(Array.from(back.data[0]), [0, 0.5], `${bits}-bit`)
  }
})

const halfFallback = async () => audio(32, f32(0.5))
const failingFallback = async (): Promise<Audio> => {
  throw new Error('Unable to decode audio data')
}

test('decodeAudio reads a WAV itself, and hands anything else to the fallback', async () => {
  const fallback = halfFallback
  const wav = pcmWav({ format: 1, bits: 16, channels: 1, rate: 48000, frames: [[0]] })
  assert.equal((await decodeAudio(wav, fallback)).format.bits, 16)
  assert.deepEqual(Array.from((await decodeAudio(new ArrayBuffer(16), fallback)).data[0]), [0.5])
})

test("decodeAudio gives the WAV reason when a WAV fails both decoders, and the fallback's for other files", async () => {
  const fallback = failingFallback
  const odd = pcmWav({ format: 1, bits: 16, channels: 1, rate: 2, frames: [[0]] })
  await assert.rejects(decodeAudio(odd, fallback), /Unsupported WAV sample rate 2 Hz/)
  await assert.rejects(decodeAudio(new ArrayBuffer(16), fallback), /Unable to decode audio data/)
})

test('decodeAudio hands a WAV it refuses, such as mu-law, to the fallback', async () => {
  const mulaw = pcmWav({ format: 7, bits: 8, channels: 1, rate: 8000, frames: [[0]] })
  assert.deepEqual(Array.from((await decodeAudio(mulaw, halfFallback)).data[0]), [0.5])
})
