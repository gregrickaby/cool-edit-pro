import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { Audio } from '../../src/domain/audio.ts'
import {
  DECODER_DELAY_SAMPLES,
  ENCODER_DELAY_SAMPLES,
  SAMPLES_PER_FRAME,
  encodeMp3,
  packQuantizedFrame,
  type QuantizedGranule,
} from '../../src/domain/mp3.ts'
import { HUFFMAN_TABLES } from '../../src/domain/mp3-tables.ts'

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

function sine(hz: number, seconds: number, rateHz: number, amplitude = 0.5): Float32Array {
  return Float32Array.from(
    { length: Math.round(seconds * rateHz) },
    (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / rateHz),
  )
}

function makeAudio(data: Float32Array[], sampleRate: number): Audio {
  return { format: { sampleRate, bits: 32, channels: data.length as 1 | 2 }, data }
}

/** Deterministic noise in [-1, 1). */
function noise(length: number, seed = 11): Float32Array {
  let s = seed
  return Float32Array.from({ length }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2147483648 - 1
  })
}

/** A few decaying partials, a slow tremolo and a little noise: a stand-in for music. */
function musicLike(seconds: number, rateHz: number, seed = 5): Float32Array {
  const hiss = noise(Math.round(seconds * rateHz), seed)
  const partials = [220, 440, 660, 1320, 2750, 5200, 9100]
  return Float32Array.from({ length: hiss.length }, (_, i) => {
    const t = i / rateHz
    let v = 0
    partials.forEach((hz, k) => {
      v += (0.25 / (k + 1)) * Math.sin(2 * Math.PI * hz * t + k)
    })
    return v * (0.7 + 0.3 * Math.sin(2 * Math.PI * 3 * t)) + 0.01 * hiss[i]!
  })
}

interface FrameInfo {
  start: number
  size: number
  padding: number
}

/** Walks the stream frame by frame, checking every header against 192 kbps MPEG-1 Layer III. */
function walkFrames(bytes: Uint8Array, rateHz: number, channels: number): FrameInfo[] {
  const rateCode = { 44100: 0, 48000: 1, 32000: 2 }[rateHz]!
  const frames: FrameInfo[] = []
  let at = 0
  while (at < bytes.length) {
    assert.equal(bytes[at], 0xff, `sync at ${at}`)
    assert.equal(bytes[at + 1]! & 0xfe, 0xfa, 'MPEG-1 layer III, no CRC')
    assert.equal(bytes[at + 2]! >> 4, 11, '192 kbps')
    assert.equal((bytes[at + 2]! >> 2) & 3, rateCode, 'sample rate code')
    assert.equal(bytes[at + 2]! & 1, 0, 'private bit')
    assert.equal(bytes[at + 3]! >> 6, channels === 1 ? 3 : 0, 'channel mode')
    assert.equal(bytes[at + 3]! & 0x3f, 0, 'no mode extension, copyright, original or emphasis')
    const padding = (bytes[at + 2]! >> 1) & 1
    const size = Math.floor((144 * 192000) / rateHz) + padding
    frames.push({ start: at, size, padding })
    at += size
  }
  assert.equal(at, bytes.length)
  return frames
}

/** CRC-16 with the reflected polynomial 0xA001 and zero start, bit by bit, as the LAME tag uses. */
function crc16(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0
  for (let i = from; i < to; i++) {
    crc ^= bytes[i]!
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1
  }
  return crc
}

/** The Info frame's fields, found by their fixed offsets for the given channel count. */
function readTag(bytes: Uint8Array, channels: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const xing = 4 + (channels === 1 ? 17 : 32)
  const lame = xing + 120
  return {
    id: new TextDecoder().decode(bytes.subarray(xing, xing + 4)),
    flags: view.getUint32(xing + 4),
    frames: view.getUint32(xing + 8),
    bytes: view.getUint32(xing + 12),
    toc: bytes.subarray(xing + 16, xing + 116),
    version: new TextDecoder().decode(bytes.subarray(lame, lame + 9)),
    bitrate: bytes[lame + 20]!,
    delay: (bytes[lame + 21]! << 4) | (bytes[lame + 22]! >> 4),
    padding: ((bytes[lame + 22]! & 15) << 8) | bytes[lame + 23]!,
    musicBytes: view.getUint32(lame + 28),
    musicCrc: view.getUint16(lame + 32),
    tagCrc: view.getUint16(lame + 34),
    tagCrcAt: lame + 34,
  }
}

test('1 s of 1 kHz stereo at 44.1 kHz gives valid frames and an Info frame', () => {
  const tone = sine(1000, 1, 44100)
  const bytes = encodeMp3(makeAudio([tone, tone], 44100))
  const frames = walkFrames(bytes, 44100, 2)
  assert.ok(frames.length > 2)
  const tag = readTag(bytes, 2)
  assert.equal(tag.id, 'Info')
  assert.equal(tag.frames, frames.length - 1)
  assert.equal(tag.bytes, bytes.length)
})

test('frame sizes follow the 192 kbps slot sequence and the file averages exactly 192 kbps', () => {
  for (const rateHz of [44100, 48000, 32000]) {
    const bytes = encodeMp3(makeAudio([sine(440, 3, rateHz)], rateHz))
    const frames = walkFrames(bytes, rateHz, 1)
    assert.equal(bytes.length, Math.floor((frames.length * 144 * 192000) / rateHz))
    frames.forEach((f, i) => {
      const expected = Math.floor(((i + 1) * 144 * 192000) / rateHz) - Math.floor((i * 144 * 192000) / rateHz)
      assert.equal(f.size, expected, `frame ${i} at ${rateHz}`)
    })
    const padded = frames.filter((f) => f.padding === 1).length
    if (rateHz === 44100) assert.ok(padded > 0 && padded < frames.length)
    else assert.equal(padded, 0, 'whole-byte frames at 48 and 32 kHz never pad')
  }
})

test('the tag carries delay, padding, music length and valid CRCs', () => {
  for (const [rateHz, channels] of [
    [44100, 2],
    [48000, 1],
    [32000, 2],
  ] as const) {
    const length = 30000
    const data = Array.from({ length: channels }, (_, c) => musicLike(length / rateHz, rateHz, 3 + c))
    const bytes = encodeMp3(makeAudio(data, rateHz))
    const frames = walkFrames(bytes, rateHz, channels)
    const tag = readTag(bytes, channels)
    assert.equal(tag.version, 'LAME3.100')
    assert.equal(tag.bitrate, 192)
    assert.equal(tag.delay, ENCODER_DELAY_SAMPLES)
    assert.equal(tag.padding, (frames.length - 1) * SAMPLES_PER_FRAME - ENCODER_DELAY_SAMPLES - data[0]!.length)
    assert.ok(tag.padding >= DECODER_DELAY_SAMPLES)
    assert.equal(tag.musicBytes, bytes.length)
    assert.equal(tag.musicCrc, crc16(bytes, frames[1]!.start, bytes.length))
    assert.equal(tag.tagCrc, crc16(bytes, 0, tag.tagCrcAt))
    assert.equal(tag.flags, 0x0f)
  }
})

test('the crc used for the tag is CRC-16/ARC', () => {
  assert.equal(crc16(new TextEncoder().encode('123456789'), 0, 9), 0xbb3d)
})

test('the TOC rises with the byte position of the stream', () => {
  const bytes = encodeMp3(makeAudio([musicLike(4, 44100)], 44100))
  const { toc } = readTag(bytes, 1)
  assert.equal(toc[0], 0)
  for (let i = 1; i < 100; i++) assert.ok(toc[i]! >= toc[i - 1]!, `entry ${i}`)
  assert.ok(toc[99]! > 200)
  const middle = toc[50]! / 256
  assert.ok(Math.abs(middle - 0.5) < 0.03, `entry 50 is ${middle}`)
})

test('zero-length audio is just an Info frame with no audio frames', () => {
  const bytes = encodeMp3(makeAudio([new Float32Array(0)], 44100))
  const frames = walkFrames(bytes, 44100, 1)
  assert.equal(frames.length, 1)
  const tag = readTag(bytes, 1)
  assert.equal(tag.frames, 0)
  assert.equal(tag.bytes, bytes.length)
  assert.equal(tag.delay, 0)
  assert.equal(tag.padding, 0)
})

test('audio shorter than a frame still covers its length and the decoder delay', () => {
  for (const length of [1, 100, 1151, 1152, 1153]) {
    const bytes = encodeMp3(makeAudio([sine(1000, 1, 44100).subarray(0, length)], 44100))
    const frames = walkFrames(bytes, 44100, 1)
    const tag = readTag(bytes, 1)
    assert.equal(tag.frames, frames.length - 1)
    assert.ok(tag.padding >= DECODER_DELAY_SAMPLES, `length ${length}`)
    assert.ok(tag.padding < DECODER_DELAY_SAMPLES + SAMPLES_PER_FRAME)
    assert.equal(tag.delay + tag.padding + length, tag.frames * SAMPLES_PER_FRAME)
  }
})

test('other sample rates and more than two channels are refused', () => {
  for (const rateHz of [8000, 22050, 24000, 96000]) {
    assert.throws(
      () => encodeMp3(makeAudio([sine(440, 0.1, rateHz)], rateHz)),
      /MP3 export needs a 32, 44\.1 or 48 kHz file/,
    )
  }
  const three = {
    format: { sampleRate: 44100, bits: 32, channels: 2 },
    data: [noise(100), noise(100), noise(100)],
  } as Audio
  assert.throws(() => encodeMp3(three), /one or two channels/)
})

test('silence, full scale, clipped and non-finite input all give valid streams', () => {
  const length = 20000
  const cases: Record<string, Float32Array> = {
    silence: new Float32Array(length),
    fullScale: Float32Array.from({ length }, (_, i) => (i % 40 < 20 ? 1 : -1)),
    clipped: Float32Array.from({ length }, (_, i) => 5 * Math.sin((2 * Math.PI * 300 * i) / 44100)),
    noise: noise(length),
  }
  for (const [name, data] of Object.entries(cases)) {
    const bytes = encodeMp3(makeAudio([data, data], 44100))
    walkFrames(bytes, 44100, 2)
    assert.ok(bytes.length > 626, name)
  }
})

test('NaN becomes silence and infinities clip to full scale', () => {
  const base = sine(500, 0.3, 44100)
  const dirty = base.slice()
  const zeroed = base.slice()
  const clipped = base.slice()
  const wide = base.slice()
  dirty[100] = Number.NaN
  zeroed[100] = 0
  assert.deepEqual(encodeMp3(makeAudio([dirty], 44100)), encodeMp3(makeAudio([zeroed], 44100)))
  clipped[200] = 1
  wide[200] = Number.POSITIVE_INFINITY
  assert.deepEqual(encodeMp3(makeAudio([wide], 44100)), encodeMp3(makeAudio([clipped], 44100)))
  clipped[300] = 1
  wide[300] = 7
  clipped[301] = -1
  wide[301] = Number.NEGATIVE_INFINITY
  assert.deepEqual(encodeMp3(makeAudio([wide], 44100)), encodeMp3(makeAudio([clipped], 44100)))
})

test('every granule fits its frame: each frame stays inside its byte count', () => {
  const bytes = encodeMp3(makeAudio([noise(44100), noise(44100, 99)], 44100))
  const frames = walkFrames(bytes, 44100, 2)
  for (const f of frames.slice(1)) {
    const side = f.start + 4
    // part2_3_length of the four granules: bits 12 of each 59-bit granule block after the 20-bit prefix in stereo.
    let bits = 0
    for (let g = 0; g < 4; g++) {
      const bit = 20 + g * 59
      const value = (bytes[side + (bit >> 3)]! << 8) | bytes[side + (bit >> 3) + 1]!
      const shift = 16 - (bit & 7) - 12
      bits += (value >> shift) & 0xfff
    }
    assert.ok(bits <= (f.size - 36) * 8, `frame at ${f.start}`)
  }
})

test('a frame packed by hand reports a quantised frame that is too big', () => {
  const values = Array.from({ length: 576 }, (_, i) => (i % 2 ? 1 : -1) * 15)
  const big: QuantizedGranule = {
    values,
    globalGain: 150,
    tables: [13, 13, 13],
    region0Count: 0,
    region1Count: 0,
    count1Table: 0,
  }
  assert.throws(() => packQuantizedFrame(44100, [big, big]), /does not fit/)
})

// ---- Tests that decode with ffmpeg ----

/** Writes the stream to a temp file, decodes it with ffmpeg and returns interleaved 32-bit float samples. */
function decode(bytes: Uint8Array): Float32Array {
  const dir = mkdtempSync(join(tmpdir(), 'mp3-test-'))
  try {
    const file = join(dir, 'x.mp3')
    writeFileSync(file, bytes)
    const run = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-'], { maxBuffer: 1 << 30 })
    assert.equal(run.stderr.toString(), '', 'ffmpeg reports no errors')
    assert.equal(run.status, 0)
    const out = run.stdout
    return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.length))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** One channel of an interleaved decode. */
function channelOf(decoded: Float32Array, channels: number, channel: number): Float32Array {
  return Float32Array.from({ length: decoded.length / channels }, (_, i) => decoded[i * channels + channel]!)
}

function rms(x: ArrayLike<number>, from: number, to: number): number {
  let sum = 0
  for (let i = from; i < to; i++) sum += x[i]! ** 2
  return Math.sqrt(sum / (to - from))
}

/** Signal-to-noise ratio in dB of `decoded` against `input` over the interior, skipping the edges. */
function snrDb(input: Float32Array, decoded: Float32Array, edge = 2000): number {
  let signal = 0
  let error = 0
  for (let i = edge; i < input.length - edge; i++) {
    signal += input[i]! ** 2
    error += (decoded[i]! - input[i]!) ** 2
  }
  return 10 * Math.log10(signal / error)
}

test(
  'the delay is 528: an impulse lands 528 samples late when the decoder trims only its own delay',
  { skip: !hasFfmpeg },
  () => {
    for (const rateHz of [44100, 48000, 32000]) {
      const at = 6000
      const impulse = new Float32Array(20000)
      impulse[at] = 0.8
      const bytes = encodeMp3(makeAudio([impulse], rateHz))
      const tag = readTag(bytes, 1)
      // With the tag's delay and padding zeroed the decoder removes only its own 529 samples.
      const lame = 4 + 17 + 120
      bytes[lame + 21] = 0
      bytes[lame + 22] = 0
      bytes[lame + 23] = 0
      const decoded = decode(bytes)
      let peak = 0
      for (let i = 0; i < decoded.length; i++) if (Math.abs(decoded[i]!) > Math.abs(decoded[peak]!)) peak = i
      assert.equal(peak - at, tag.delay, `${rateHz} Hz`)
      assert.equal(tag.delay, 528)
    }
  },
)

test('ffmpeg decodes without errors to the input length, aligned at lag 0', { skip: !hasFfmpeg }, () => {
  for (const [rateHz, channels] of [
    [44100, 2],
    [48000, 1],
    [32000, 2],
  ] as const) {
    const data = Array.from({ length: channels }, (_, c) => musicLike(2, rateHz, 7 + c))
    const decoded = decode(encodeMp3(makeAudio(data, rateHz)))
    assert.equal(decoded.length, data[0]!.length * channels, `${rateHz} Hz length`)
    const left = channelOf(decoded, channels, 0)
    let bestLag = 0
    let best = -Infinity
    for (let lag = -64; lag <= 64; lag++) {
      let sum = 0
      for (let i = 2000; i < left.length - 2000; i++) sum += left[i + lag]! * data[0]![i]!
      if (sum > best) {
        best = sum
        bestLag = lag
      }
    }
    assert.equal(bestLag, 0, `${rateHz} Hz`)
  }
})

test('a tone decodes at its own level in odd and even subbands, mono and stereo', { skip: !hasFfmpeg }, () => {
  // Each subband is 689 Hz wide at 44.1 kHz: 1 kHz is band 1 (odd), 2 kHz band 2 (even), 5 kHz band 7, 8 kHz band 11.
  for (const [rateHz, channels] of [
    [44100, 2],
    [48000, 1],
    [32000, 1],
  ] as const) {
    for (const hz of [150, 1000, 2000, 5000, 8000, 12345]) {
      const tone = sine(hz, 1, rateHz, 0.4)
      const decoded = decode(encodeMp3(makeAudio(Array(channels).fill(tone), rateHz)))
      const out = channelOf(decoded, channels, 0)
      const gainDb = 20 * Math.log10(rms(out, 4000, out.length - 4000) / rms(tone, 4000, tone.length - 4000))
      assert.ok(Math.abs(gainDb) < 0.5, `${hz} Hz at ${rateHz} Hz: ${gainDb.toFixed(3)} dB`)
    }
  }
})

test('a very quiet tone still decodes at its own level', { skip: !hasFfmpeg }, () => {
  for (const hz of [1000, 2000, 7000]) {
    const tone = sine(hz, 1, 44100, 0.002)
    const out = channelOf(decode(encodeMp3(makeAudio([tone], 44100))), 1, 0)
    const gainDb = 20 * Math.log10(rms(out, 4000, out.length - 4000) / rms(tone, 4000, tone.length - 4000))
    assert.ok(Math.abs(gainDb) < 0.5, `${hz} Hz: ${gainDb.toFixed(3)} dB`)
  }
})

/**
 * The music-like signal carries a white component 31 dB below its level. With flat scalefactors the quantiser
 * noise is white too, and 96 kbit/s a channel buys about 33 dB against that floor, so 30 leaves 3 dB of headroom.
 */
const MUSIC_SNR_FLOOR_DB = 30
/** A sweep is sparse in frequency, so nearly all of the bit budget goes to the line it sits on: 79 dB measured. */
const SWEEP_SNR_FLOOR_DB = 70

test('music-like audio decodes above the SNR floor', { skip: !hasFfmpeg }, () => {
  const data = [musicLike(5, 44100, 1), musicLike(5, 44100, 2)]
  const decoded = decode(encodeMp3(makeAudio(data, 44100)))
  for (let c = 0; c < 2; c++) {
    const snr = snrDb(data[c]!, channelOf(decoded, 2, c))
    assert.ok(snr > MUSIC_SNR_FLOOR_DB, `channel ${c}: ${snr.toFixed(1)} dB`)
  }
})

test('white noise holds the same quality through the whole file', { skip: !hasFfmpeg }, () => {
  // The hardest content for the rate loop: every granule is near its budget, so a granule that overruns or a
  // misjudged bit count shows up as a block far below the average.
  const rateHz = 44100
  const x = noise(rateHz * 3, 21).map((v) => v * 0.3)
  const decoded = decode(encodeMp3(makeAudio([x], rateHz)))
  assert.equal(decoded.length, x.length)
  for (let from = 2000; from + 4410 < x.length - 2000; from += 4410) {
    const snr = snrDb(x.subarray(from, from + 4410), decoded.subarray(from, from + 4410), 0)
    assert.ok(snr > 17, `block at ${from}: ${snr.toFixed(1)} dB`)
  }
})

test('a full-scale sweep from 20 Hz to 20 kHz decodes with no errors and the right level', { skip: !hasFfmpeg }, () => {
  const rateHz = 44100
  const length = rateHz * 4
  let phase = 0
  const sweep = Float32Array.from({ length }, (_, i) => {
    const hz = 20 * 1000 ** (i / length)
    phase += (2 * Math.PI * hz) / rateHz
    return 0.95 * Math.sin(phase)
  })
  const decoded = decode(encodeMp3(makeAudio([sweep], rateHz)))
  assert.equal(decoded.length, length)
  const snr = snrDb(sweep, decoded, 3000)
  assert.ok(snr > SWEEP_SNR_FLOOR_DB, `${snr.toFixed(1)} dB`)
})

/** Granule values for a table: every (x, y) pair of its range, signs alternating, then zeros. */
function allPairs(size: number): number[] {
  const values = Array.from({ length: 576 }, () => 0)
  let at = 0
  let sign = 1
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      values[at++] = sign * x
      values[at++] = -sign * y
      sign = -sign
    }
  }
  return values
}

/** Three identical mono frames: their decode depends only on the quantised values, never on the tables chosen. */
function decodeFrame(
  values: number[],
  tables: [number, number, number],
  region0Count = 0,
  region1Count = 0,
  count1Table: 0 | 1 = 0,
) {
  const grain: QuantizedGranule = { values, globalGain: 140, tables, region0Count, region1Count, count1Table }
  const silent: QuantizedGranule = { ...grain, values: Array.from({ length: 576 }, () => 0), tables: [0, 0, 0] }
  const frame = packQuantizedFrame(44100, [grain, silent])
  const stream = new Uint8Array(frame.length * 3)
  for (let i = 0; i < 3; i++) stream.set(frame, i * frame.length)
  return decode(stream)
}

test(
  'every table decodes every entry to the same samples as another table coding the same values',
  { skip: !hasFfmpeg },
  () => {
    // A wrong code or length in any one entry breaks that table's decode but not the others', so comparing tables
    // that were parsed independently checks each entry without a second copy of the standard.
    const references = [13, 15, 16, 24]
    HUFFMAN_TABLES.forEach((table, t) => {
      if (!table || t === 0) return
      const size = Math.min(table.size, 16)
      if (t > 16 && t !== 24) return
      const values = allPairs(size)
      const own = decodeFrame(values, [t, t, t])
      assert.ok(own.some((v) => v !== 0))
      for (const ref of references) {
        if (ref === t || HUFFMAN_TABLES[ref]!.size < size) continue
        assert.deepEqual(own, decodeFrame(values, [ref, ref, ref]), `table ${t} against table ${ref}`)
      }
    })
  },
)

test('the escape tables decode every linbits width, including the largest value', { skip: !hasFfmpeg }, () => {
  for (let t = 16; t < 32; t++) {
    const { linbits } = HUFFMAN_TABLES[t]!
    const top = 15 + 2 ** linbits - 1
    const picks = [0, 1, 2, 7, 14, 15, 16, 15 + ((2 ** linbits) >> 1), top]
    const values = Array.from({ length: 576 }, () => 0)
    let at = 0
    let sign = 1
    for (const x of picks) {
      for (const y of picks) {
        values[at++] = sign * x
        values[at++] = -sign * y
        sign = -sign
      }
    }
    const own = decodeFrame(values, [t, t, t])
    assert.ok(own.some((v) => v !== 0))
    // Table 31 and table 23 both reach 8206 and have separate code sets.
    const ref = t === 31 ? 23 : 31
    assert.deepEqual(own, decodeFrame(values, [ref, ref, ref]), `table ${t}`)
  }
})

test('the three regions may use different tables', { skip: !hasFfmpeg }, () => {
  const values = Array.from({ length: 576 }, () => 0)
  for (let i = 0; i < 300; i++) values[i] = (i % 3 === 0 ? -1 : 1) * (i < 20 ? 1 + ((i * 7) % 3) : 1 + ((i * 7) % 5))
  // Region 0 covers bands 0..4, region 1 bands 5..9, region 2 the rest up to big_values.
  const mixed = decodeFrame(values, [5, 7, 9], 4, 4)
  assert.deepEqual(mixed, decodeFrame(values, [13, 13, 13], 4, 4))
  assert.deepEqual(mixed, decodeFrame(values, [16, 24, 15], 2, 6))
})

test('count1 table A and table B decode the same quadruples', { skip: !hasFfmpeg }, () => {
  const values = Array.from({ length: 576 }, () => 0)
  for (let pattern = 0; pattern < 16; pattern++) {
    for (let k = 0; k < 4; k++) values[pattern * 4 + k] = pattern & (8 >> k) ? (k % 2 ? -1 : 1) : 0
  }
  const a = decodeFrame(values, [0, 0, 0], 0, 0, 0)
  assert.ok(a.some((v) => v !== 0))
  assert.deepEqual(a, decodeFrame(values, [0, 0, 0], 0, 0, 1))
})

test('big values and count1 quadruples together decode the same as one table all the way', { skip: !hasFfmpeg }, () => {
  const values = Array.from({ length: 576 }, () => 0)
  for (let i = 0; i < 40; i++) values[i] = (i % 2 ? -1 : 1) * (2 + (i % 4))
  for (let i = 40; i < 200; i++) values[i] = ((i * 5) % 7 < 3 ? 1 : 0) * (i % 3 ? 1 : -1)
  const split = decodeFrame(values, [7, 7, 7], 0, 0, 0)
  assert.ok(split.some((v) => v !== 0))
  assert.deepEqual(split, decodeFrame(values, [16, 24, 13], 3, 3, 1))
})

test('mono and stereo encode the same tone to the same level per channel', { skip: !hasFfmpeg }, () => {
  const tone = sine(3000, 1, 44100, 0.3)
  const mono = channelOf(decode(encodeMp3(makeAudio([tone], 44100))), 1, 0)
  const stereo = decode(encodeMp3(makeAudio([tone, tone], 44100)))
  const left = channelOf(stereo, 2, 0)
  const right = channelOf(stereo, 2, 1)
  const reference = rms(mono, 4000, mono.length - 4000)
  assert.ok(Math.abs(20 * Math.log10(rms(left, 4000, left.length - 4000) / reference)) < 0.1)
  assert.ok(Math.abs(20 * Math.log10(rms(right, 4000, right.length - 4000) / reference)) < 0.1)
})
