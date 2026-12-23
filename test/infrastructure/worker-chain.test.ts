import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBlock, createSession, runMix, type MixRequest } from '../../src/domain/multitrack.ts'
import { workerRunners } from '../../src/infrastructure/worker-chain.ts'

test('without Worker, runMix mixes on the page', async () => {
  assert.equal(typeof Worker, 'undefined')
  const session = createSession(48000, 32, 1)
  session.tracks[0].pan = -50
  session.tracks[0].blocks.push(createBlock('a', 2, 4))
  const sources = new Map([['a', [Float32Array.of(0.1, 0.2, 0.3, 0.4)]]])
  const request: MixRequest = { session, sources, start: 0, frames: 6, mono: true }
  const seen: number[] = []
  const run = workerRunners(new URL('file:///unused.js')).runMix
  const out = await run(request, undefined, (f) => seen.push(f))
  assert.deepEqual(out, runMix(request))
  assert.equal(seen.at(-1), 1)
})
