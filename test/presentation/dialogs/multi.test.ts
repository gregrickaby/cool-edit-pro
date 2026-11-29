import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mixWaves, multiPreviewPlayer, nextTrackName } from '../../../src/presentation/dialogs/multi.ts'
import type { MultiPort } from '../../../src/presentation/dialogs/types.ts'
import type { MultiStep } from '../../../src/domain/multi.ts'
import { bandSplitterDefaults } from '../../../src/domain/effects/band-splitter.ts'

test('nextTrackName takes the lowest Track N not in use', () => {
  assert.equal(nextTrackName([]), 'Track 1')
  assert.equal(nextTrackName(['Track 1', 'Track 3', 'Voice']), 'Track 2')
  assert.equal(nextTrackName(['Track 2', 'Track 1']), 'Track 3')
})

test('mixWaves sums the waves sample by sample', () => {
  const out = mixWaves([
    [Float32Array.of(0.25, 0.5), Float32Array.of(1, 0)],
    [Float32Array.of(0.25, -0.5), Float32Array.of(0, 1)],
  ])
  assert.deepEqual(out, [Float32Array.of(0.5, 0), Float32Array.of(1, 1)])
  assert.deepEqual(mixWaves([]), [])
})

const step: MultiStep = { effect: 'band-splitter', params: bandSplitterDefaults }

function fakePort(): { port: MultiPort; log: string[] } {
  const log: string[] = []
  const port: MultiPort = {
    sources: () => [
      { id: 'a', name: 'A', format: { sampleRate: 22050, bits: 16, channels: 1 } },
      { id: 'b', name: 'B', format: { sampleRate: 44100, bits: 16, channels: 2 } },
    ],
    openId: 'a',
    run: () => {},
    preview: async (s, ids) => (
      log.push(`wet ${s.effect} ${ids.join()}`),
      [[Float32Array.of(1)], [Float32Array.of(2)]]
    ),
    dry: async (ids, i) => (log.push(`dry ${ids.join()} ${i}`), [Float32Array.of(9)]),
    play: (c, rate) => log.push(`play ${c[0][0]} at ${rate}`),
    stop: () => log.push('stop'),
  }
  return { port, log }
}

test('the multi preview player renders the output, or the dry source, at the first source rate', async () => {
  const { port, log } = fakePort()
  const mixed = multiPreviewPlayer(port, (waves) => mixWaves(waves))
  const wet = await mixed.render({ step, sources: ['a'], dry: 0, bypass: false })
  assert.ok(wet)
  mixed.play(wet)
  const dry = await mixed.render({ step, sources: ['b', 'a'], dry: 1, bypass: true })
  assert.ok(dry)
  mixed.play(dry)
  assert.deepEqual(log, ['wet band-splitter a', 'play 3 at 22050', 'dry b,a 1', 'play 9 at 44100'])
  assert.equal(await mixed.render(null), null)
})
