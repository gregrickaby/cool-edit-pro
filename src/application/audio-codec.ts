// The encoded formats Save As and Batch Process can write, picked by file extension.

export type AudioCodec = 'opus' | 'aac' | 'flac'

/** The codec a file name asks for, or null for a WAV or any other name. */
export function codecForName(name: string): AudioCodec | null {
  if (/\.(opus|ogg)$/i.test(name)) return 'opus'
  if (/\.m4a$/i.test(name)) return 'aac'
  if (/\.flac$/i.test(name)) return 'flac'
  return null
}
