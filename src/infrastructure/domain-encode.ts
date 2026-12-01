// The encoders written in TypeScript, by codec, for Save As and Batch Process on the worker or the page.

import type { DomainCodec } from '../application/audio-codec.ts'
import type { Audio } from '../domain/audio.ts'
import { encodeFlac } from '../domain/flac.ts'
import { encodeMp3File } from '../domain/mp3.ts'

const DOMAIN_ENCODERS: Record<DomainCodec, (audio: Audio) => Uint8Array> = { flac: encodeFlac, mp3: encodeMp3File }

/** Encodes `audio` with the domain's FLAC or MP3 encoder, on whatever thread calls it. */
export const encodeDomain = (audio: Audio, codec: DomainCodec): Uint8Array => DOMAIN_ENCODERS[codec](audio)
