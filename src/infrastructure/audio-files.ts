// Browser AudioFiles: WAV decoding with a Web Audio fallback, and downloads through a link click.

import type { AudioFiles } from '../application/ports.ts'
import type { Audio } from '../domain/audio.ts'
import { saveBlob } from './downloads.ts'
import { decodeAudio, encodeWav } from './wav.ts'

/** The browser's decoder, for the files `decodeWav` can't read. */
async function browserDecode(bytes: ArrayBuffer, fallbackRate: number): Promise<Audio> {
  const decoded = await new OfflineAudioContext(1, 1, fallbackRate).decodeAudioData(bytes.slice(0))
  const channels = Math.min(decoded.numberOfChannels, 2) as 1 | 2
  const data = Array.from({ length: channels }, (_, c) => decoded.getChannelData(c).slice())
  return { format: { sampleRate: decoded.sampleRate, bits: 32, channels }, data }
}

const decode = (bytes: ArrayBuffer, fallbackRate: number): Promise<Audio> =>
  decodeAudio(bytes, (b) => browserDecode(b, fallbackRate))

function download(fileName: string, audio: Audio): void {
  saveBlob(fileName, new Blob([encodeWav(audio)], { type: 'audio/wav' }))
}

export const browserAudioFiles: AudioFiles = { decode, download }
