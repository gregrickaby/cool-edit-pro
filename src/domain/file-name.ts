// File names that every common file system accepts.

const RESERVED = /[\\/:*?"<>|]+/g
/** File systems cap a name at 255 bytes; this leaves room for the suffix a caller adds, such as ` (12).wav`. */
const MAX_NAME_BYTES = 200

const utf8Bytes = (c: string) => {
  const code = c.codePointAt(0) ?? 0
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
}

/**
 * `name` with path, reserved and control characters swapped for a dash, cut to 200 UTF-8 bytes, or Untitled when
 * nothing usable is left.
 */
export function safeFileName(name: string): string {
  const printable = Array.from(name, (c) => (c < ' ' ? '-' : c)).join('')
  let bytes = 0
  const kept: string[] = []
  for (const c of printable.replace(RESERVED, '-').trim()) {
    bytes += utf8Bytes(c)
    if (bytes > MAX_NAME_BYTES) break
    kept.push(c)
  }
  const safe = kept.join('').trim()
  return safe === '' || /^\.+$/.test(safe) ? 'Untitled' : safe
}

/** `${base}.wav`, or `${base} (n).wav` with the first n from 2 whose lowercase name isn't in `takenLower`. */
export function freeWavName(base: string, takenLower: ReadonlySet<string>): string {
  let name = `${base}.wav`
  for (let n = 2; takenLower.has(name.toLowerCase()); n++) name = `${base} (${n}).wav`
  return name
}
