import assert from 'node:assert/strict'
import { test } from 'node:test'

import { crc32Ogg, muxOggOpus } from '../../src/domain/ogg-opus.ts'

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.slice(at, at + n))

interface Page {
  flags: number
  granule: bigint
  serial: number
  seq: number
  segments: number[]
  body: Uint8Array
  crcOk: boolean
}

/** Splits an Ogg stream into pages and checks each one's CRC. */
function pages(b: Uint8Array): Page[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const out: Page[] = []
  let at = 0
  while (at < b.length) {
    assert.equal(ascii(b, at, 4), 'OggS')
    const n = b[at + 26]!
    const segments: number[] = []
    for (let i = 0; i < n; i++) segments.push(b[at + 27 + i]!)
    const size = segments.reduce((a, s) => a + s, 0)
    const end = at + 27 + n + size
    const copy = b.slice(at, end)
    new DataView(copy.buffer).setUint32(22, 0, true)
    out.push({
      flags: b[at + 5]!,
      granule: v.getBigUint64(at + 6, true),
      serial: v.getUint32(at + 14, true),
      seq: v.getUint32(at + 18, true),
      segments,
      body: b.slice(at + 27 + n, end),
      crcOk: crc32Ogg(copy) === v.getUint32(at + 22, true),
    })
    at = end
  }
  return out
}

test('crc32Ogg matches the known check value', () => {
  // CRC-32/BZIP2-style (poly 0x04C11DB7, no reflection, init 0, no xor) of "123456789" is 0x89A1897F.
  assert.equal(crc32Ogg(new TextEncoder().encode('123456789')), 0x89a1897f)
})

test('headers: OpusHead then OpusTags, then audio pages with growing sequence numbers', () => {
  const packets = Array.from({ length: 5 }, (_, i) => ({ data: new Uint8Array([i, i, i]), frames: 960 }))
  const out = muxOggOpus(packets, { channels: 2, inputRate: 44100, preSkip: 312, totalFrames: 4800 - 312 })
  const ps = pages(out)
  assert.ok(ps.every((p) => p.crcOk))
  assert.equal(ps[0]!.flags, 0x02)
  assert.equal(ps[0]!.granule, 0n)
  assert.equal(ascii(ps[0]!.body, 0, 8), 'OpusHead')
  const head = new DataView(ps[0]!.body.buffer, ps[0]!.body.byteOffset)
  assert.equal(ps[0]!.body[8], 1)
  assert.equal(ps[0]!.body[9], 2)
  assert.equal(head.getUint16(10, true), 312)
  assert.equal(head.getUint32(12, true), 44100)
  assert.equal(ps[0]!.body[18], 0)
  assert.equal(ascii(ps[1]!.body, 0, 8), 'OpusTags')
  assert.equal(ps[1]!.flags, 0)
  assert.deepEqual(
    ps.map((p) => p.seq),
    ps.map((_, i) => i),
  )
  assert.equal(new Set(ps.map((p) => p.serial)).size, 1)
})

test('the last page has the end flag and a granule that trims the pre-skip and the padded end', () => {
  const packets = Array.from({ length: 5 }, () => ({ data: new Uint8Array([1, 2]), frames: 960 }))
  const out = muxOggOpus(packets, { channels: 1, inputRate: 48000, preSkip: 312, totalFrames: 4000 })
  const ps = pages(out)
  const last = ps[ps.length - 1]!
  assert.equal(last.flags & 0x04, 0x04)
  assert.equal(last.granule, 312n + 4000n)
  assert.equal(
    ps.slice(0, -1).every((p) => (p.flags & 0x04) === 0),
    true,
  )
})

test('a granule never claims more frames than the packets hold', () => {
  const packets = [{ data: new Uint8Array([1]), frames: 960 }]
  const out = muxOggOpus(packets, { channels: 1, inputRate: 48000, preSkip: 312, totalFrames: 99999 })
  const last = pages(out).at(-1)!
  assert.equal(last.granule, 960n)
})

test('packets are laced: 255-byte runs end with a shorter segment, and 255 exactly gets a 0', () => {
  const big = new Uint8Array(600).fill(7)
  const exact = new Uint8Array(255).fill(8)
  const out = muxOggOpus(
    [
      { data: big, frames: 960 },
      { data: exact, frames: 960 },
    ],
    { channels: 1, inputRate: 48000, preSkip: 0, totalFrames: 1920 },
  )
  const audio = pages(out).slice(2)
  const segments = audio.flatMap((p) => p.segments)
  assert.deepEqual(segments, [255, 255, 90, 255, 0])
  const body = new Uint8Array(audio.flatMap((p) => Array.from(p.body)))
  assert.deepEqual(body.slice(0, 600), big)
  assert.deepEqual(body.slice(600), exact)
})

test('a page holds at most 255 segments, so many packets spread over pages', () => {
  const packets = Array.from({ length: 600 }, () => ({ data: new Uint8Array(10), frames: 960 }))
  const out = muxOggOpus(packets, { channels: 1, inputRate: 48000, preSkip: 0, totalFrames: 600 * 960 })
  const ps = pages(out)
  assert.ok(ps.length > 3)
  assert.ok(ps.every((p) => p.segments.length <= 255 && p.crcOk))
  const granules = ps.slice(2).map((p) => p.granule)
  assert.deepEqual(
    granules,
    granules.toSorted((a, b) => (a < b ? -1 : 1)),
  )
  assert.equal(ps.at(-1)!.granule, BigInt(600 * 960))
})

test('rejects no packets and bad channel counts', () => {
  assert.throws(() => muxOggOpus([], { channels: 1, inputRate: 48000, preSkip: 0, totalFrames: 0 }), /no audio/)
  assert.throws(
    () =>
      muxOggOpus([{ data: new Uint8Array(1), frames: 960 }], {
        channels: 3 as unknown as 1,
        inputRate: 48000,
        preSkip: 0,
        totalFrames: 1,
      }),
    /channels/,
  )
})
