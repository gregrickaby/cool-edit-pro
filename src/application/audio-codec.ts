// The encoded formats Save As and Batch Process can write, picked by file extension.

/** The codecs the domain encodes itself, so they need no WebCodecs. */
export type DomainCodec = 'flac' | 'mp3'

export type AudioCodec = 'opus' | 'aac' | DomainCodec

/** The codec a file name asks for, or null for a WAV or any other name. */
export function codecForName(name: string): AudioCodec | null {
  if (/\.(opus|ogg)$/i.test(name)) return 'opus'
  if (/\.m4a$/i.test(name)) return 'aac'
  if (/\.flac$/i.test(name)) return 'flac'
  if (/\.mp3$/i.test(name)) return 'mp3'
  return null
}
