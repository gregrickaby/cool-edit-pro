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
  MAX_MAIN_DATA_BEGIN,
  SAMPLES_PER_FRAME,
  blockTypeSequence,
  encodeMp3,
  encodeMp3File,
  mp3RateHz,
  nextBlockType,
  packQuantizedFrame,
  packQuantizedStream,
  type QuantizedFrame,
  type QuantizedGranule,
} from '../../src/domain/mp3.ts'
import { resample } from '../../src/domain/resample.ts'
import { analyzeGranule, createChannelFilterbank } from '../../src/domain/mp3-filterbank.ts'
import { analyzePsy, createPsyResult, createPsyState } from '../../src/domain/mp3-psy.ts'
import { HUFFMAN_TABLES, MPEG1_RATES } from '../../src/domain/mp3-tables.ts'

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

test('CI has ffmpeg, so the decode tests run there', { skip: !process.env.CI }, () => {
  assert.ok(hasFfmpeg, 'ffmpeg is on PATH')
})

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

test('every granule fits its frame: each frame stays inside the bytes it may use', () => {
  // 32 kHz has the largest frames, so the 7680-bit decoder buffer caps its reservoir at 96 bytes, well under 511.
  for (const rateHz of [44100, 32000]) {
    const bytes = encodeMp3(makeAudio([noise(rateHz), noise(rateHz, 99)], rateHz))
    for (const f of readSideInfo(bytes, rateHz, 2)) {
      const bits = f.granules.reduce((sum, g) => sum + g.part23Bits, 0)
      assert.ok(f.mainDataBegin <= 511)
      assert.ok((f.mainDataBegin + f.size) * 8 <= 7680, `${rateHz} Hz frame fits the decoder buffer`)
      assert.ok(bits <= (f.size - 36 + f.mainDataBegin) * 8, `frame of ${f.size} bytes`)
    }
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
// ---- Side info, scalefactors, window switching and the bit reservoir ----

const LONG_EDGES_44100 = MPEG1_RATES.find((r) => r.rateHz === 44100)!.bands.long
const SHORT_EDGES_44100 = MPEG1_RATES.find((r) => r.rateHz === 44100)!.bands.short
/** The standard's `pretab`. */
const PRETAB = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 3, 2, 0]

interface GranuleInfo {
  part23Bits: number
  bigValues: number
  globalGain: number
  scalefacCompress: number
  /** 0 when window_switching_flag is clear. */
  blockType: number
  subblockGain: number[]
}

interface SideInfo {
  mainDataBegin: number
  size: number
  /** Granule-major: granule 0's channels, then granule 1's. */
  granules: GranuleInfo[]
}

/** Reads every audio frame's side info from a stream that starts with an Info frame. */
function readSideInfo(bytes: Uint8Array, rateHz: number, channels: number): SideInfo[] {
  const bitsAt = (from: number, count: number) => {
    let v = 0
    for (let i = 0; i < count; i++) v = v * 2 + ((bytes[(from + i) >> 3]! >> (7 - ((from + i) & 7))) & 1)
    return v
  }
  return walkFrames(bytes, rateHz, channels)
    .slice(1)
    .map((frame) => {
      const base = (frame.start + 4) * 8
      const granules: GranuleInfo[] = []
      for (let k = 0; k < 2 * channels; k++) {
        const at = base + 9 + (channels === 1 ? 5 : 3) + channels * 4 + k * 59
        const switched = bitsAt(at + 33, 1) === 1
        granules.push({
          part23Bits: bitsAt(at, 12),
          bigValues: bitsAt(at + 12, 9),
          globalGain: bitsAt(at + 21, 8),
          scalefacCompress: bitsAt(at + 29, 4),
          blockType: switched ? bitsAt(at + 34, 2) : 0,
          subblockGain: switched ? [0, 1, 2].map((w) => bitsAt(at + 34 + 2 + 1 + 10 + w * 3, 3)) : [0, 0, 0],
        })
      }
      return { mainDataBegin: bitsAt(base, 9), size: frame.size, granules }
    })
}

/** The block type of every granule in time order, from channel 0. */
function blockTypesOf(bytes: Uint8Array, rateHz: number, channels: number): number[] {
  return readSideInfo(bytes, rateHz, channels).flatMap((f) => [
    f.granules[0]!.blockType,
    f.granules[channels]!.blockType,
  ])
}

/** Every step of the sequence is one the standard allows: normal and stop go on to normal or start, start to short, short to short or stop. */
function assertLegalSequence(types: readonly number[], label: string) {
  const next: Record<number, number[]> = { 0: [0, 1], 1: [2], 2: [2, 3], 3: [0, 1] }
  for (let g = 1; g < types.length; g++) {
    assert.ok(
      next[types[g - 1]!]!.includes(types[g]!),
      `${label}: type ${types[g - 1]} then ${types[g]} at granule ${g}`,
    )
  }
}

/** Quiet noise with decaying noise bursts at the given sample positions: sharp attacks, like castanets. */
function castanet(length: number, onsets: readonly number[], bedLevel = 0.002): Float32Array {
  const bed = noise(length, 5).map((v) => v * bedLevel)
  const burst = noise(length, 77)
  for (const at of onsets) {
    for (let i = 0; i < 2000 && at + i < length; i++) bed[at + i]! += 0.8 * burst[at + i]! * Math.exp(-i / 300)
  }
  return bed
}

/** Mono granules for hand-built frames. */
function monoFrame(a: QuantizedGranule, b: QuantizedGranule, mainDataBegin = 0): QuantizedFrame {
  return { granules: [a, b], mainDataBegin }
}

function silentGranule(): QuantizedGranule {
  return {
    values: Array.from({ length: 576 }, () => 0),
    globalGain: 140,
    tables: [0, 0, 0],
    region0Count: 0,
    region1Count: 0,
    count1Table: 0,
  }
}

/** The same mono granule in three frames, decoded: the frames' output depends only on what the granule says. */
function decodeGranule(grain: QuantizedGranule): Float32Array {
  const frame = monoFrame(grain, silentGranule())
  return decode(packQuantizedStream(44100, [frame, frame, frame]))
}

/** Values in the first 20 long bands (up to line 418, so band 21 has no scalefactor to matter): mostly 1, some 2. */
function longValues(level: (band: number, line: number) => number): number[] {
  const values = Array.from({ length: 576 }, () => 0)
  for (let b = 0; b < 21; b++) {
    for (let i = LONG_EDGES_44100[b]!; i < LONG_EDGES_44100[b + 1]!; i++) {
      values[i] = (i % 3 === 0 ? -1 : 1) * level(b, i)
    }
  }
  return values
}

function longGranule(values: number[], extra: Partial<QuantizedGranule> = {}): QuantizedGranule {
  return { values, globalGain: 160, tables: [2, 2, 2], region0Count: 0, region1Count: 0, count1Table: 0, ...extra }
}

test('scalefactors lower a band by half a step each: sf k at gain + 2k decodes as sf 0', { skip: !hasFfmpeg }, () => {
  const values = longValues((_, i) => 1 + (i % 4 === 0 ? 1 : 0))
  const plain = decodeGranule(longGranule(values))
  assert.ok(plain.some((v) => v !== 0))
  for (const k of [1, 2, 3, 5, 7]) {
    const scaled = decodeGranule(
      longGranule(values, { globalGain: 160 + 2 * k, scalefactors: Array.from({ length: 21 }, () => k) }),
    )
    assert.deepEqual(scaled, plain, `scalefactor ${k}`)
  }
})

test('a scalefactor of 8 in the first group needs and gets the wider field', { skip: !hasFfmpeg }, () => {
  // A line of 8 (16 after the 4/3 power) at scalefactor 8 (a factor 2^-4) equals a line of 1.
  const base = longValues(() => 1)
  const loud = longValues((b) => (b === 1 || b === 4 || b === 9 ? 8 : 1))
  const sf = Array.from({ length: 21 }, (_, b) => (b === 1 || b === 4 || b === 9 ? 8 : 0))
  const tables: [number, number, number] = [13, 13, 13]
  const plain = decodeGranule(longGranule(base, { tables }))
  assert.ok(plain.some((v) => v !== 0))
  assert.deepEqual(decodeGranule(longGranule(loud, { tables, scalefactors: sf })), plain)
})

test('every scalefac_compress code reads its widths the way the standard says', { skip: !hasFfmpeg }, () => {
  const values = longValues(() => 1)
  const plain = decodeGranule(longGranule(values))
  for (let code = 0; code < 16; code++) {
    const scalefactors = Array.from({ length: 21 }, () => 0)
    const decoded = decodeGranule(longGranule(values, { scalefacCompress: code, scalefactors }))
    assert.deepEqual(decoded, plain, `code ${code}`)
  }
})

test(
  'preflag adds the standard pretab to the scalefactors and scalefac_scale doubles their step',
  { skip: !hasFfmpeg },
  () => {
    const values = longValues(() => 1)
    const none = Array.from({ length: 21 }, () => 0)
    const withPre = decodeGranule(longGranule(values, { preflag: 1, scalefactors: none, globalGain: 170 }))
    const explicit = decodeGranule(longGranule(values, { scalefactors: PRETAB.slice(0, 21), globalGain: 170 }))
    assert.ok(withPre.some((v) => v !== 0))
    assert.deepEqual(withPre, explicit)
    const small = Array.from({ length: 21 }, (_, b) => (b % 3) + 1)
    const doubled = small.map((s) => 2 * s)
    const scaled = decodeGranule(longGranule(values, { scalefacScale: 1, scalefactors: small, globalGain: 170 }))
    assert.deepEqual(scaled, decodeGranule(longGranule(values, { scalefactors: doubled, globalGain: 170 })))
  },
)

/** Short-block lines in bitstream order: per band, window 0's lines, then window 1's, then window 2's. */
function shortValues(level: (sfb: number, window: number, line: number) => number): number[] {
  const values = Array.from({ length: 576 }, () => 0)
  for (let sfb = 0; sfb < 13; sfb++) {
    const lo = SHORT_EDGES_44100[sfb]!
    const width = SHORT_EDGES_44100[sfb + 1]! - lo
    for (let w = 0; w < 3; w++) {
      for (let k = 0; k < width; k++) values[3 * lo + w * width + k] = (k % 2 ? -1 : 1) * level(sfb, w, k)
    }
  }
  return values
}

function shortGranule(values: number[], extra: Partial<QuantizedGranule> = {}): QuantizedGranule {
  return { ...longGranule(values, extra), blockType: 2 }
}

test('a short granule decodes, and its scalefactors work like the long ones', { skip: !hasFfmpeg }, () => {
  const values = shortValues((sfb, w, k) => (sfb < 12 ? 1 + ((sfb + w + k) % 2) : 0))
  const plain = decodeGranule(shortGranule(values))
  assert.ok(plain.some((v) => v !== 0))
  for (const k of [1, 3, 7]) {
    const scaled = decodeGranule(
      shortGranule(values, { globalGain: 160 + 2 * k, scalefactors: Array.from({ length: 36 }, () => k) }),
    )
    assert.deepEqual(scaled, plain, `short scalefactor ${k}`)
  }
})

test('subblock_gain lowers a window by 8 gain steps each, window by window', { skip: !hasFfmpeg }, () => {
  const values = shortValues((sfb, _w, k) => (sfb < 12 ? 1 + (k % 2) : 0))
  const plain = decodeGranule(shortGranule(values))
  for (const sbg of [1, 3, 7]) {
    const lowered = decodeGranule(shortGranule(values, { globalGain: 160 + 8 * sbg, subblockGain: [sbg, sbg, sbg] }))
    assert.deepEqual(lowered, plain, `subblock_gain ${sbg}`)
  }
  // Windows 1 and 2 at 16 steps above window 0: their lines are 8 times as large, so lines of 1 are 8 in the plain one.
  const mixed = shortValues((sfb, w) => (sfb < 12 ? 1 : 0) * (w === 0 ? 1 : 8))
  const wide = shortValues((sfb) => (sfb < 12 ? 1 : 0))
  const tables: [number, number, number] = [13, 13, 13]
  assert.deepEqual(
    decodeGranule(shortGranule(wide, { tables, globalGain: 176, subblockGain: [2, 0, 0] })),
    decodeGranule(shortGranule(mixed, { tables, globalGain: 160 })),
  )
})

test('the three short windows of a granule land 192 samples apart in time', { skip: !hasFfmpeg }, () => {
  const centroids = [0, 1, 2].map((window) => {
    const values = shortValues((sfb, w, k) => (sfb === 8 && w === window && k === 3 ? 6 : 0))
    const decoded = decodeGranule(shortGranule(values, { tables: [13, 13, 13] }))
    let weight = 0
    let moment = 0
    for (let i = 0; i < decoded.length; i++) {
      weight += decoded[i]! ** 2
      moment += i * decoded[i]! ** 2
    }
    assert.ok(weight > 0, `window ${window}`)
    return moment / weight
  })
  assert.ok(Math.abs(centroids[1]! - centroids[0]! - 192) < 40, `windows 0 and 1: ${centroids[1]! - centroids[0]!}`)
  assert.ok(Math.abs(centroids[2]! - centroids[1]! - 192) < 40, `windows 1 and 2: ${centroids[2]! - centroids[1]!}`)
})

test('a granule of each block type decodes, with long granules around it', { skip: !hasFfmpeg }, () => {
  const values = longValues(() => 1)
  for (const blockType of [1, 2, 3] as const) {
    const grain = { ...longGranule(values), blockType, tables: [2, 2, 0] as [number, number, number] }
    const decoded = decodeGranule(grain)
    assert.ok(
      decoded.some((v) => v !== 0),
      `type ${blockType}`,
    )
  }
})

test('main_data_begin lets a frame start in the unused bytes of the frame before it', { skip: !hasFfmpeg }, () => {
  // The first 400 lines at the largest value table 15 holds: over 300 bytes a granule, so two overrun the 605 a frame has.
  const values = Array.from({ length: 576 }, (_, i) => (i >= 400 ? 0 : i % 2 ? -15 : 15))
  const big = (table: number): QuantizedGranule => ({
    values,
    globalGain: 140,
    tables: [table, table, table],
    region0Count: 0,
    region1Count: 0,
    count1Table: 0,
  })
  const silent = monoFrame(silentGranule(), silentGranule())
  assert.throws(() => packQuantizedStream(44100, [silent, monoFrame(big(15), big(15)), silent]), /does not fit/)
  const at = (mainDataBegin: number, table = 15) =>
    decode(packQuantizedStream(44100, [silent, monoFrame(big(table), big(table), mainDataBegin), silent]))
  const reference = at(MAX_MAIN_DATA_BEGIN)
  assert.ok(reference.some((v) => v !== 0))
  assert.deepEqual(at(MAX_MAIN_DATA_BEGIN - 100), reference, 'starting 100 bytes later in the empty frame')
  assert.deepEqual(at(MAX_MAIN_DATA_BEGIN, 24), reference, 'a second table coding the same values')
  assert.throws(() => at(MAX_MAIN_DATA_BEGIN + 1), /main_data_begin is out of range/)
})

/** Ten granules of attack flags, true at the given indices. */
function attacks(...at: number[]): boolean[] {
  return Array.from({ length: 10 }, (_, g) => at.includes(g))
}

test('the block type sequence goes through start, short and stop around an attack', () => {
  assert.deepEqual(blockTypeSequence(attacks()), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(blockTypeSequence(attacks(4)), [0, 0, 0, 1, 2, 3, 0, 0, 0, 0])
  assert.deepEqual(blockTypeSequence(attacks(0)), [2, 3, 0, 0, 0, 0, 0, 0, 0, 0], 'attack in the first granule')
  assert.deepEqual(blockTypeSequence(attacks(9)), [0, 0, 0, 0, 0, 0, 0, 0, 1, 2], 'attack in the last granule')
  assert.deepEqual(blockTypeSequence(attacks(4, 5)), [0, 0, 0, 1, 2, 2, 3, 0, 0, 0], 'adjacent attacks')
  assert.deepEqual(blockTypeSequence(attacks(3, 5)), [0, 0, 1, 2, 2, 2, 3, 0, 0, 0], 'attacks one granule apart')
  assert.deepEqual(
    blockTypeSequence(attacks(3, 6)),
    [0, 0, 1, 2, 3, 1, 2, 3, 0, 0],
    'a stop may go straight to a start',
  )
  assert.deepEqual(blockTypeSequence([]), [])
})

test('every attack is short and every sequence is one the standard allows', () => {
  let s = 1
  for (let trial = 0; trial < 200; trial++) {
    const flags = Array.from({ length: 24 }, () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return s / 4294967296 < 0.2
    })
    const types = blockTypeSequence(flags)
    flags.forEach((a, g) => {
      if (a) assert.equal(types[g], 2, `trial ${trial} granule ${g}`)
    })
    assertLegalSequence(types, `trial ${trial}`)
    assert.equal(types[types.length - 1] === 1, false, 'the stream never ends on a start')
  }
})

test('a granule next to an attack is never long on the side of the short blocks', () => {
  assert.equal(nextBlockType(0, false, true), 1)
  assert.equal(nextBlockType(1, false, false), 2)
  assert.equal(nextBlockType(2, false, false), 3)
  assert.equal(nextBlockType(2, false, true), 2)
  assert.equal(nextBlockType(3, false, true), 1)
  assert.equal(nextBlockType(3, false, false), 0)
  assert.equal(nextBlockType(0, true, false), 2)
})

test('plain signals never switch to short blocks', { skip: !hasFfmpeg }, () => {
  const rateHz = 44100
  const length = rateHz * 3
  let phase = 0
  const sweep = Float32Array.from({ length }, (_, i) => {
    phase += (2 * Math.PI * 20 * 1000 ** (i / length)) / rateHz
    return 0.95 * Math.sin(phase)
  })
  const cases: Record<string, Float32Array[]> = {
    sine: [sine(1000, 3, rateHz), sine(1000, 3, rateHz)],
    music: [musicLike(5, rateHz, 1), musicLike(5, rateHz, 2)],
    noise: [noise(length, 21).map((v) => v * 0.3)],
    sweep: [sweep],
    silence: [new Float32Array(length)],
    quietTone: [sine(1000, 2, rateHz, 0.002)],
  }
  for (const [name, data] of Object.entries(cases)) {
    const types = blockTypesOf(encodeMp3(makeAudio(data, rateHz)), rateHz, data.length)
    assert.ok(types.length > 10)
    assert.ok(
      types.every((t) => t === 0),
      `${name}: ${types.filter((t) => t !== 0).length} switched granules`,
    )
  }
})

test('without block switching every granule stays long, whatever the signal does', () => {
  const data = castanet(44100, [10000, 25000])
  const types = blockTypesOf(encodeMp3(makeAudio([data], 44100), { blockSwitching: false }), 44100, 1)
  assert.ok(types.every((t) => t === 0))
  const switched = blockTypesOf(encodeMp3(makeAudio([data], 44100)), 44100, 1)
  assert.ok(switched.some((t) => t === 2))
})

test('castanets get short blocks in a legal sequence and the reservoir pays for them', { skip: !hasFfmpeg }, () => {
  const rateHz = 44100
  const length = rateHz * 3
  const onsets = [14000, 40000, 66000, 91000, 115000]
  const data = [
    castanet(length, onsets),
    castanet(
      length,
      onsets.map((n) => n + 40),
    ),
  ]
  const bytes = encodeMp3(makeAudio(data, rateHz))
  const decoded = decode(bytes)
  assert.equal(decoded.length, length * 2)
  // Noise bursts are the hardest input at 192 kbps: 9.4 dB here, 7 to 8 dB with long blocks only. Main data read
  // from the wrong bytes decodes as garbage near 0 dB, so the floor checks the reservoir layout by its output.
  for (let ch = 0; ch < 2; ch++) assert.ok(snrDb(data[ch]!, channelOf(decoded, 2, ch)) > 8, `channel ${ch}`)
  const frames = readSideInfo(bytes, rateHz, 2)
  const types = frames.flatMap((f) => [f.granules[0]!.blockType, f.granules[2]!.blockType])
  assertLegalSequence(types, 'castanet')
  for (const at of onsets) {
    const g = Math.floor(at / 576)
    assert.ok(types.slice(g, g + 3).includes(2), `onset at ${at}: ${types.slice(g - 1, g + 4).join('')}`)
  }
  assert.ok(types.filter((t) => t === 2).length <= 4 * onsets.length, 'short blocks stay near the attacks')
  // The reservoir: frames start in earlier frames' bytes, never beyond what the field holds, and a frame with a
  // short granule spends more than the bytes it brought itself.
  assert.ok(frames.some((f) => f.mainDataBegin > 0))
  let borrowed = 0
  frames.forEach((f, i) => {
    assert.ok(f.mainDataBegin <= 511)
    assert.ok((f.mainDataBegin + f.size) * 8 <= 7680, `frame ${i} fits the decoder buffer`)
    const bits = f.granules.reduce((sum, g) => sum + g.part23Bits, 0)
    assert.ok(bits <= (f.size - 36 + f.mainDataBegin) * 8, `frame ${i} keeps to the bytes it may use`)
    if (f.granules.some((g) => g.blockType === 2) && bits > (f.size - 36) * 8) borrowed++
  })
  assert.ok(borrowed > 0, 'a frame with short blocks drew on the reservoir')
})

test('onsets in the first and last granule and one granule apart code and decode', { skip: !hasFfmpeg }, () => {
  const rateHz = 44100
  const length = 30000
  // The first value is whether short blocks are expected: an onset in the first granule has no sound before it to
  // smear into, so the model does not ask for them there.
  const cases: Record<string, number[]> = {
    'first granule': [50],
    'second granule': [700],
    'granule boundary': [576 * 20 - 1],
    'just after a boundary': [576 * 20],
    mid: [576 * 20 + 288],
    'one granule apart': [576 * 15 + 100, 576 * 16 + 100],
    'two granules apart': [576 * 15 + 100, 576 * 17 + 100],
    'last granule': [length - 300],
    'very last samples': [length - 20],
  }
  for (const [name, onsets] of Object.entries(cases)) {
    const data = castanet(length, onsets)
    const bytes = encodeMp3(makeAudio([data], rateHz))
    const decoded = decode(bytes)
    assert.equal(decoded.length, length, name)
    const types = blockTypesOf(bytes, rateHz, 1)
    assertLegalSequence(types, name)
    if (name !== 'first granule') {
      for (const at of onsets) {
        const g = Math.floor(at / 576)
        assert.ok(
          types.slice(Math.max(0, g - 1), g + 4).includes(2),
          `${name}: onset at ${at}: ${types.slice(Math.max(0, g - 2), g + 5).join('')}`,
        )
      }
    }
    assert.ok(
      decoded.every((v) => Number.isFinite(v) && Math.abs(v) < 1.5),
      name,
    )
  }
})

test('short blocks cut the noise before an attack, at every position inside a granule', { skip: !hasFfmpeg }, () => {
  const rateHz = 44100
  const gainsDb: number[] = []
  // Onsets 48 samples apart across one granule and a half: the pre-echo between 768 and 192 samples before the onset,
  // with switching on against off.
  for (let at = 20000; at < 20000 + PRE_ECHO_SWEEP_SAMPLES; at += 48) {
    const data = castanet(rateHz, [at])
    const audio = makeAudio([data], rateHz)
    const on = decode(encodeMp3(audio))
    const off = decode(encodeMp3(audio, { blockSwitching: false }))
    const preEcho = (decoded: Float32Array) => {
      let sum = 0
      for (let i = at - 768; i < at - 192; i++) sum += (decoded[i]! - data[i]!) ** 2
      return Math.sqrt(sum / 576)
    }
    gainsDb.push(20 * Math.log10(preEcho(off) / preEcho(on)))
  }
  gainsDb.sort((a, b) => a - b)
  assert.ok(gainsDb[0]! > PRE_ECHO_MIN_DB, `worst position: ${gainsDb[0]!.toFixed(1)} dB`)
  assert.ok(gainsDb[gainsDb.length >> 1]! > PRE_ECHO_MEDIAN_DB, `median ${gainsDb[gainsDb.length >> 1]!.toFixed(1)} dB`)
})

/** Onset positions swept for the pre-echo test: a granule and a half. */
const PRE_ECHO_SWEEP_SAMPLES = 864
/** Short blocks lower the pre-echo at the worst onset position by at least this much. The worst case is an onset 0.2 to 0.4 of a granule past a boundary. */
const PRE_ECHO_MIN_DB = 4
/** The median onset position gains at least this much. */
const PRE_ECHO_MEDIAN_DB = 12

test(
  'the noise in every band stays within what the psychoacoustic model allows, on music-like audio',
  { skip: !hasFfmpeg },
  () => {
    const rateHz = 44100
    const input = musicLike(5, rateHz, 1)
    const other = musicLike(5, rateHz, 2)
    const decoded = channelOf(decode(encodeMp3(makeAudio([input, other], rateHz))), 2, 0)
    const error = Float64Array.from({ length: input.length }, (_, i) => decoded[i]! - input[i]!)
    const bank = createChannelFilterbank()
    const state = createPsyState(rateHz)
    const allowed = createPsyResult()
    const spectrum = new Float64Array(576)
    const ratios: number[] = []
    const granules = Math.floor(input.length / 576) - 2
    for (let g = 0; g < granules; g++) {
      analyzeGranule(bank, error, g * 576, 0, spectrum)
      analyzePsy(state, input, g * 576, allowed)
      if (g < 8) continue
      for (let b = 0; b < 21; b++) {
        let noiseEnergy = 0
        for (let i = LONG_EDGES_44100[b]!; i < LONG_EDGES_44100[b + 1]!; i++) noiseEnergy += spectrum[i]! ** 2
        ratios.push(noiseEnergy / allowed.allowedLong[b]!)
      }
    }
    ratios.sort((a, b) => a - b)
    const over = ratios.filter((r) => r > 1).length / ratios.length
    const median = 10 * Math.log10(ratios[Math.floor(ratios.length / 2)]!)
    const p95 = 10 * Math.log10(ratios[Math.floor(ratios.length * 0.95)]!)
    assert.ok(
      over < NMR_MAX_OVER_SHARE,
      `${(over * 100).toFixed(1)} % of bands over the allowance (median ${median.toFixed(1)} dB, 95th ${p95.toFixed(1)} dB)`,
    )
    assert.ok(median < NMR_MAX_MEDIAN_DB, `median ${median.toFixed(1)} dB`)
  },
)

/** At most this share of (granule, band) cells may carry more noise than the allowance. */
const NMR_MAX_OVER_SHARE = 0.02
/** The median band's noise is at least this far under its allowance. */
const NMR_MAX_MEDIAN_DB = -6

// Wall-clock budgets skip in CI, where shared runners and parallel test files make timing unreliable.
test('the encoder runs at more than 10 times real time', { skip: !!process.env.CI }, () => {
  const rateHz = 44100
  const seconds = 20
  const data = [
    musicLike(seconds, rateHz, 3),
    castanet(
      rateHz * seconds,
      Array.from({ length: 40 }, (_, i) => 5000 + i * 20000),
    ),
  ]
  const started = performance.now()
  encodeMp3(makeAudio(data, rateHz))
  const elapsed = (performance.now() - started) / 1000
  assert.ok(seconds / elapsed > 10, `${(seconds / elapsed).toFixed(1)} times real time`)
})

// ---- Files at any sample rate ----

/** The sample count the Info frame's tag promises: the audio frames' samples less the delay and padding. */
function taggedLength(bytes: Uint8Array, channels: number): number {
  const tag = readTag(bytes, channels)
  return tag.frames * SAMPLES_PER_FRAME - tag.delay - tag.padding
}

test('mp3RateHz picks the nearest supported rate in a whole ratio, else the nearest', () => {
  const table: [number, number][] = [
    [8000, 32000],
    [11025, 44100],
    [16000, 32000],
    [22050, 44100],
    [24000, 48000],
    [32000, 32000],
    [44100, 44100],
    [46000, 44100],
    [47000, 48000],
    [48000, 48000],
    [88200, 44100],
    [96000, 48000],
    [176400, 44100],
    [192000, 48000],
    [37800, 32000],
  ]
  for (const [from, to] of table) assert.equal(mp3RateHz(from), to, `${from} Hz`)
})

test('encodeMp3File resamples unsupported rates to the MP3 rate mp3RateHz picks', () => {
  for (const [fromHz, toHz] of [
    [22050, 44100],
    [88200, 44100],
    [96000, 48000],
  ] as const) {
    const tone = sine(1000, 0.5, fromHz)
    const bytes = encodeMp3File(makeAudio([tone, tone], fromHz))
    walkFrames(bytes, toHz, 2)
    const expected = resample(tone, { fromHz, toHz, quality: 400, prePost: true }).length
    assert.equal(taggedLength(bytes, 2), expected, `${fromHz} Hz`)
  }
})

test('encodeMp3File leaves a supported rate to encodeMp3', () => {
  const audio = makeAudio([sine(440, 0.3, 44100)], 44100)
  assert.deepEqual(encodeMp3File(audio), encodeMp3(audio))
})

test('encodeMp3File takes empty and mono input at an unsupported rate', () => {
  const empty = encodeMp3File(makeAudio([new Float32Array(0), new Float32Array(0)], 22050))
  assert.equal(readTag(empty, 2).id, 'Info')
  const mono = encodeMp3File(makeAudio([sine(500, 0.2, 22050)], 22050))
  walkFrames(mono, 44100, 1)
})
