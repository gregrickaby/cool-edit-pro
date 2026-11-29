// An Ogg Opus file (RFC 7845) from the packets an Opus encoder produced. Pure bytes, so it runs in Node tests.

/** One Opus packet and the frames it holds at 48 kHz. */
export interface OpusPacket {
  data: Uint8Array
  frames: number
}

export interface OggOpusOptions {
  channels: 1 | 2
  /** The rate of the audio before encoding. Only informational in the header. */
  inputRate: number
  /** Frames the decoder drops from the start. */
  preSkip: number
  /** Frames of real audio at 48 kHz, so the decoder drops the encoder's padding at the end. */
  totalFrames: number
}

const OGG_POLY = 0x04c11db7
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ OGG_POLY : r << 1
    t[i] = r >>> 0
  }
  return t
})()

/** Ogg's CRC-32: polynomial 0x04C11DB7, no reflection, start 0, no final xor. */
export function crc32Ogg(bytes: Uint8Array): number {
  let crc = 0
  for (const b of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 0xff]!) >>> 0
  return crc
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const MAX_SEGMENTS = 255
const VENDOR = 'cool-edit-pro'

function lacing(length: number): number[] {
  const out = Array.from({ length: Math.floor(length / 255) }, () => 255)
  out.push(length % 255)
  return out
}

function page(
  flags: number,
  granule: bigint,
  serial: number,
  seq: number,
  segments: number[],
  body: Uint8Array[],
): Uint8Array {
  const size = body.reduce((a, b) => a + b.length, 0)
  const out = new Uint8Array(27 + segments.length + size)
  const v = new DataView(out.buffer)
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags])
  v.setBigUint64(6, granule, true)
  v.setUint32(14, serial, true)
  v.setUint32(18, seq, true)
  out[26] = segments.length
  out.set(segments, 27)
  let at = 27 + segments.length
  for (const b of body) {
    out.set(b, at)
    at += b.length
  }
  v.setUint32(22, crc32Ogg(out), true)
  return out
}

/** Builds an Ogg Opus stream. The last page's granule position is `preSkip + totalFrames`, capped at what the packets hold. */
export function muxOggOpus(packets: readonly OpusPacket[], o: OggOpusOptions): Uint8Array {
  if (packets.length === 0) throw new Error('There is no audio to encode.')
  if (o.channels !== 1 && o.channels !== 2) throw new Error('Opus export needs 1 or 2 channels.')
  const serial = 0x43455031
  const head = new Uint8Array(19)
  head.set(ascii('OpusHead'))
  const hv = new DataView(head.buffer)
  head[8] = 1
  head[9] = o.channels
  hv.setUint16(10, o.preSkip, true)
  hv.setUint32(12, o.inputRate, true)
  const vendor = ascii(VENDOR)
  const tags = new Uint8Array(8 + 4 + vendor.length + 4)
  tags.set(ascii('OpusTags'))
  const tv = new DataView(tags.buffer)
  tv.setUint32(8, vendor.length, true)
  tags.set(vendor, 12)

  const out: Uint8Array[] = [
    page(0x02, 0n, serial, 0, [head.length], [head]),
    page(0, 0n, serial, 1, [tags.length], [tags]),
  ]
  let seq = 2
  let segments: number[] = []
  let body: Uint8Array[] = []
  let total = 0
  let pageEnd = 0
  const flush = (last: boolean) => {
    let granule = BigInt(pageEnd)
    if (last) granule = BigInt(Math.min(pageEnd, o.preSkip + o.totalFrames))
    out.push(page(last ? 0x04 : 0, granule, serial, seq++, segments, body))
    segments = []
    body = []
  }
  for (const p of packets) {
    const lace = lacing(p.data.length)
    if (segments.length + lace.length > MAX_SEGMENTS) flush(false)
    segments.push(...lace)
    body.push(p.data)
    total += p.frames
    pageEnd = total
  }
  flush(true)
  const size = out.reduce((a, b) => a + b.length, 0)
  const all = new Uint8Array(size)
  let at = 0
  for (const b of out) {
    all.set(b, at)
    at += b.length
  }
  return all
}
