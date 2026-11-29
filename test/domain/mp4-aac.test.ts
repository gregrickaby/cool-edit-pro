import assert from 'node:assert/strict'
import { test } from 'node:test'

import { muxM4a } from '../../src/domain/mp4-aac.ts'

interface Box {
  type: string
  start: number
  size: number
  body: Uint8Array
}

const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at)

function boxes(b: Uint8Array): Box[] {
  const out: Box[] = []
  let at = 0
  while (at < b.length) {
    const size = u32(b, at)
    out.push({
      type: String.fromCharCode(...b.slice(at + 4, at + 8)),
      start: at,
      size,
      body: b.slice(at + 8, at + size),
    })
    at += size
  }
  return out
}

function find(b: Uint8Array, ...path: string[]): Box {
  let cur = b
  let box: Box | undefined
  for (const t of path) {
    box = boxes(cur).find((x) => x.type === t)
    assert.ok(box, `missing ${t}`)
    cur = box.body
  }
  return box!
}

const asc = new Uint8Array([0x12, 0x10])
const frames = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6])]
const opts = {
  sampleRate: 44100,
  channels: 2 as const,
  totalFrames: 2500,
  primingFrames: 2112,
  config: asc,
  bitrate: 192000,
}

test('top level is ftyp, moov, mdat, with sizes that add up', () => {
  const out = muxM4a(frames, opts)
  const top = boxes(out)
  assert.deepEqual(
    top.map((b) => b.type),
    ['ftyp', 'moov', 'mdat'],
  )
  assert.equal(
    top.reduce((a, b) => a + b.size, 0),
    out.length,
  )
  assert.equal(String.fromCharCode(...top[0]!.body.slice(0, 4)), 'M4A ')
})

test('mdat holds the frames end to end, and stco points at them', () => {
  const out = muxM4a(frames, opts)
  const mdat = boxes(out).find((b) => b.type === 'mdat')!
  assert.deepEqual([...mdat.body], [1, 2, 3, 4, 5, 6])
  const stco = find(out, 'moov', 'trak', 'mdia', 'minf', 'stbl', 'stco')
  assert.equal(u32(stco.body, 4), 1)
  assert.equal(u32(stco.body, 8), mdat.start + 8)
})

test('stsz lists each frame size, stts counts 1024-sample frames, stsc is one chunk', () => {
  const out = muxM4a(frames, opts)
  const stbl = (t: string) => find(out, 'moov', 'trak', 'mdia', 'minf', 'stbl', t).body
  const stsz = stbl('stsz')
  assert.equal(u32(stsz, 4), 0)
  assert.equal(u32(stsz, 8), 3)
  assert.deepEqual([u32(stsz, 12), u32(stsz, 16), u32(stsz, 20)], [3, 2, 1])
  const stts = stbl('stts')
  assert.deepEqual([u32(stts, 4), u32(stts, 8), u32(stts, 12)], [1, 3, 1024])
  const stsc = stbl('stsc')
  assert.deepEqual([u32(stsc, 4), u32(stsc, 8), u32(stsc, 12), u32(stsc, 16)], [1, 1, 3, 1])
})

test('esds carries the AudioSpecificConfig', () => {
  const out = muxM4a(frames, opts)
  const stsd = find(out, 'moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd')
  const mp4a = boxes(stsd.body.slice(8))[0]!
  assert.equal(mp4a.type, 'mp4a')
  const v = new DataView(mp4a.body.buffer, mp4a.body.byteOffset)
  assert.equal(v.getUint16(16), 2)
  assert.equal(v.getUint16(18), 16)
  assert.equal(v.getUint16(24), 44100)
  const esds = boxes(mp4a.body.slice(28))[0]!
  assert.equal(esds.type, 'esds')
  const hex = [...esds.body].map((x) => x.toString(16).padStart(2, '0')).join('')
  assert.ok(hex.includes('05808080021210'), hex)
})

test('the edit list drops the priming and the padded end, and the track duration is the real length', () => {
  const out = muxM4a(frames, opts)
  const elst = find(out, 'moov', 'trak', 'edts', 'elst').body
  assert.equal(u32(elst, 4), 1)
  assert.equal(u32(elst, 8), 2500)
  assert.equal(u32(elst, 12), 2112)
  const mdhd = find(out, 'moov', 'trak', 'mdia', 'mdhd').body
  assert.equal(u32(mdhd, 12), 44100)
  assert.equal(u32(mdhd, 16), 3 * 1024)
})

test('rejects no frames and a missing config', () => {
  assert.throws(() => muxM4a([], opts), /no audio/)
  assert.throws(() => muxM4a(frames, { ...opts, config: new Uint8Array(0) }), /config/)
})
