// The compressed formats Save As can write, picked by file extension.

export type AudioCodec = 'opus' | 'aac'

/** The codec a file name asks for, or null for a WAV or any other name. */
export function codecForName(name: string): AudioCodec | null {
  if (/\.(opus|ogg)$/i.test(name)) return 'opus'
  if (/\.m4a$/i.test(name)) return 'aac'
  return null
}
