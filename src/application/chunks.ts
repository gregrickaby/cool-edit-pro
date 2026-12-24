// Audio too long for one stored record: when to cut it into chunks, cutting and joining them, and writing them one at
// a time.

import type { Channels } from '../domain/audio.ts'
import type { ChunkRef, ChunkStore } from './ports.ts'

export interface ChunkLimits {
  /** The most frames one record holds, and the length of each chunk. */
  chunkFrames: number
  /** The most bytes of chunks, over all channels, written in one write. */
  oneWriteBytes: number
}

export const CHUNK_LIMITS: ChunkLimits = { chunkFrames: 1 << 20, oneWriteBytes: 400_000_000 }

/** How to save audio: as one record, as chunks in one write, or as chunks in writes of their own. */
export type SaveWay = 'record' | 'one-write' | 'separate'

export function saveWay(data: Channels, limits: ChunkLimits): SaveWay {
  if ((data[0]?.length ?? 0) <= limits.chunkFrames) return 'record'
  const bytes = data.reduce((sum, c) => sum + c.byteLength, 0)
  return bytes <= limits.oneWriteBytes ? 'one-write' : 'separate'
}

/** The reference to `data` saved in chunks of `chunkFrames` frames. */
export function chunkRef(data: Channels, generation: number, chunkFrames: number): ChunkRef {
  const frames = data[0]?.length ?? 0
  return { generation, count: Math.ceil(frames / chunkFrames), frames }
}

/** `data` in chunks of `chunkFrames` frames, each one copied only when it is asked for. */
export function* cutChunks(data: Channels, chunkFrames: number): Generator<Float32Array[]> {
  const frames = data[0]?.length ?? 0
  // A copy, not a view: storing a view stores its whole buffer.
  for (let at = 0; at < frames; at += chunkFrames) yield data.map((c) => c.slice(at, at + chunkFrames))
}

/** The chunks of `ref` joined into whole channels. Resolves undefined when one is missing. */
export async function readChunks(store: ChunkStore, id: string, ref: ChunkRef): Promise<Float32Array[] | undefined> {
  let joined: Float32Array[] | undefined
  let at = 0
  for (let index = 0; index < ref.count; index++) {
    const chunk = await store.chunk(id, ref.generation, index)
    if (!chunk) return undefined
    joined ??= chunk.map(() => new Float32Array(ref.frames))
    for (const [channel, c] of chunk.entries()) joined[channel].set(c, at)
    at += chunk[0]?.length ?? 0
  }
  return joined ?? []
}

/**
 * Writes `data` in chunks, each in a write of its own. `stopped` is asked before each one and after the last: once it
 * returns true nothing more is written, and this resolves false.
 */
export async function putChunks(
  store: ChunkStore,
  id: string,
  generation: number,
  data: Channels,
  chunkFrames: number,
  stopped: () => boolean = () => false,
): Promise<boolean> {
  let index = 0
  for (const chunk of cutChunks(data, chunkFrames)) {
    if (stopped()) return false
    await store.putChunk(id, generation, index++, chunk)
  }
  return !stopped()
}

/** Deletes chunks left behind, keeping generation `keep`. A failure is ignored: the next save or open deletes them. */
export const discardChunks = (store: ChunkStore, id: string, keep?: number): Promise<void> =>
  store.clearChunks(id, keep).catch(() => undefined)
