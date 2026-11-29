import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CROSSFADED_EFFECTS, crossfadeEdges, crossfadeFrames } from '../../src/domain/edge-crossfade.ts'

const near = (a: ArrayLike<number>, b: number[]) => {
  assert.equal(a.length, b.length)
  for (let i = 0; i < b.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-6, `${i}: ${a[i]} vs ${b[i]}`)
}

test('the fade length is ms times the rate, truncated, held to a quarter of the selection', () => {
  assert.equal(crossfadeFrames(5, 48000, 100000), 240)
  assert.equal(crossfadeFrames(5, 44100, 100000), 220)
  assert.equal(crossfadeFrames(5, 48000, 100), 25)
  assert.equal(crossfadeFrames(0, 48000, 100000), 0)
})

test('the edges fade from dry to wet and back on a sine-squared curve', () => {
  const dry = new Float32Array(10)
  const wet = new Float32Array(10).fill(1)
  const out = crossfadeEdges(dry, wet, 4, true, true)
  const w = [0, 0.5 - Math.SQRT1_2 / 2, 0.5, 0.5 + Math.SQRT1_2 / 2]
  near(out, [...w, 1, 1, ...w.map((v) => 1 - v)])
  assert.equal(wet[0], 1)
})

test('an edge at the file start or end is not faded', () => {
  const dry = new Float32Array(6)
  const wet = new Float32Array(6).fill(1)
  near(crossfadeEdges(dry, wet, 2, false, false), [1, 1, 1, 1, 1, 1])
  near(crossfadeEdges(dry, wet, 2, false, true), [1, 1, 1, 1, 1, 0.5])
  near(crossfadeEdges(dry, wet, 0, true, true), [1, 1, 1, 1, 1, 1])
})

test('the crossfaded effects are the ones whose Cool Edit plug-in asks for it', () => {
  assert.ok(CROSSFADED_EFFECTS.has('fft-filter'))
  assert.ok(CROSSFADED_EFFECTS.has('dynamics'))
  assert.ok(!CROSSFADED_EFFECTS.has('amplify'))
  assert.ok(!CROSSFADED_EFFECTS.has('echo'))
  assert.ok(!CROSSFADED_EFFECTS.has('normalize'))
})
