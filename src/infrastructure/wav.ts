import { frameCount, type Audio, type Bits } from '../domain/audio.ts'

// Writes the audio's own bit depth: 8-bit unsigned PCM, 16-bit signed PCM, or 32-bit float (with a fact chunk).
// PCM is rounded and clamped, with no dither, and NaN is written as silence. Float keeps values over 0 dBFS.
export function encodeWav(audio: Audio): ArrayBuffer {
  const { format, data } = audio
  const { bits, channels, sampleRate } = format
  const frames = frameCount(data)
  const bps = bits / 8
  const float = bits === 32
  const bytes = frames * channels * bps
  const fmtSize = float ? 18 : 16
  const dataAt = 20 + fmtSize + (float ? 12 : 0)
  const buf = new ArrayBuffer(dataAt + 8 + bytes)
  const v = new DataView(buf)
  const put = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
  }
  put(0, 'RIFF')
  v.setUint32(4, buf.byteLength - 8, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  v.setUint32(16, fmtSize, true)
  v.setUint16(20, float ? 3 : 1, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * channels * bps, true)
  v.setUint16(32, channels * bps, true)
  v.setUint16(34, bits, true)
  if (float) {
    v.setUint16(36, 0, true)
    put(38, 'fact')
    v.setUint32(42, 4, true)
    v.setUint32(46, frames, true)
  }
  put(dataAt, 'data')
  v.setUint32(dataAt + 4, bytes, true)
  let o = dataAt + 8
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const x = data[c][i]
      if (bits === 32) v.setFloat32(o, x, true)
      else if (bits === 16) v.setInt16(o, clampInt(Math.round(x * 32768), -32768, 32767), true)
      else v.setUint8(o, clampInt(Math.round(x * 128), -128, 127) + 128)
      o += bps
    }
  }
  return buf
}

const clampInt = (x: number, lo: number, hi: number) => (Number.isNaN(x) ? 0 : Math.min(hi, Math.max(lo, x)))

// The same range File > New and Convert Sample Type accept (MIN_RATE_HZ, MAX_RATE_HZ in new-waveform-model.ts).
const MIN_RATE_HZ = 6000
const MAX_RATE_HZ = 192000

/**
 * Whether a WAV decodes to audio that `encodeWav` writes back in the same format: 8 or 16-bit PCM or 32-bit float, in one
 * or two channels, that `decodeWav` reads. Other WAVs, such as 24-bit, four channels, or a rate it refuses, would change
 * on a save.
 */
export function wavSavesExactly(buf: ArrayBuffer): boolean {
  try {
    const { format, channels, bits } = readHeader(buf)
    const kept = (format === 1 && (bits === 8 || bits === 16)) || (format === 3 && bits === 32)
    return kept && (channels === 1 || channels === 2)
  } catch {
    return false
  }
}

interface WavHeader {
  view: DataView
  format: number
  channels: number
  sampleRate: number
  bits: number
  dataOffset: number
  dataBytes: number
}

/** The fmt and data chunks of a WAV that `decodeWav` can read. Throws with the reason for any other file. */
function readHeader(buf: ArrayBuffer): WavHeader {
  const v = new DataView(buf)
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
  if (buf.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file')

  let format = 0
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let blockAlign = 0
  let dataOffset = -1
  let dataBytes = 0
  let o = 12
  while (o + 8 <= buf.byteLength) {
    const id = tag(o)
    const size = v.getUint32(o + 4, true)
    const body = o + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.byteLength) throw new Error('Not a WAV file: fmt chunk is too short')
      format = v.getUint16(body, true)
      channels = v.getUint16(body + 2, true)
      sampleRate = v.getUint32(body + 4, true)
      blockAlign = v.getUint16(body + 12, true)
      bits = v.getUint16(body + 14, true)
      if (format === 0xfffe && size >= 26 && body + 26 <= buf.byteLength) format = v.getUint16(body + 24, true)
    } else if (id === 'data') {
      dataOffset = body
      dataBytes = Math.min(size, buf.byteLength - body)
      break
    }
    o = body + size + (size & 1)
  }
  if (!channels || dataOffset < 0) throw new Error('Not a WAV file: missing fmt or data chunk')

  if (sampleRate < MIN_RATE_HZ || sampleRate > MAX_RATE_HZ)
    throw new Error(`Unsupported WAV sample rate ${sampleRate} Hz: use ${MIN_RATE_HZ} to ${MAX_RATE_HZ} Hz`)
  sampleReader(v, format, bits)
  if (blockAlign !== (channels * bits) / 8)
    throw new Error(`Not a WAV file: block align ${blockAlign} doesn't match ${channels} channels of ${bits}-bit`)
  return { view: v, format, channels, sampleRate, bits, dataOffset, dataBytes }
}

// Reads PCM 8/16/24/32-bit and float 32/64-bit WAVs at their own rate. Keeps up to two channels.
// 8 and 16-bit PCM keep their depth; everything else is read as 32-bit float.
export function decodeWav(buf: ArrayBuffer): Audio {
  const { view, format, channels, sampleRate, bits, dataOffset, dataBytes } = readHeader(buf)
  const bps = bits / 8
  const read = sampleReader(view, format, bits)
  const frames = Math.floor(dataBytes / (bps * channels))
  const kept = Math.min(channels, 2) as 1 | 2
  const data = Array.from({ length: kept }, () => new Float32Array(frames))
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < kept; c++) data[c][f] = read(dataOffset + (f * channels + c) * bps)
  }
  const outBits: Bits = format === 1 && (bits === 8 || bits === 16) ? bits : 32
  return { format: { sampleRate, bits: outBits, channels: kept }, data }
}

/** Whether `buf` starts as a RIFF WAVE file, whatever it holds. */
const isRiffWave = (buf: ArrayBuffer): boolean =>
  buf.byteLength >= 12 &&
  String.fromCharCode(...new Uint8Array(buf, 0, 4)) === 'RIFF' &&
  String.fromCharCode(...new Uint8Array(buf, 8, 4)) === 'WAVE'

/**
 * Decodes with `decodeWav`, or with `fallback` for a file it can't read. When a WAV fails both, the error is
 * `decodeWav`'s, which says what in the file isn't supported.
 */
export async function decodeAudio(
  bytes: ArrayBuffer,
  fallback: (bytes: ArrayBuffer) => Promise<Audio>,
): Promise<Audio> {
  try {
    return decodeWav(bytes)
  } catch (wavError) {
    try {
      return await fallback(bytes)
    } catch (e) {
      throw isRiffWave(bytes) ? wavError : e
    }
  }
}

function sampleReader(v: DataView, format: number, bits: number): (o: number) => number {
  if (format === 3 && bits === 32) return (o) => v.getFloat32(o, true)
  if (format === 3 && bits === 64) return (o) => v.getFloat64(o, true)
  if (format === 1 && bits === 8) return (o) => (v.getUint8(o) - 128) / 128
  if (format === 1 && bits === 16) return (o) => v.getInt16(o, true) / 32768
  if (format === 1 && bits === 24)
    return (o) => ((v.getInt8(o + 2) << 16) | (v.getUint8(o + 1) << 8) | v.getUint8(o)) / 8388608
  if (format === 1 && bits === 32) return (o) => v.getInt32(o, true) / 2147483648
  throw new Error(`Unsupported WAV format ${format}, ${bits}-bit`)
}
