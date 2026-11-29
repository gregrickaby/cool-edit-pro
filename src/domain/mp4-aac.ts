// An M4A file (ISO base media, one AAC-LC track) from the raw frames an AAC encoder produced. Pure bytes.

export interface M4aOptions {
  sampleRate: number
  channels: 1 | 2
  /** Frames of real audio, so a player drops the encoder's padding at the end. */
  totalFrames: number
  /** Frames of encoder delay a player drops from the start. */
  primingFrames: number
  /** The AudioSpecificConfig the encoder reported. */
  config: Uint8Array
  bitrate: number
}

export const AAC_FRAME_SAMPLES = 1024

type Part = Uint8Array | number[]

function bytes(parts: Part[]): Uint8Array {
  const size = parts.reduce((a, p) => a + p.length, 0)
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const u16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff]
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]
const tag = (s: string) => [...s].map((c) => c.charCodeAt(0))

function box(type: string, ...body: Part[]): Uint8Array {
  const inner = bytes(body)
  return bytes([u32(8 + inner.length), tag(type), inner])
}

const fullBox = (type: string, version: number, flags: number, ...body: Part[]) =>
  box(type, [version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff], ...body)

/** An MPEG-4 descriptor with a 4-byte expandable length. */
function descriptor(tagByte: number, ...body: Part[]): Uint8Array {
  const inner = bytes(body)
  const n = inner.length
  return bytes([
    [tagByte, 0x80 | ((n >>> 21) & 0x7f), 0x80 | ((n >>> 14) & 0x7f), 0x80 | ((n >>> 7) & 0x7f), n & 0x7f],
    inner,
  ])
}

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].flatMap(u32)

/** Builds an M4A file from raw AAC frames, each 1024 samples. */
export function muxM4a(frames: readonly Uint8Array[], o: M4aOptions): Uint8Array {
  if (frames.length === 0) throw new Error('There is no audio to encode.')
  if (o.config.length === 0) throw new Error('The AAC encoder gave no config.')
  const count = frames.length
  const mediaDuration = count * AAC_FRAME_SAMPLES
  const rate = o.sampleRate
  const movieDuration = o.totalFrames
  const maxFrame = frames.reduce((a, f) => Math.max(a, f.length), 0)

  const esds = fullBox(
    'esds',
    0,
    0,
    descriptor(
      0x03,
      u16(1),
      [0],
      descriptor(
        0x04,
        [0x40, 0x15],
        [0, (maxFrame >>> 8) & 0xff, maxFrame & 0xff],
        u32(o.bitrate),
        u32(o.bitrate),
        descriptor(0x05, o.config),
      ),
      descriptor(0x06, [2]),
    ),
  )
  const mp4a = box(
    'mp4a',
    [0, 0, 0, 0, 0, 0],
    u16(1),
    [0, 0, 0, 0, 0, 0, 0, 0],
    u16(o.channels),
    u16(16),
    [0, 0, 0, 0],
    u16(Math.min(rate, 65535)),
    [0, 0],
    esds,
  )
  const stsd = fullBox('stsd', 0, 0, u32(1), mp4a)
  const stts = fullBox('stts', 0, 0, u32(1), u32(count), u32(AAC_FRAME_SAMPLES))
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(count), u32(1))
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(count), ...frames.map((f) => u32(f.length)))
  const stco = (offset: number) => fullBox('stco', 0, 0, u32(1), u32(offset))
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)))
  const minf = (offset: number) =>
    box('minf', fullBox('smhd', 0, 0, u16(0), u16(0)), dinf, box('stbl', stsd, stts, stsc, stsz, stco(offset)))
  const hdlr = fullBox('hdlr', 0, 0, u32(0), tag('soun'), u32(0), u32(0), u32(0), [...tag('SoundHandler'), 0])
  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(rate), u32(mediaDuration), u16(0x55c4), u16(0))
  const tkhd = fullBox(
    'tkhd',
    0,
    3,
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(movieDuration),
    u32(0),
    u32(0),
    u16(0),
    u16(0),
    u16(0x0100),
    u16(0),
    MATRIX,
    u32(0),
    u32(0),
  )
  const elst = fullBox('elst', 0, 0, u32(1), u32(movieDuration), u32(o.primingFrames), u16(1), u16(0))
  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(rate),
    u32(movieDuration),
    u32(0x00010000),
    u16(0x0100),
    u16(0),
    u32(0),
    u32(0),
    MATRIX,
    new Uint8Array(24),
    u32(2),
  )
  const moov = (offset: number) =>
    box('moov', mvhd, box('trak', tkhd, box('edts', elst), box('mdia', mdhd, hdlr, minf(offset))))
  const ftyp = box('ftyp', tag('M4A '), u32(0), tag('M4A '), tag('mp42'), tag('isom'))
  const dataStart = ftyp.length + moov(0).length + 8
  return bytes([ftyp, moov(dataStart), box('mdat', ...frames)])
}
